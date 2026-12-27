import * as THREE from 'three';
import type { BowId } from '../core/schemas/gameDataSchemas';
import archerLayoutRaw from '../data/archer-rig-layout.json';
import {
  type PuppetBoneDef,
  type PuppetSkinnedPart,
  createPuppetSkinnedMesh,
  uvToMeshOffset,
} from './Puppet2DSkeleton';
import type { SpriteAtlasLoader } from './SpriteAtlasLoader';
import {
  type ArcherAnimStateId,
  type ArcherAnimationMachine,
  type ArcherWeaponProfileId,
  createArcherAnimationMachine,
} from './archer/ArcherAnimationMachine';
import { createIKResult, solveTwoBoneIK } from './archer/ArcherKinematics';
import { RENDER_ORDER } from './dioramaConstants';

export const ARCHER_AIM_HINT_MAX_LENGTH = 1.2;
export const ARCHER_AIM_HINT_SEGMENTS = 6;
export const ARCHER_AIM_HINT_CURVE_EXAGGERATION = 2.6;

/**
 * Legacy hierarchy constants preserved for unit/integration reference tests.
 */
export const ARCHER_UNITY_HIERARCHY = Object.freeze({
  archerBodyDefaultScale: 0.7,
  archer2Legs: Object.freeze({ x: 0, y: 0, sortOrder: 0 }),
  archer3Torso: Object.freeze({ x: -0.01, y: 1.766, sortOrder: 2 }),
  archer1Head: Object.freeze({
    x: 0,
    y: 0.776,
    rotZRad: 2 * Math.atan2(-0.14432284, 0.9895307),
    sortOrder: 1,
  }),
  archer0Cloak: Object.freeze({
    x: 0,
    y: 0.438,
    rotZRad: 2 * Math.atan2(-0.2434992, 0.96990114),
    sortOrder: 3,
  }),
  archer4AimArm: Object.freeze({
    x: 0.03,
    y: 0.5997143,
    scale: 1.0714284,
    sortOrder: 5,
  }),
  bowScale: 0.85,
});

export type ArcherPartKey =
  | 'cloak'
  | 'armBack'
  | 'legBack'
  | 'quiver'
  | 'legFront'
  | 'torso'
  | 'head'
  | 'hat'
  | 'bow'
  | 'armFront';

export const ARCHER_PART_KEYS: readonly ArcherPartKey[] = Object.freeze([
  'cloak',
  'armBack',
  'legBack',
  'quiver',
  'legFront',
  'torso',
  'head',
  'hat',
  'bow',
  'armFront',
]);

interface LayoutCoord {
  readonly pixel: { readonly x: number; readonly y: number };
  readonly uv: { readonly u: number; readonly v: number };
}

interface LayoutPartSpec {
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly zOrder: number;
  readonly worldScale: number;
  readonly pivot: LayoutCoord;
  readonly joints: Readonly<Record<string, LayoutCoord>>;
}

interface ArcherRigLayoutData {
  readonly version: number;
  readonly parts: Readonly<Record<ArcherPartKey, LayoutPartSpec>>;
}

const ARCHER_LAYOUT = archerLayoutRaw as unknown as ArcherRigLayoutData;

const INK_BLACK_HEX = 0x0e0e10;
const CHARCOAL_WEAK_HEX = 0x6b6b70;
const OLD_GOLD_HEX = 0xc9a45c;
const ICE_CYAN_HEX = 0x29b6c9;

function normalizeBaseUrl(rawBase: string | undefined): string {
  const base = rawBase && rawBase.length > 0 ? rawBase : '/';
  return base.endsWith('/') ? base : `${base}/`;
}

export function resolveArcherPartSpritePaths(
  baseUrl?: string,
): Record<ArcherPartKey, string> {
  const base = normalizeBaseUrl(baseUrl ?? import.meta.env.BASE_URL);
  return {
    cloak: `${base}assets/sprites/${ARCHER_LAYOUT.parts.cloak.file}`,
    armBack: `${base}assets/sprites/${ARCHER_LAYOUT.parts.armBack.file}`,
    legBack: `${base}assets/sprites/${ARCHER_LAYOUT.parts.legBack.file}`,
    quiver: `${base}assets/sprites/${ARCHER_LAYOUT.parts.quiver.file}`,
    legFront: `${base}assets/sprites/${ARCHER_LAYOUT.parts.legFront.file}`,
    torso: `${base}assets/sprites/${ARCHER_LAYOUT.parts.torso.file}`,
    head: `${base}assets/sprites/${ARCHER_LAYOUT.parts.head.file}`,
    hat: `${base}assets/sprites/${ARCHER_LAYOUT.parts.hat.file}`,
    bow: `${base}assets/sprites/${ARCHER_LAYOUT.parts.bow.file}`,
    armFront: `${base}assets/sprites/${ARCHER_LAYOUT.parts.armFront.file}`,
  };
}

export interface ArcherAimState {
  aimAngleRad: number;
  drawRatio: number;
  drawFrameIndex: 0 | 1 | 2 | 3;
  sweetSpotActive: boolean;
  tremorAngleRad: number;
  activeBowId?: BowId;
  nextShotMaterial?: 'steel' | 'twig' | null;
  windForce?: number;
  windSensitivity?: number;
  launchSpeed?: number;
  gravity?: number;
  isFocusActive?: boolean;
  isDefeated?: boolean;
  stateOverride?: ArcherAnimStateId | null;
  weaponOverride?: ArcherWeaponProfileId | null;
}

export interface BallisticAimHintInput {
  muzzleLocalX: number;
  rigScale: number;
  facingSign: 1 | -1;
  localAimAngleRad: number;
  drawRatio: number;
  launchSpeed: number;
  gravity: number;
  windForce: number;
  windSensitivity: number;
}

export function computeBallisticAimHintLocalPoints(
  input: BallisticAimHintInput,
  outPositions: Float32Array,
  segments: number = ARCHER_AIM_HINT_SEGMENTS,
): { tipLocalX: number; tipLocalY: number; worldChordLength: number } {
  const clampedDraw = Math.max(0, Math.min(1, input.drawRatio));
  const worldMaxLen = clampedDraw * ARCHER_AIM_HINT_MAX_LENGTH;
  const cosA = Math.cos(input.localAimAngleRad);
  const sinA = Math.sin(input.localAimAngleRad);
  const dirX = input.facingSign * cosA;
  const dirY = sinA;
  const v0 = Math.max(4, input.launchSpeed * Math.max(0.35, clampedDraw));
  const vx = dirX * v0;
  const vy = dirY * v0;
  const ax = input.windForce * input.windSensitivity;
  const ay = input.gravity;
  const tMax = worldMaxLen / v0;
  let lastDist = 0;

  for (let i = 0; i <= segments; i++) {
    const frac = i / segments;
    const t = frac * tMax;
    const halfT2 = 0.5 * t * t * ARCHER_AIM_HINT_CURVE_EXAGGERATION;
    let dwx = vx * t + ax * halfT2;
    let dwy = vy * t + ay * halfT2;
    let dist = Math.hypot(dwx, dwy);
    if (dist > worldMaxLen && dist > 1e-6) {
      const s = worldMaxLen / dist;
      dwx *= s;
      dwy *= s;
      dist = worldMaxLen;
    }
    lastDist = dist;
    const ux = dwx * input.facingSign;
    const uy = dwy;
    const dlx = (ux * cosA + uy * sinA) / input.rigScale;
    const dly = (-ux * sinA + uy * cosA) / input.rigScale;
    outPositions[i * 3] = input.muzzleLocalX + dlx;
    outPositions[i * 3 + 1] = dly;
    outPositions[i * 3 + 2] = 0.07;
  }

  return {
    tipLocalX: outPositions[segments * 3] ?? input.muzzleLocalX,
    tipLocalY: outPositions[segments * 3 + 1] ?? 0,
    worldChordLength: Math.min(worldMaxLen, lastDist),
  };
}

export interface ArcherDebugReadout {
  readonly state: ArcherAnimStateId;
  readonly weaponProfile: ArcherWeaponProfileId;
  readonly bowFlex: number;
  readonly disruptorPulse: number;
  readonly stringPluck: number;
  readonly tremorValue: number;
  readonly reloadProgress: number;
  readonly hipWorldY: number;
  readonly frontAnkleWorldY: number;
  readonly backAnkleWorldY: number;
  readonly frontAnkleWorldX: number;
  readonly backAnkleWorldX: number;
  readonly visibleLegRatio: number;
  readonly bowHeightWorld: number;
  readonly headHatDeltaRad: number;
  readonly quiverRenderOrder: number;
  readonly armFrontRenderOrder: number;
  readonly torsoRenderOrder: number;
  readonly cloakRenderOrder: number;
  readonly cloakTipRotRad: number;
  readonly quiverGrabWorld: { x: number; y: number };
  readonly bowUpperTipWorld: { x: number; y: number };
  readonly bowLowerTipWorld: { x: number; y: number };
  readonly bowGripWorld: { x: number; y: number };
  readonly nockWorld: { x: number; y: number };
}

export interface ArcherRigOptions {
  scale?: number;
  loadTexture?: (path: string) => Promise<THREE.Texture>;
  textures?: Partial<Record<ArcherPartKey, THREE.Texture | null>>;
}

export interface ArcherRig {
  readonly root: THREE.Group;
  setPosition(x: number, y: number, z?: number): void;
  setFacing(facingX: 1 | -1): void;
  setAimState(state: ArcherAimState): void;
  setPartTextures(textures: Partial<Record<ArcherPartKey, THREE.Texture | null>>): void;
  getPartNames(): readonly ArcherPartKey[];
  triggerRelease(): void;
  triggerHurt(): void;
  triggerDisruptor(): void;
  setDefeat(defeated: boolean): void;
  getAnimState(): ArcherAnimStateId;
  getDebugReadout(): ArcherDebugReadout;
  getAimPivotWorldPosition(out: THREE.Vector3): THREE.Vector3;
  getMuzzleWorldPosition(out: THREE.Vector3): THREE.Vector3;
  update(dt: number): void;
  dispose(): void;
}

function createNockedArrowGeometry(): THREE.ShapeGeometry {
  const s = new THREE.Shape();
  s.moveTo(0.0, -0.017);
  s.lineTo(0.76, -0.015);
  s.lineTo(0.74, -0.062);
  s.lineTo(0.96, 0.0);
  s.lineTo(0.74, 0.062);
  s.lineTo(0.76, 0.015);
  s.lineTo(0.0, 0.017);
  s.lineTo(-0.08, 0.056);
  s.lineTo(-0.02, 0.0);
  s.lineTo(-0.08, -0.056);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

function partOffset(
  spec: LayoutPartSpec,
  jointName: string,
  wUnits: number,
  hUnits: number,
): { x: number; y: number } {
  const j = spec.joints[jointName] ?? spec.pivot;
  return uvToMeshOffset(
    j.uv.u,
    j.uv.v,
    wUnits,
    hUnits,
    spec.pivot.uv.u,
    spec.pivot.uv.v,
  );
}

function resolveWeaponProfile(
  activeBowId: BowId | undefined,
  override: ArcherWeaponProfileId | null | undefined,
): ArcherWeaponProfileId {
  if (override) return override;
  if (activeBowId === 'willow') return 'willow';
  if (activeBowId === 'bone') return 'bone';
  return 'hunter';
}

export async function createArcherRig(
  _atlas: SpriteAtlasLoader | null,
  options: ArcherRigOptions = {},
): Promise<ArcherRig> {
  const scale = options.scale ?? ARCHER_UNITY_HIERARCHY.archerBodyDefaultScale;
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error(`ArcherRig scale must be positive finite, got ${scale}.`);
  }

  // Normalize pixel dimensions so the assembled Archer stands ~2.55 units tall at scale=0.7
  // with shoulder/aim pivot sitting precisely at y ≈ 1.60 above the cliff ground plane (y=0).
  const pxToWorld = (scale / 0.7) * (0.98 / ARCHER_LAYOUT.parts.torso.height);
  const partSize = (key: ArcherPartKey, scaleOverride?: number): { w: number; h: number } => {
    const spec = ARCHER_LAYOUT.parts[key];
    const mult = scaleOverride ?? spec.worldScale;
    return {
      w: spec.width * pxToWorld * mult,
      h: spec.height * pxToWorld * mult,
    };
  };

  const root = new THREE.Group();
  root.name = 'ArcherRig';

  // Soft ink contact shadow anchoring the boots to the cliff ledge
  const shadowGeo = new THREE.CircleGeometry(0.68 * scale, 20);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: INK_BLACK_HEX,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.name = 'ArcherContactShadow';
  contactShadow.scale.set(1.2, 0.22, 1);
  contactShadow.position.set(0.02, 0.015, -0.04);
  contactShadow.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS + 4;
  root.add(contactShadow);

  // Load optional textures progressively so headless tests build with visible silhouettes immediately
  const resolvedTextures: Partial<Record<ArcherPartKey, THREE.Texture | null>> = {
    ...(options.textures ?? {}),
  };
  const spritePaths = resolveArcherPartSpritePaths();
  if (options.loadTexture) {
    await Promise.all(
      ARCHER_PART_KEYS.map(async (key) => {
        if (resolvedTextures[key] !== undefined) return;
        try {
          resolvedTextures[key] = await options.loadTexture!(spritePaths[key]);
        } catch {
          resolvedTextures[key] = null;
        }
      }),
    );
  }

  // Body container shifted upward from ground plane so planted boots rest at y = 0.0
  const bodyRoot = new THREE.Group();
  bodyRoot.name = 'ArcherBodyRoot';
  root.add(bodyRoot);

  // Exact rest-pose world anchors (rig local units, facing +X right, ground y = 0.0)
  // Tall visible skeletal legs (~30% of hero height), wide sturdy archer stance, boots nailed to ground!
  const baseHipX = 0.0;
  const baseHipY = 1.06;
  const plantedFrontAnkleX = 0.26;
  const plantedBackAnkleX = -0.22;
  const plantedAnkleY = 0.26;

  // --- 1. Build 10 modular SkinnedMesh / Mesh parts from archer-rig-layout.json ---
  const cloakSize = partSize('cloak', 1.46);
  const cloakSpec = ARCHER_LAYOUT.parts.cloak;
  const cMidU = partOffset(cloakSpec, 'midUpper', cloakSize.w, cloakSize.h);
  const cMidL = partOffset(cloakSpec, 'midLower', cloakSize.w, cloakSize.h);
  const cHem = partOffset(cloakSpec, 'hemTip', cloakSize.w, cloakSize.h);
  const cloakBones: PuppetBoneDef[] = [
    { name: 'cloakCollar', parentIndex: -1, x: 0, y: 0 },
    { name: 'cloakMidUpper', parentIndex: 0, x: cMidU.x, y: cMidU.y },
    { name: 'cloakMidLower', parentIndex: 1, x: cMidL.x, y: cMidL.y },
    { name: 'cloakHemTip', parentIndex: 2, x: cHem.x, y: cHem.y },
  ];
  const cloakPart = createPuppetSkinnedMesh({
    name: 'Archer:Cloak',
    width: cloakSize.w,
    height: cloakSize.h,
    segmentsX: 12,
    segmentsY: 12,
    pivotUv: cloakSpec.pivot.uv,
    bones: cloakBones,
    texture: resolvedTextures.cloak ?? null,
    renderOrder: RENDER_ORDER.ACTORS,
    fallbackColor: 0x1a1a1f,
  });

  // Legs (2-bone IK skinned meshes)
  const buildLimbPart = (
    key: 'legBack' | 'legFront' | 'armBack' | 'armFront',
    scaleMult: number,
    midJoint: string,
    endJoint: string,
    renderOrder: number,
    fallbackColor: number,
  ): {
    part: PuppetSkinnedPart;
    upperBone: THREE.Bone;
    lowerBone: THREE.Bone;
    upperLen: number;
    lowerLen: number;
    restUpperAngle: number;
    restLowerAngle: number;
  } => {
    const spec = ARCHER_LAYOUT.parts[key];
    const sz = partSize(key, scaleMult);
    const midOff = partOffset(spec, midJoint, sz.w, sz.h);
    const endOff = partOffset(spec, endJoint, sz.w, sz.h);
    const bones: PuppetBoneDef[] = [
      { name: `${key}Root`, parentIndex: -1, x: 0, y: 0 },
      { name: `${key}Mid`, parentIndex: 0, x: midOff.x, y: midOff.y },
      { name: `${key}End`, parentIndex: 1, x: endOff.x, y: endOff.y },
    ];
    const part = createPuppetSkinnedMesh({
      name: `Archer:${key}`,
      width: sz.w,
      height: sz.h,
      segmentsX: 8,
      segmentsY: 10,
      pivotUv: spec.pivot.uv,
      bones,
      texture: resolvedTextures[key] ?? null,
      renderOrder,
      fallbackColor,
    });
    const upperLen = Math.max(0.08, Math.hypot(midOff.x, midOff.y));
    const lowerLen = Math.max(
      0.08,
      Math.hypot(endOff.x - midOff.x, endOff.y - midOff.y),
    );
    return {
      part,
      upperBone: part.bones[0]!,
      lowerBone: part.bones[1]!,
      upperLen,
      lowerLen,
      restUpperAngle: Math.atan2(midOff.y, midOff.x),
      restLowerAngle: Math.atan2(endOff.y - midOff.y, endOff.x - midOff.x),
    };
  };

  // Explicit 60..69 RENDER_ORDER stack so arms, quiver, cloak, and bow never bury each other!
  const legBack = buildLimbPart('legBack', 1.24, 'knee', 'ankle', RENDER_ORDER.ACTORS + 1, 0x16161a);
  const legFront = buildLimbPart('legFront', 1.26, 'knee', 'ankle', RENDER_ORDER.ACTORS + 2, 0x1e1e24);
  const armBack = buildLimbPart('armBack', 0.96, 'elbow', 'handNock', RENDER_ORDER.ACTORS + 5, 0x1c1c22);
  const armFront = buildLimbPart('armFront', 1.12, 'elbow', 'handGrip', RENDER_ORDER.ACTORS + 8, 0x26262c);

  // Torso (3-bone skinned mesh: collar -> chest -> hem for breath + poncho sway)
  const torsoSize = partSize('torso', 0.9);
  const torsoSpec = ARCHER_LAYOUT.parts.torso;
  const torsoHipOff = partOffset(torsoSpec, 'hip', torsoSize.w, torsoSize.h);
  const torsoNeckOff = partOffset(torsoSpec, 'neckSocket', torsoSize.w, torsoSize.h);
  const torsoShFrontOff = partOffset(torsoSpec, 'shoulderFront', torsoSize.w, torsoSize.h);
  const torsoShBackOff = partOffset(torsoSpec, 'shoulderBack', torsoSize.w, torsoSize.h);
  const torsoBones: PuppetBoneDef[] = [
    { name: 'torsoCollar', parentIndex: -1, x: 0, y: 0 },
    { name: 'torsoChest', parentIndex: 0, x: torsoHipOff.x * 0.45, y: torsoHipOff.y * 0.45 },
    { name: 'torsoHem', parentIndex: 1, x: torsoHipOff.x * 1.35, y: torsoHipOff.y * 1.35 },
  ];
  const torsoPart = createPuppetSkinnedMesh({
    name: 'Archer:Torso',
    width: torsoSize.w,
    height: torsoSize.h,
    segmentsX: 10,
    segmentsY: 12,
    pivotUv: torsoSpec.pivot.uv,
    bones: torsoBones,
    texture: resolvedTextures.torso ?? null,
    renderOrder: RENDER_ORDER.ACTORS + 4,
    fallbackColor: 0x222228,
  });

  // Quiver (mounted clearly in front of cloak, angled ~30 deg outward on left-back hip/shoulder!)
  const quiverSize = partSize('quiver', 0.88);
  const quiverSpec = ARCHER_LAYOUT.parts.quiver;
  const quiverGrabOff = partOffset(quiverSpec, 'arrowGrabPoint', quiverSize.w, quiverSize.h);
  const quiverPart = createPuppetSkinnedMesh({
    name: 'Archer:Quiver',
    width: quiverSize.w,
    height: quiverSize.h,
    segmentsX: 4,
    segmentsY: 6,
    pivotUv: quiverSpec.pivot.uv,
    bones: [{ name: 'quiverRoot', parentIndex: -1, x: 0, y: 0 }],
    texture: resolvedTextures.quiver ?? null,
    renderOrder: RENDER_ORDER.ACTORS + 3,
    fallbackColor: 0x2a2420,
  });
  const quiverGrabMarker = new THREE.Object3D();
  quiverGrabMarker.name = 'ArcherQuiverGrabAnchor';
  quiverGrabMarker.position.set(quiverGrabOff.x, quiverGrabOff.y, 0);
  quiverPart.bones[0]!.add(quiverGrabMarker);

  // Head (single rigid bone tracking 30-35% of aim pitch)
  const headSize = partSize('head', 0.72);
  const headSpec = ARCHER_LAYOUT.parts.head;
  const headHatOff = partOffset(headSpec, 'hatAnchor', headSize.w, headSize.h);
  const headPart = createPuppetSkinnedMesh({
    name: 'Archer:Head',
    width: headSize.w,
    height: headSize.h,
    segmentsX: 6,
    segmentsY: 6,
    pivotUv: headSpec.pivot.uv,
    bones: [{ name: 'headRoot', parentIndex: -1, x: 0, y: 0 }],
    texture: resolvedTextures.head ?? null,
    renderOrder: RENDER_ORDER.ACTORS + 6,
    fallbackColor: 0xf2efe9,
  });

  // Hat (2-bone skinned mesh: crown -> curled tip flexing with wind/recoil)
  const hatSize = partSize('hat', 0.86);
  const hatSpec = ARCHER_LAYOUT.parts.hat;
  const hatTipOff = partOffset(hatSpec, 'tipAnchor', hatSize.w, hatSize.h);
  const hatBones: PuppetBoneDef[] = [
    { name: 'hatCrown', parentIndex: -1, x: 0, y: 0 },
    { name: 'hatTip', parentIndex: 0, x: hatTipOff.x * 0.65, y: hatTipOff.y * 0.65 },
  ];
  const hatPart = createPuppetSkinnedMesh({
    name: 'Archer:Hat',
    width: hatSize.w,
    height: hatSize.h,
    segmentsX: 8,
    segmentsY: 6,
    pivotUv: hatSpec.pivot.uv,
    bones: hatBones,
    texture: resolvedTextures.hat ?? null,
    renderOrder: RENDER_ORDER.ACTORS + 7,
    fallbackColor: 0x18181c,
  });

  // Bow (imposing 3-bone flexing gothic recurve bow: ~75-80% of hero height!)
  const bowSize = partSize('bow', 1.62);
  const bowSpec = ARCHER_LAYOUT.parts.bow;
  const bowUpOff = partOffset(bowSpec, 'upperTip', bowSize.w, bowSize.h);
  const bowLoOff = partOffset(bowSpec, 'lowerTip', bowSize.w, bowSize.h);
  const bowBones: PuppetBoneDef[] = [
    { name: 'bowGrip', parentIndex: -1, x: 0, y: 0, weightFalloff: 0.3 },
    { name: 'bowUpperLimb', parentIndex: 0, x: bowUpOff.x * 0.32, y: bowUpOff.y * 0.32, weightFalloff: 0.56 },
    { name: 'bowLowerLimb', parentIndex: 0, x: bowLoOff.x * 0.32, y: bowLoOff.y * 0.32, weightFalloff: 0.56 },
  ];
  const bowPart = createPuppetSkinnedMesh({
    name: 'Archer:Bow',
    width: bowSize.w,
    height: bowSize.h,
    segmentsX: 6,
    segmentsY: 16,
    pivotUv: bowSpec.pivot.uv,
    bones: bowBones,
    texture: resolvedTextures.bow ?? null,
    renderOrder: RENDER_ORDER.ACTORS + 7,
    fallbackColor: 0x2c241d,
  });
  const bowUpperTipMarker = new THREE.Object3D();
  bowUpperTipMarker.name = 'ArcherBowUpperTip';
  bowUpperTipMarker.position.set(bowUpOff.x * 0.68, bowUpOff.y * 0.68, 0);
  bowPart.bones[1]!.add(bowUpperTipMarker);

  const bowLowerTipMarker = new THREE.Object3D();
  bowLowerTipMarker.name = 'ArcherBowLowerTip';
  bowLowerTipMarker.position.set(bowLoOff.x * 0.68, bowLoOff.y * 0.68, 0);
  bowPart.bones[2]!.add(bowLowerTipMarker);

  // Assemble hierarchical torso group (hips & legs stay grounded directly in bodyRoot)
  const torsoPivot = new THREE.Group();
  torsoPivot.name = 'ArcherTorsoPivot';
  bodyRoot.add(
    legBack.part.mesh,
    legFront.part.mesh,
    armBack.part.mesh,
    torsoPivot,
    armFront.part.mesh,
    bowPart.mesh,
  );
  torsoPivot.add(cloakPart.mesh, quiverPart.mesh, torsoPart.mesh, headPart.mesh);
  headPart.mesh.add(hatPart.mesh);

  // Set relative static mount offsets inside torsoPivot (origin = collar)
  cloakPart.mesh.position.set(-0.2, -0.02, -0.04);
  // Quiver sits clearly over the back-left edge IN FRONT of cloak (~30 deg outward tilt)
  quiverPart.mesh.position.set(-0.46, -0.18, -0.015);
  quiverPart.mesh.rotation.z = 0.52;
  torsoPart.mesh.position.set(0, 0, 0);
  headPart.mesh.position.set(torsoNeckOff.x + 0.02, torsoNeckOff.y + 0.04, 0.01);
  hatPart.mesh.position.set(headHatOff.x - 0.01, headHatOff.y + 0.045, 0.01);

  // Procedural dynamic 3-point bowstring (high-contrast dual-layer quad + reference Line, zero-GC)
  const bowstringPositions = new Float32Array(9);
  const bowstringGeo = new THREE.BufferGeometry();
  const bowstringAttr = new THREE.BufferAttribute(bowstringPositions, 3);
  bowstringGeo.setAttribute('position', bowstringAttr);
  const bowstringMat = new THREE.LineBasicMaterial({
    color: 0xf2efe9,
    transparent: true,
    opacity: 0.94,
    depthWrite: false,
  });
  const bowstringLine = new THREE.Line(bowstringGeo, bowstringMat);
  bowstringLine.name = 'ArcherBowstring';
  bowstringLine.renderOrder = RENDER_ORDER.ACTORS + 7;
  bowstringLine.frustumCulled = false;
  bodyRoot.add(bowstringLine);

  const stringSegGeo = new THREE.PlaneGeometry(1, 1);
  const stringOutlineMat = new THREE.MeshBasicMaterial({
    color: INK_BLACK_HEX,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const stringCoreMat = new THREE.MeshBasicMaterial({
    color: 0xf2efe9,
    transparent: true,
    opacity: 0.94,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const stringUpOutline = new THREE.Mesh(stringSegGeo, stringOutlineMat);
  const stringLoOutline = new THREE.Mesh(stringSegGeo, stringOutlineMat);
  const stringUpCore = new THREE.Mesh(stringSegGeo, stringCoreMat);
  const stringLoCore = new THREE.Mesh(stringSegGeo, stringCoreMat);
  stringUpOutline.renderOrder = RENDER_ORDER.ACTORS + 7;
  stringLoOutline.renderOrder = RENDER_ORDER.ACTORS + 7;
  stringUpCore.renderOrder = RENDER_ORDER.ACTORS + 7;
  stringLoCore.renderOrder = RENDER_ORDER.ACTORS + 7;
  bodyRoot.add(stringUpOutline, stringLoOutline, stringUpCore, stringLoCore);

  // Diegetic nocked arrow aligned between string nock and bow arrow rest
  const nockedArrowGeo = createNockedArrowGeometry();
  const nockedArrowMat = new THREE.MeshBasicMaterial({
    color: INK_BLACK_HEX,
    transparent: true,
    opacity: 1,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const nockedArrowMesh = new THREE.Mesh(nockedArrowGeo, nockedArrowMat);
  nockedArrowMesh.name = 'ArcherNockedArrow';
  nockedArrowMesh.renderOrder = RENDER_ORDER.ACTORS + 8;
  bodyRoot.add(nockedArrowMesh);

  // Sweet-spot gold glint on arrowhead
  const glintShape = new THREE.Shape();
  glintShape.moveTo(0, 0.16);
  glintShape.lineTo(0.045, 0.045);
  glintShape.lineTo(0.18, 0);
  glintShape.lineTo(0.045, -0.045);
  glintShape.lineTo(0, -0.16);
  glintShape.lineTo(-0.045, -0.045);
  glintShape.lineTo(-0.18, 0);
  glintShape.lineTo(-0.045, 0.045);
  glintShape.closePath();
  const sweetGlintGeo = new THREE.ShapeGeometry(glintShape);
  const sweetGlintMat = new THREE.MeshBasicMaterial({
    color: OLD_GOLD_HEX,
    transparent: true,
    opacity: 0.96,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const sweetGlintMesh = new THREE.Mesh(sweetGlintGeo, sweetGlintMat);
  sweetGlintMesh.name = 'ArcherSweetSpotGlint';
  sweetGlintMesh.visible = false;
  sweetGlintMesh.position.set(0.96, 0, 0.02);
  sweetGlintMesh.renderOrder = RENDER_ORDER.ACTORS + 9;
  nockedArrowMesh.add(sweetGlintMesh);

  // Muzzle anchor directly at bow grip forward edge (kept aligned with gameplay shot origin)
  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.name = 'ArcherMuzzleAnchor';
  muzzleAnchor.position.set(0.18, 0, 0.04);
  bowPart.mesh.add(muzzleAnchor);

  // Aim pivot marker at front shoulder for ArenaController aim-angle math
  const aimPivot = new THREE.Object3D();
  aimPivot.name = 'ArcherAimPivot';
  aimPivot.position.set(torsoShFrontOff.x, torsoShFrontOff.y, 0);
  torsoPivot.add(aimPivot);

  // Register all 10 skinned parts cleanly
  const partMap: Record<ArcherPartKey, PuppetSkinnedPart> = {
    cloak: cloakPart,
    armBack: armBack.part,
    legBack: legBack.part,
    quiver: quiverPart,
    legFront: legFront.part,
    torso: torsoPart,
    head: headPart,
    hat: hatPart,
    bow: bowPart,
    armFront: armFront.part,
  };

  // Pure choreography machine & reusable scratch allocations (ZERO-GC frame loop!)
  const animMachine: ArcherAnimationMachine = createArcherAnimationMachine();
  const ikFrontLeg = createIKResult();
  const ikBackLeg = createIKResult();
  const ikFrontArm = createIKResult();
  const ikBackArm = createIKResult();
  const tmpShFront = new THREE.Vector3();
  const tmpShBack = new THREE.Vector3();
  const tmpTipUp = new THREE.Vector3();
  const tmpTipLo = new THREE.Vector3();
  const tmpQuiverGrab = new THREE.Vector3();
  const tmpGripLocal = new THREE.Vector3();
  const tmpNockLocal = new THREE.Vector3();
  const tmpWorld = new THREE.Vector3();

  let facingSign: 1 | -1 = 1;
  let aimState: ArcherAimState = {
    aimAngleRad: 0.15,
    drawRatio: 0,
    drawFrameIndex: 0,
    sweetSpotActive: false,
    tremorAngleRad: 0,
    activeBowId: 'hunter',
    nextShotMaterial: 'steel',
    windForce: 0,
    isFocusActive: false,
    isDefeated: false,
    stateOverride: null,
    weaponOverride: null,
  };
  let glintClockSec = 0;
  let disposed = false;

  const updatePoseAndIK = (dt: number): void => {
    const weaponProfile = resolveWeaponProfile(
      aimState.activeBowId,
      aimState.weaponOverride,
    );
    const pose = animMachine.step(
      {
        aimAngleRad: aimState.aimAngleRad,
        drawRatio: aimState.drawRatio,
        isDrawing: aimState.drawRatio > 0.04,
        windForce: aimState.windForce ?? 0,
        isFocusActive: Boolean(aimState.isFocusActive),
        isDefeated: Boolean(aimState.isDefeated),
        weaponProfile,
        stateOverride: aimState.stateOverride ?? null,
      },
      dt,
    );

    const safeDraw =
      aimState.stateOverride === 'draw' && aimState.drawRatio <= 0.05
        ? 0.78
        : Math.max(0, Math.min(1, aimState.drawRatio));
    const effectiveAimAngle =
      pose.state === 'defeat'
        ? -0.78
        : pose.state === 'idle' && aimState.drawRatio <= 0.04
          ? aimState.aimAngleRad * 0.45 - 0.34
          : aimState.aimAngleRad + aimState.tremorAngleRad * facingSign + pose.tremorValue;

    // 1. Move hip/torso pivot (planted feet NEVER slide/float!)
    const hipX = baseHipX + pose.hipOffsetX;
    const hipY = baseHipY + pose.hipOffsetY;
    const collarY = hipY - torsoHipOff.y;
    const collarX = hipX - torsoHipOff.x;
    torsoPivot.position.set(collarX, collarY, 0);
    torsoPivot.rotation.z = pose.torsoPitchRad;

    // Breathing chest expansion & poncho hem sway
    torsoPart.bones[1]!.scale.set(1, pose.chestScaleY, 1);
    torsoPart.bones[2]!.rotation.z = pose.ponchoSwayRad;

    // Head (30-35% aim tracking) & lagging hat + tip flex
    headPart.mesh.rotation.z = pose.headPitchRad - pose.torsoPitchRad * 0.45;
    hatPart.mesh.rotation.z = pose.hatPitchRad - pose.headPitchRad * 0.65;
    hatPart.bones[1]!.rotation.z = pose.hatTipFlexRad;

    // 4-bone cascading cloak cloth chain
    for (let i = 0; i < 4; i++) {
      cloakPart.bones[i]!.rotation.z = pose.cloakRotRads[i]!;
    }

    // Quiver gentle bounce on release recoil / reload arrow grab (~30 deg outward angle)
    quiverPart.mesh.position.y = -0.18 + pose.quiverOffsetY;
    quiverPart.mesh.rotation.z = 0.52 + pose.quiverRotRad + pose.hairSwayRad * 0.15;

    // 2. Solve grounded 2-bone IK for both legs (ankles strictly pinned to ground!)
    const frontHipX = hipX + 0.08;
    const backHipX = hipX - 0.08;
    legFront.part.mesh.position.set(frontHipX, hipY, 0.015);
    legBack.part.mesh.position.set(backHipX, hipY, -0.01);

    solveTwoBoneIK(
      frontHipX,
      hipY,
      plantedFrontAnkleX,
      plantedAnkleY,
      legFront.upperLen,
      legFront.lowerLen,
      1, // Knee bends forward (+X)
      ikFrontLeg,
    );
    legFront.upperBone.rotation.z = ikFrontLeg.upperAngleRad - legFront.restUpperAngle;
    legFront.lowerBone.rotation.z =
      ikFrontLeg.lowerAngleRad - legFront.restLowerAngle - legFront.upperBone.rotation.z;

    solveTwoBoneIK(
      backHipX,
      hipY,
      plantedBackAnkleX,
      plantedAnkleY,
      legBack.upperLen,
      legBack.lowerLen,
      1,
      ikBackLeg,
    );
    legBack.upperBone.rotation.z = ikBackLeg.upperAngleRad - legBack.restUpperAngle;
    legBack.lowerBone.rotation.z =
      ikBackLeg.lowerAngleRad - legBack.restLowerAngle - legBack.upperBone.rotation.z;

    // Update torso transform to compute exact shoulder world/rig-local positions
    torsoPivot.updateMatrixWorld(true);
    bodyRoot.worldToLocal(
      tmpShFront.set(torsoShFrontOff.x, torsoShFrontOff.y, 0).applyMatrix4(torsoPivot.matrixWorld),
    );
    bodyRoot.worldToLocal(
      tmpShBack.set(torsoShBackOff.x, torsoShBackOff.y, 0).applyMatrix4(torsoPivot.matrixWorld),
    );

    // 3. Position front bow grip target & solve Front Arm 2-bone IK
    const bowReach =
      pose.state === 'defeat'
        ? 0.42
        : pose.state === 'idle'
          ? 0.68
          : 0.78 - safeDraw * 0.05;
    const cosA = Math.cos(effectiveAimAngle);
    const sinA = Math.sin(effectiveAimAngle);
    const gripTargetX = tmpShFront.x + cosA * bowReach + pose.frontArmRecoilX;
    const gripTargetY = tmpShFront.y + sinA * bowReach + pose.frontArmRecoilY;

    armFront.part.mesh.position.set(tmpShFront.x, tmpShFront.y, 0.068);
    solveTwoBoneIK(
      tmpShFront.x,
      tmpShFront.y,
      gripTargetX,
      gripTargetY,
      armFront.upperLen,
      armFront.lowerLen,
      -1, // Elbow drops downward/back naturally
      ikFrontArm,
    );
    armFront.upperBone.rotation.z = ikFrontArm.upperAngleRad - armFront.restUpperAngle;
    armFront.lowerBone.rotation.z =
      ikFrontArm.lowerAngleRad - armFront.restLowerAngle - armFront.upperBone.rotation.z;

    // 4. Position & flex imposing 3-bone recurve bow right inside the clenched fist
    bowPart.mesh.position.set(ikFrontArm.endX, ikFrontArm.endY, 0.052);
    bowPart.mesh.rotation.z = effectiveAimAngle;
    const flexAngle = Math.min(0.58, pose.bowFlex * 0.36);
    bowPart.bones[1]!.rotation.z = flexAngle; // Upper limb bends dramatically backward (-X)
    bowPart.bones[2]!.rotation.z = -flexAngle; // Lower limb bends dramatically backward (-X)
    bowPart.mesh.updateMatrixWorld(true);

    // Sample actual deformed bow tip positions in bodyRoot space for exact string lock
    bowUpperTipMarker.getWorldPosition(tmpTipUp);
    bodyRoot.worldToLocal(tmpTipUp);
    bowLowerTipMarker.getWorldPosition(tmpTipLo);
    bodyRoot.worldToLocal(tmpTipLo);

    const midTipX = 0.5 * (tmpTipUp.x + tmpTipLo.x);
    const midTipY = 0.5 * (tmpTipUp.y + tmpTipLo.y);
    const drawPull =
      pose.state === 'draw' || pose.state === 'focus'
        ? safeDraw * 0.58
        : pose.state === 'disruptor'
          ? 0.34 * pose.disruptorPulse
          : 0;
    const nockX = midTipX - cosA * (drawPull - pose.stringPluck * 0.28);
    const nockY = midTipY - sinA * (drawPull - pose.stringPluck * 0.28);

    // 5. Solve Back Drawing Arm 2-bone IK (nock / curved follow-through / quiver arrowGrabPoint!)
    tmpQuiverGrab.set(0, 0, 0);
    quiverGrabMarker.getWorldPosition(tmpQuiverGrab);
    bodyRoot.worldToLocal(tmpQuiverGrab);

    let backTargetX = nockX;
    let backTargetY = nockY;
    if (pose.drawHandBlendMode === 'follow_through') {
      const arc = pose.drawHandArcPhase;
      backTargetX = nockX - cosA * (0.28 * arc) - 0.16 * Math.sin(arc * Math.PI);
      backTargetY = nockY + 0.12 * Math.sin(arc * Math.PI);
    } else if (pose.drawHandBlendMode === 'reload_grab') {
      const t = pose.drawHandArcPhase;
      backTargetX = tmpShBack.x - 0.12 + (tmpQuiverGrab.x - (tmpShBack.x - 0.12)) * t;
      backTargetY = tmpShBack.y + (tmpQuiverGrab.y - tmpShBack.y) * t + 0.08 * Math.sin(t * Math.PI);
    } else if (pose.drawHandBlendMode === 'reload_nock') {
      const t = pose.drawHandArcPhase;
      backTargetX = tmpQuiverGrab.x + (nockX - tmpQuiverGrab.x) * t;
      backTargetY = tmpQuiverGrab.y + (nockY - tmpQuiverGrab.y) * t + 0.14 * Math.sin(t * Math.PI);
    } else if (pose.drawHandBlendMode === 'rest') {
      backTargetX = midTipX - cosA * 0.06;
      backTargetY = midTipY - sinA * 0.06 - 0.04;
    }

    armBack.part.mesh.position.set(tmpShBack.x, tmpShBack.y, -0.02);
    solveTwoBoneIK(
      tmpShBack.x,
      tmpShBack.y,
      backTargetX,
      backTargetY,
      armBack.upperLen,
      armBack.lowerLen,
      -1,
      ikBackArm,
    );
    armBack.upperBone.rotation.z = ikBackArm.upperAngleRad - armBack.restUpperAngle;
    armBack.lowerBone.rotation.z =
      ikBackArm.lowerAngleRad - armBack.restLowerAngle - armBack.upperBone.rotation.z;

    // 6. Update dual-layer high-contrast procedural bowstring (#F2EFE9 + #0E0E10 rim, #C9A45C full draw, #29B6C9 Disruptor)
    bowstringAttr.setXYZ(0, tmpTipUp.x, tmpTipUp.y, 0.056);
    bowstringAttr.setXYZ(1, nockX, nockY, 0.056);
    bowstringAttr.setXYZ(2, tmpTipLo.x, tmpTipLo.y, 0.056);
    bowstringAttr.needsUpdate = true;

    const placeSeg = (
      mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>,
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      thick: number,
      z: number,
    ): void => {
      const dx = x1 - x0;
      const dy = y1 - y0;
      mesh.position.set(0.5 * (x0 + x1), 0.5 * (y0 + y1), z);
      mesh.rotation.z = Math.atan2(dy, dx);
      mesh.scale.set(Math.max(0.01, Math.hypot(dx, dy)), thick, 1);
    };
    placeSeg(stringUpOutline, tmpTipUp.x, tmpTipUp.y, nockX, nockY, 0.024, 0.054);
    placeSeg(stringLoOutline, nockX, nockY, tmpTipLo.x, tmpTipLo.y, 0.024, 0.054);
    placeSeg(stringUpCore, tmpTipUp.x, tmpTipUp.y, nockX, nockY, 0.012, 0.056);
    placeSeg(stringLoCore, nockX, nockY, tmpTipLo.x, tmpTipLo.y, 0.012, 0.056);

    if (pose.disruptorPulse > 0.05) {
      bowstringMat.color.setHex(ICE_CYAN_HEX);
      stringCoreMat.color.setHex(ICE_CYAN_HEX);
      bowstringMat.opacity = 0.72 + 0.28 * pose.disruptorPulse;
      stringCoreMat.opacity = 0.78 + 0.22 * pose.disruptorPulse;
    } else if (aimState.sweetSpotActive || safeDraw >= 0.85) {
      bowstringMat.color.setHex(OLD_GOLD_HEX);
      stringCoreMat.color.setHex(OLD_GOLD_HEX);
      bowstringMat.opacity = 0.96;
      stringCoreMat.opacity = 0.96;
    } else {
      bowstringMat.color.setHex(0xf2efe9);
      stringCoreMat.color.setHex(0xf2efe9);
      bowstringMat.opacity = 0.9;
      stringCoreMat.opacity = 0.92;
    }

    // 7. Update proportional nocked arrow locked strictly between nockPoint & bow grip
    const material =
      aimState.nextShotMaterial === undefined ? 'steel' : aimState.nextShotMaterial;
    const showArrow =
      material !== null &&
      pose.nockedArrowVisible &&
      (pose.state === 'draw' ||
        pose.state === 'focus' ||
        pose.state === 'disruptor' ||
        pose.state === 'reload' ||
        pose.state === 'idle');
    nockedArrowMesh.visible = showArrow;
    if (showArrow) {
      tmpGripLocal.set(ikFrontArm.endX, ikFrontArm.endY, 0.062);
      tmpNockLocal.set(nockX, nockY, 0.062);
      const distToGrip = Math.hypot(
        tmpGripLocal.x - tmpNockLocal.x,
        tmpGripLocal.y - tmpNockLocal.y,
      );
      const arrowAngle = Math.atan2(
        tmpGripLocal.y - tmpNockLocal.y,
        tmpGripLocal.x - tmpNockLocal.x,
      );
      nockedArrowMesh.position.set(nockX, nockY, 0.062);
      nockedArrowMesh.rotation.z = arrowAngle;

      const bowId = aimState.activeBowId ?? 'hunter';
      const thickness = bowId === 'bone' ? 0.94 : bowId === 'willow' ? 0.62 : 0.74;
      const desiredLenUnits = Math.max(0.68, Math.min(1.06, distToGrip + 0.16));
      const lengthScale = desiredLenUnits / 0.96;
      nockedArrowMesh.scale.set(
        lengthScale,
        material === 'twig' ? thickness * 0.82 : thickness,
        1,
      );
      nockedArrowMat.color.setHex(
        pose.disruptorPulse > 0.1
          ? ICE_CYAN_HEX
          : aimState.sweetSpotActive
            ? OLD_GOLD_HEX
            : material === 'twig'
              ? CHARCOAL_WEAK_HEX
              : INK_BLACK_HEX,
      );
      sweetGlintMesh.visible = aimState.sweetSpotActive;
      if (aimState.sweetSpotActive) {
        const pulse = 0.9 + Math.sin(glintClockSec * 28) * 0.24;
        sweetGlintMesh.scale.set(pulse, pulse, 1);
      }
    }

    root.scale.x = facingSign;
    bodyRoot.updateMatrixWorld(true);
  };

  // Run initial neutral pose immediately (dt=0) so bone matrices & tips are valid on frame 0
  updatePoseAndIK(0);

  const setPosition = (x: number, y: number, z = 0): void => {
    root.position.set(x, y, z);
  };

  const setFacing = (facingX: 1 | -1): void => {
    facingSign = facingX;
    root.scale.x = facingX;
  };

  const setAimState = (state: ArcherAimState): void => {
    if (disposed) return;
    aimState = state;
  };

  const setPartTextures = (
    textures: Partial<Record<ArcherPartKey, THREE.Texture | null>>,
  ): void => {
    if (disposed) return;
    for (const key of ARCHER_PART_KEYS) {
      const tex = textures[key];
      if (tex !== undefined) {
        partMap[key].setTexture(tex);
      }
    }
  };

  const getAimPivotWorldPosition = (out: THREE.Vector3): THREE.Vector3 => {
    root.updateMatrixWorld(true);
    return aimPivot.getWorldPosition(out);
  };

  const getMuzzleWorldPosition = (out: THREE.Vector3): THREE.Vector3 => {
    root.updateMatrixWorld(true);
    return muzzleAnchor.getWorldPosition(out);
  };

  const getDebugReadout = (): ArcherDebugReadout => {
    root.updateMatrixWorld(true);
    const out = animMachine.getOutput();
    bowUpperTipMarker.getWorldPosition(tmpTipUp);
    bowLowerTipMarker.getWorldPosition(tmpTipLo);
    quiverGrabMarker.getWorldPosition(tmpQuiverGrab);
    bowPart.mesh.getWorldPosition(tmpWorld);
    const nockWx = bowstringAttr.getX(1) * facingSign + root.position.x;
    const nockWy = bowstringAttr.getY(1) + root.position.y;
    const hipWy = root.position.y + baseHipY + out.hipOffsetY;
    // Pixel-verified torso hem ratio: (botY=646 - collar=73) / (hip=419 - collar=73) = 1.656
    const torsoBottomWorldY =
      root.position.y + (baseHipY + out.hipOffsetY) - torsoHipOff.y + torsoHipOff.y * 1.656;
    // Pixel-verified assembled rest height (hat top pixel above ground plane y=0)
    const approxHeroHeight = 2.307;
    const visibleLegRatio = Math.max(
      0,
      Math.min(1, (torsoBottomWorldY - root.position.y) / approxHeroHeight),
    );
    const bowHeightWorld = Math.hypot(
      tmpTipUp.x - tmpTipLo.x,
      tmpTipUp.y - tmpTipLo.y,
    );
    return {
      state: out.state,
      weaponProfile: out.weaponProfile,
      bowFlex: out.bowFlex,
      disruptorPulse: out.disruptorPulse,
      stringPluck: out.stringPluck,
      tremorValue: out.tremorValue,
      reloadProgress: out.reloadProgress,
      hipWorldY: hipWy,
      frontAnkleWorldY: root.position.y + ikFrontLeg.endY,
      backAnkleWorldY: root.position.y + ikBackLeg.endY,
      frontAnkleWorldX: root.position.x + ikFrontLeg.endX * facingSign,
      backAnkleWorldX: root.position.x + ikBackLeg.endX * facingSign,
      visibleLegRatio,
      bowHeightWorld,
      headHatDeltaRad: Math.abs(out.hatPitchRad - out.headPitchRad),
      quiverRenderOrder: quiverPart.mesh.renderOrder,
      armFrontRenderOrder: armFront.part.mesh.renderOrder,
      torsoRenderOrder: torsoPart.mesh.renderOrder,
      cloakRenderOrder: cloakPart.mesh.renderOrder,
      cloakTipRotRad: out.cloakRotRads[3] ?? 0,
      quiverGrabWorld: { x: tmpQuiverGrab.x, y: tmpQuiverGrab.y },
      bowUpperTipWorld: { x: tmpTipUp.x, y: tmpTipUp.y },
      bowLowerTipWorld: { x: tmpTipLo.x, y: tmpTipLo.y },
      bowGripWorld: { x: tmpWorld.x, y: tmpWorld.y },
      nockWorld: { x: nockWx, y: nockWy },
    };
  };

  const update = (dt: number): void => {
    if (disposed || !Number.isFinite(dt) || dt < 0) return;
    const safeDt = Math.min(dt, 0.05);
    glintClockSec += safeDt;
    updatePoseAndIK(safeDt);
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    for (const key of ARCHER_PART_KEYS) {
      partMap[key].dispose();
    }
    shadowGeo.dispose();
    shadowMat.dispose();
    bowstringGeo.dispose();
    bowstringMat.dispose();
    stringSegGeo.dispose();
    stringOutlineMat.dispose();
    stringCoreMat.dispose();
    nockedArrowGeo.dispose();
    nockedArrowMat.dispose();
    sweetGlintGeo.dispose();
    sweetGlintMat.dispose();
    root.clear();
  };

  return {
    root,
    setPosition,
    setFacing,
    setAimState,
    setPartTextures,
    getPartNames: () => ARCHER_PART_KEYS,
    triggerRelease: () => animMachine.triggerRelease(),
    triggerHurt: () => animMachine.triggerHurt(),
    triggerDisruptor: () => animMachine.triggerDisruptor(),
    setDefeat: (defeated: boolean) => animMachine.setDefeat(defeated),
    getAnimState: () => animMachine.getOutput().state,
    getDebugReadout,
    getAimPivotWorldPosition,
    getMuzzleWorldPosition,
    update,
    dispose,
  };
}
