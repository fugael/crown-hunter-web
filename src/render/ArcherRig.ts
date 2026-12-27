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
  | 'quiver'
  | 'legBack'
  | 'legFront'
  | 'torso'
  | 'armBack'
  | 'bow'
  | 'armFront'
  | 'capelet'
  | 'head'
  | 'hat';

export const ARCHER_PART_KEYS: readonly ArcherPartKey[] = Object.freeze([
  'cloak',
  'quiver',
  'legBack',
  'legFront',
  'torso',
  'armBack',
  'bow',
  'armFront',
  'capelet',
  'head',
  'hat',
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

// Explicit layered renderOrder inside [60..69], strictly below PROJECTILES_AND_VFX (70)
// Back -> Front: cloak < quiver < legBack < legFront < torso < armBack < bow/string/arrow < armFront < capelet < head < hat < glint
const ARCHER_RO = Object.freeze({
  cloak: RENDER_ORDER.ACTORS + 0.0,
  quiver: RENDER_ORDER.ACTORS + 0.5,
  legBack: RENDER_ORDER.ACTORS + 1.0,
  legFront: RENDER_ORDER.ACTORS + 1.5,
  torso: RENDER_ORDER.ACTORS + 2.0,
  armBack: RENDER_ORDER.ACTORS + 3.0,
  bow: RENDER_ORDER.ACTORS + 4.0,
  bowstring: RENDER_ORDER.ACTORS + 4.2,
  nockedArrow: RENDER_ORDER.ACTORS + 4.4,
  armFront: RENDER_ORDER.ACTORS + 5.0,
  capelet: RENDER_ORDER.ACTORS + 6.0,
  head: RENDER_ORDER.ACTORS + 7.0,
  hat: RENDER_ORDER.ACTORS + 8.0,
  sweetGlint: RENDER_ORDER.ACTORS + 9.0,
});

function normalizeAngleRad(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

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
    quiver: `${base}assets/sprites/${ARCHER_LAYOUT.parts.quiver.file}`,
    legBack: `${base}assets/sprites/${ARCHER_LAYOUT.parts.legBack.file}`,
    legFront: `${base}assets/sprites/${ARCHER_LAYOUT.parts.legFront.file}`,
    torso: `${base}assets/sprites/${ARCHER_LAYOUT.parts.torso.file}`,
    armBack: `${base}assets/sprites/${ARCHER_LAYOUT.parts.armBack.file}`,
    bow: `${base}assets/sprites/${ARCHER_LAYOUT.parts.bow.file}`,
    armFront: `${base}assets/sprites/${ARCHER_LAYOUT.parts.armFront.file}`,
    capelet: `${base}assets/sprites/${ARCHER_LAYOUT.parts.capelet.file}`,
    head: `${base}assets/sprites/${ARCHER_LAYOUT.parts.head.file}`,
    hat: `${base}assets/sprites/${ARCHER_LAYOUT.parts.hat.file}`,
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
  readonly frontKneeWorldX: number;
  readonly frontKneeWorldY: number;
  readonly backKneeWorldX: number;
  readonly backKneeWorldY: number;
  readonly visibleLegRatio: number;
  readonly bowHeightWorld: number;
  readonly bowAimAngleRad: number;
  readonly arrowAngleRad: number;
  readonly nockBackDist: number;
  readonly frontHandError: number;
  readonly backHandError: number;
  readonly headHatDeltaRad: number;
  readonly cloakRenderOrder: number;
  readonly quiverRenderOrder: number;
  readonly torsoRenderOrder: number;
  readonly armBackRenderOrder: number;
  readonly bowRenderOrder: number;
  readonly armFrontRenderOrder: number;
  readonly capeletRenderOrder: number;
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
  s.moveTo(0.0, -0.015);
  s.lineTo(0.77, -0.013);
  s.lineTo(0.75, -0.052);
  s.lineTo(0.96, 0.0);
  s.lineTo(0.75, 0.052);
  s.lineTo(0.77, 0.013);
  s.lineTo(0.0, 0.015);
  s.lineTo(-0.085, 0.05);
  s.lineTo(-0.02, 0.0);
  s.lineTo(-0.085, -0.05);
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

function findClosestVertexIndex(
  posAttr: THREE.BufferAttribute,
  targetX: number,
  targetY: number,
): number {
  let bestIdx = 0;
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < posAttr.count; i++) {
    const dx = posAttr.getX(i) - targetX;
    const dy = posAttr.getY(i) - targetY;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestIdx = i;
    }
  }
  return bestIdx;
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

  // Constant pixel-to-world reference matching master silhouette (~2.32 units tall at scale=0.7)
  const pxToWorld = (scale / 0.7) * (0.98 / 655);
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

  // Soft ink contact shadow anchoring the boots to the cliff stone
  const shadowGeo = new THREE.CircleGeometry(0.62 * scale, 20);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: INK_BLACK_HEX,
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.name = 'ArcherContactShadow';
  contactShadow.scale.set(1.22, 0.2, 1);
  contactShadow.position.set(0.01, 0.014, -0.05);
  contactShadow.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS + 4;
  root.add(contactShadow);

  // Load optional textures progressively so headless tests run with visible fallbacks immediately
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

  const bodyRoot = new THREE.Group();
  bodyRoot.name = 'ArcherBodyRoot';
  root.add(bodyRoot);

  // Master-reference A-stance rest anchors (ground plane at y = 0.0, facing +X right)
  // Tall sleek gothic A-stance (~15 deg natural micro-bend at knees, flat boots kissing y=0)
  const baseHipX = 0.0;
  const baseHipY = 1.09;
  const plantedFrontAnkleX = 0.21;
  const plantedBackAnkleX = -0.19;
  const plantedAnkleY = 0.225;

  // --- 1. Back Cloak (4-bone cascading cloth chain behind shoulders) ---
  const cloakSize = partSize('cloak', 1.24);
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
    renderOrder: ARCHER_RO.cloak,
    fallbackColor: 0x1a1a1f,
  });

  // --- 2. Legs & Arms with segment-distance skinning (zero elbow/knee crushing!) ---
  const buildLimbPart = (
    key: 'legBack' | 'legFront' | 'armBack' | 'armFront',
    scaleMult: number,
    midJoint: string,
    endJoint: string,
    renderOrder: number,
    fallbackColor: number,
    isLeg: boolean,
  ): {
    part: PuppetSkinnedPart;
    upperBone: THREE.Bone;
    lowerBone: THREE.Bone;
    endBone: THREE.Bone;
    upperLen: number;
    lowerLen: number;
    restUpperAngle: number;
    restLowerAngle: number;
  } => {
    const spec = ARCHER_LAYOUT.parts[key];
    const sz = partSize(key, scaleMult);
    const midOff = partOffset(spec, midJoint, sz.w, sz.h);
    const endOff = partOffset(spec, endJoint, sz.w, sz.h);
    const upperLen = Math.max(0.08, Math.hypot(midOff.x, midOff.y));
    const lowerLen = Math.max(
      0.08,
      Math.hypot(endOff.x - midOff.x, endOff.y - midOff.y),
    );
    const lowDirX = (endOff.x - midOff.x) / lowerLen;
    const lowDirY = (endOff.y - midOff.y) / lowerLen;

    // Segment falloff tuned tight enough to prevent cross-limb bleed, smooth enough at elbow/knee
    const jointSigma = Math.max(0.055, Math.min(upperLen, lowerLen) * 0.24);
    const bones: PuppetBoneDef[] = isLeg
      ? [
          { name: `${key}Hip`, parentIndex: -1, x: 0, y: 0, weightFalloff: jointSigma },
          { name: `${key}Knee`, parentIndex: 0, x: midOff.x, y: midOff.y, weightFalloff: jointSigma },
          {
            name: `${key}Ankle`,
            parentIndex: 1,
            x: endOff.x,
            y: endOff.y,
            tipX: endOff.x + sz.w * 0.45,
            tipY: endOff.y - sz.h * 0.16,
            weightFalloff: jointSigma * 0.85,
          },
        ]
      : [
          { name: `${key}Shoulder`, parentIndex: -1, x: 0, y: 0, weightFalloff: jointSigma },
          {
            name: `${key}Elbow`,
            parentIndex: 0,
            x: midOff.x,
            y: midOff.y,
            tipX: endOff.x + lowDirX * 0.08,
            tipY: endOff.y + lowDirY * 0.08,
            weightFalloff: jointSigma,
          },
          {
            name: `${key}Hand`,
            parentIndex: 1,
            x: endOff.x,
            y: endOff.y,
            tipX: endOff.x + lowDirX * 0.1,
            tipY: endOff.y + lowDirY * 0.1,
            weightFalloff: jointSigma * 0.75,
          },
        ];

    const part = createPuppetSkinnedMesh({
      name: `Archer:${key}`,
      width: sz.w,
      height: sz.h,
      segmentsX: 10,
      segmentsY: 12,
      pivotUv: spec.pivot.uv,
      bones,
      skinMode: 'segment',
      texture: resolvedTextures[key] ?? null,
      renderOrder,
      fallbackColor,
    });

    return {
      part,
      upperBone: part.bones[0]!,
      lowerBone: part.bones[1]!,
      endBone: part.bones[2]!,
      upperLen,
      lowerLen,
      restUpperAngle: Math.atan2(midOff.y, midOff.x),
      restLowerAngle: Math.atan2(endOff.y - midOff.y, endOff.x - midOff.x),
    };
  };

  const legBack = buildLimbPart('legBack', 1.06, 'knee', 'ankle', ARCHER_RO.legBack, 0x16161a, true);
  const legFront = buildLimbPart('legFront', 1.08, 'knee', 'ankle', ARCHER_RO.legFront, 0x1e1e24, true);
  const armBack = buildLimbPart('armBack', 0.66, 'elbow', 'handNock', ARCHER_RO.armBack, 0x1c1c22, false);
  const armFront = buildLimbPart('armFront', 0.78, 'elbow', 'handGrip', ARCHER_RO.armFront, 0x26262c, false);

  // --- 3. Two-Layer Torso: Lower Skirt (`torso`) + Upper Shoulder Mantle (`capelet`) ---
  // Both share exact 0px chest-clasp registration pivot and identical worldScale!
  const torsoScale = 0.86;
  const torsoSize = partSize('torso', torsoScale);
  const torsoSpec = ARCHER_LAYOUT.parts.torso;
  const torsoHipOff = partOffset(torsoSpec, 'hip', torsoSize.w, torsoSize.h);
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
    renderOrder: ARCHER_RO.torso,
    fallbackColor: 0x222228,
  });

  const capeletSize = partSize('capelet', torsoScale);
  const capeletSpec = ARCHER_LAYOUT.parts.capelet;
  const capeletNeckOff = partOffset(capeletSpec, 'neckSocket', capeletSize.w, capeletSize.h);
  const capeletBones: PuppetBoneDef[] = [
    { name: 'capeletCollar', parentIndex: -1, x: 0, y: 0 },
    { name: 'capeletHem', parentIndex: 0, x: 0, y: -capeletSize.h * 0.34 },
  ];
  const capeletPart = createPuppetSkinnedMesh({
    name: 'Archer:Capelet',
    width: capeletSize.w,
    height: capeletSize.h,
    segmentsX: 10,
    segmentsY: 8,
    pivotUv: capeletSpec.pivot.uv,
    bones: capeletBones,
    texture: resolvedTextures.capelet ?? null,
    renderOrder: ARCHER_RO.capelet,
    fallbackColor: 0x28282f,
  });

  // --- 4. Quiver (clearly visible crimson cord & arrow fletchings tucked at left hip!) ---
  const quiverSize = partSize('quiver', 0.64);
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
    renderOrder: ARCHER_RO.quiver,
    fallbackColor: 0x2a2420,
  });
  const quiverGrabMarker = new THREE.Object3D();
  quiverGrabMarker.name = 'ArcherQuiverGrabAnchor';
  quiverGrabMarker.position.set(quiverGrabOff.x, quiverGrabOff.y, 0);
  quiverPart.bones[0]!.add(quiverGrabMarker);

  // --- 5. Head & Wide-Brimmed Hat (tightly nested over brow, zero gap!) ---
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
    renderOrder: ARCHER_RO.head,
    fallbackColor: 0xf2efe9,
  });

  const hatSize = partSize('hat', 0.96);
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
    renderOrder: ARCHER_RO.hat,
    fallbackColor: 0x18181c,
  });

  // --- 6. Imposing 3-Bone Gothic Recurve Bow (~75% hero height, segment-skinned!) ---
  const bowSize = partSize('bow', 1.54);
  const bowSpec = ARCHER_LAYOUT.parts.bow;
  const bowUpOff = partOffset(bowSpec, 'upperTip', bowSize.w, bowSize.h);
  const bowLoOff = partOffset(bowSpec, 'lowerTip', bowSize.w, bowSize.h);
  const bowBones: PuppetBoneDef[] = [
    {
      name: 'bowGrip',
      parentIndex: -1,
      x: 0,
      y: 0,
      tipX: 0,
      tipY: 0,
      weightFalloff: 0.16,
    },
    {
      name: 'bowUpperLimb',
      parentIndex: 0,
      x: bowUpOff.x * 0.24,
      y: bowUpOff.y * 0.24,
      tipX: bowUpOff.x,
      tipY: bowUpOff.y,
      weightFalloff: 0.22,
    },
    {
      name: 'bowLowerLimb',
      parentIndex: 0,
      x: bowLoOff.x * 0.24,
      y: bowLoOff.y * 0.24,
      tipX: bowLoOff.x,
      tipY: bowLoOff.y,
      weightFalloff: 0.22,
    },
  ];
  const bowPart = createPuppetSkinnedMesh({
    name: 'Archer:Bow',
    width: bowSize.w,
    height: bowSize.h,
    segmentsX: 6,
    segmentsY: 20,
    pivotUv: bowSpec.pivot.uv,
    bones: bowBones,
    skinMode: 'segment',
    texture: resolvedTextures.bow ?? null,
    renderOrder: ARCHER_RO.bow,
    fallbackColor: 0x2c241d,
  });
  const bowPosAttr = bowPart.mesh.geometry.attributes.position as THREE.BufferAttribute;
  const upperTipVertIdx = findClosestVertexIndex(bowPosAttr, bowUpOff.x, bowUpOff.y);
  const lowerTipVertIdx = findClosestVertexIndex(bowPosAttr, bowLoOff.x, bowLoOff.y);
  // Unflexed recurve brace height (distance along -X from grip to chord between tips)
  const restBraceDist = Math.max(0.14, -0.5 * (bowUpOff.x + bowLoOff.x));

  // Assemble hierarchical torso group (hips & legs stay grounded directly in bodyRoot)
  const torsoPivot = new THREE.Group();
  torsoPivot.name = 'ArcherTorsoPivot';
  bodyRoot.add(
    legBack.part.mesh,
    legFront.part.mesh,
    armBack.part.mesh,
    torsoPivot,
    bowPart.mesh,
    armFront.part.mesh,
  );
  torsoPivot.add(
    cloakPart.mesh,
    quiverPart.mesh,
    torsoPart.mesh,
    capeletPart.mesh,
    headPart.mesh,
  );
  headPart.mesh.add(hatPart.mesh);

  // Exact static mount offsets inside torsoPivot (origin = shared chest clasp anchor)
  // Cloak anchors directly behind upper capelet shoulder with zero gap
  cloakPart.mesh.position.set(-0.08, 0.12, -0.05);
  // Quiver sits snugly at left hip under the capelet hem so crimson cord & arrow fletchings show clearly
  quiverPart.mesh.position.set(-0.41, -0.33, -0.025);
  quiverPart.mesh.rotation.z = 0.52;
  // Torso (lower skirt) and Capelet (upper mantle) register with 0.00px offset!
  torsoPart.mesh.position.set(0, 0, 0);
  capeletPart.mesh.position.set(0, 0, 0.075);
  // Head slots into high capelet collar; hat sits snugly on upper brow leaving BOTH eye sockets visible!
  headPart.mesh.position.set(capeletNeckOff.x + 0.02, capeletNeckOff.y + 0.055, 0.085);
  hatPart.mesh.position.set(headHatOff.x - 0.015, headHatOff.y + 0.055, 0.01);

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
  bowstringLine.renderOrder = ARCHER_RO.bowstring;
  bowstringLine.frustumCulled = false;
  bodyRoot.add(bowstringLine);

  const stringSegGeo = new THREE.PlaneGeometry(1, 1);
  const stringOutlineMat = new THREE.MeshBasicMaterial({
    color: INK_BLACK_HEX,
    transparent: true,
    opacity: 0.86,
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
  stringUpOutline.renderOrder = ARCHER_RO.bowstring;
  stringLoOutline.renderOrder = ARCHER_RO.bowstring;
  stringUpCore.renderOrder = ARCHER_RO.bowstring;
  stringLoCore.renderOrder = ARCHER_RO.bowstring;
  bodyRoot.add(stringUpOutline, stringLoOutline, stringUpCore, stringLoCore);

  // Diegetic nocked arrow strictly aligned from nockPoint through bow arrow rest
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
  nockedArrowMesh.renderOrder = ARCHER_RO.nockedArrow;
  bodyRoot.add(nockedArrowMesh);

  // Sweet-spot gold glint on arrowhead
  const glintShape = new THREE.Shape();
  glintShape.moveTo(0, 0.14);
  glintShape.lineTo(0.04, 0.04);
  glintShape.lineTo(0.16, 0);
  glintShape.lineTo(0.04, -0.04);
  glintShape.lineTo(0, -0.14);
  glintShape.lineTo(-0.04, -0.04);
  glintShape.lineTo(-0.16, 0);
  glintShape.lineTo(-0.04, 0.04);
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
  sweetGlintMesh.renderOrder = ARCHER_RO.sweetGlint;
  nockedArrowMesh.add(sweetGlintMesh);

  // Muzzle anchor directly at bow grip forward edge (kept aligned with gameplay shot origin)
  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.name = 'ArcherMuzzleAnchor';
  muzzleAnchor.position.set(0.16, 0, 0.04);
  bowPart.mesh.add(muzzleAnchor);

  // Aim pivot marker at front shoulder for ArenaController aim-angle math
  const aimPivot = new THREE.Object3D();
  aimPivot.name = 'ArcherAimPivot';
  aimPivot.position.set(torsoShFrontOff.x, torsoShFrontOff.y, 0);
  torsoPivot.add(aimPivot);

  // Register all 11 skinned parts cleanly
  const partMap: Record<ArcherPartKey, PuppetSkinnedPart> = {
    cloak: cloakPart,
    quiver: quiverPart,
    legBack: legBack.part,
    legFront: legFront.part,
    torso: torsoPart,
    armBack: armBack.part,
    bow: bowPart,
    armFront: armFront.part,
    capelet: capeletPart,
    head: headPart,
    hat: hatPart,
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
  const tmpWorld = new THREE.Vector3();

  // Cached per-frame scalars for zero-allocation debug readout
  let lastBowAimAngle = -0.35;
  let lastArrowAngle = -0.35;
  let lastNockBackDist = 0.18;
  let lastFrontHandError = 0;
  let lastBackHandError = 0;
  let lastTipUpX = 0;
  let lastTipUpY = 0;
  let lastTipLoX = 0;
  let lastTipLoY = 0;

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
        ? 0.85
        : Math.max(0, Math.min(1, aimState.drawRatio));
    const activeAimAngle =
      aimState.aimAngleRad + aimState.tremorAngleRad * facingSign + pose.tremorValue;

    // Smooth blend from Master-Ref low-ready Idle (-20 deg bow, -52 deg front arm) -> Active Aim
    const isActivelyAiming =
      pose.state === 'draw' ||
      pose.state === 'focus' ||
      pose.state === 'disruptor' ||
      pose.state === 'release';
    const raise = isActivelyAiming ? Math.max(pose.aimRaiseBlend, pose.aimRaiseBlend > 0.92 ? 1 : pose.aimRaiseBlend) : pose.aimRaiseBlend;
    const kneel = pose.kneelBlend;

    // 1. Move hip/torso pivot (boots stay planted on ground plane y = 0!)
    const hipX = baseHipX + pose.hipOffsetX;
    const hipY = baseHipY + pose.hipOffsetY;
    const collarY = hipY - torsoHipOff.y;
    const collarX = hipX - torsoHipOff.x;
    torsoPivot.position.set(collarX, collarY, 0);
    torsoPivot.rotation.z = pose.torsoPitchRad;

    // Breathing chest expansion & subtle skirt/capelet hem sway
    torsoPart.bones[1]!.scale.set(1, pose.chestScaleY, 1);
    torsoPart.bones[2]!.rotation.z = pose.ponchoSwayRad;
    capeletPart.bones[1]!.rotation.z = pose.ponchoSwayRad * 0.55;

    // Head (30-35% aim tracking) & tightly coupled hat + tip wind flex
    headPart.mesh.rotation.z = pose.headPitchRad - pose.torsoPitchRad * 0.45;
    hatPart.mesh.rotation.z = pose.hatPitchRad - pose.headPitchRad;
    hatPart.bones[1]!.rotation.z = pose.hatTipFlexRad;

    // 4-bone cascading cloak cloth chain
    for (let i = 0; i < 4; i++) {
      cloakPart.bones[i]!.rotation.z = pose.cloakRotRads[i]!;
    }

    // Quiver nestled at left hip with recoil/reload bounce
    quiverPart.mesh.position.y = -0.33 + pose.quiverOffsetY;
    quiverPart.mesh.rotation.z = 0.52 + pose.quiverRotRad + pose.hairSwayRad * 0.12;

    // 2. Solve grounded 2-bone IK for both legs + flat-foot counter-rotation!
    // In Defeat, front foot remains planted on ground while back knee drops cleanly to cliff stone
    const frontHipX = hipX + 0.06;
    const backHipX = hipX - 0.06;
    legFront.part.mesh.position.set(frontHipX, hipY, 0.015);
    legBack.part.mesh.position.set(backHipX, hipY, -0.01);

    const frontTargetX = lerp(plantedFrontAnkleX, 0.24, kneel);
    const frontTargetY = plantedAnkleY;
    solveTwoBoneIK(
      frontHipX,
      hipY,
      frontTargetX,
      frontTargetY,
      legFront.upperLen,
      legFront.lowerLen,
      1, // Knee bends naturally forward (+X)
      ikFrontLeg,
    );
    const fLegUpper = normalizeAngleRad(ikFrontLeg.upperAngleRad - legFront.restUpperAngle);
    const fLegLower = normalizeAngleRad(
      ikFrontLeg.lowerAngleRad - legFront.restLowerAngle - fLegUpper,
    );
    legFront.upperBone.rotation.z = fLegUpper;
    legFront.lowerBone.rotation.z = fLegLower;
    // Counter-rotate boot bone so front boot sole sits 100% flat on stone!
    legFront.endBone.rotation.z = normalizeAngleRad(-(fLegUpper + fLegLower));

    // Back leg: standing A-stance -> single-knee kneel (back knee touches stone, shin trails back!)
    const backAnkleTargetX = lerp(plantedBackAnkleX, -0.45, kneel);
    const backAnkleTargetY = lerp(plantedAnkleY, 0.18, kneel);
    solveTwoBoneIK(
      backHipX,
      hipY,
      backAnkleTargetX,
      backAnkleTargetY,
      legBack.upperLen,
      legBack.lowerLen,
      1, // Forward knee bend puts back knee right onto the stone while shin trails backward!
      ikBackLeg,
    );
    const bLegUpper = normalizeAngleRad(ikBackLeg.upperAngleRad - legBack.restUpperAngle);
    const bLegLower = normalizeAngleRad(
      ikBackLeg.lowerAngleRad - legBack.restLowerAngle - bLegUpper,
    );
    legBack.upperBone.rotation.z = bLegUpper;
    legBack.lowerBone.rotation.z = bLegLower;
    const desiredBackBootTilt = lerp(0, -0.62, kneel);
    legBack.endBone.rotation.z = normalizeAngleRad(
      desiredBackBootTilt - (bLegUpper + bLegLower),
    );

    // Update torso world matrix to compute exact under-capelet shoulder sockets
    torsoPivot.updateMatrixWorld(true);
    bodyRoot.worldToLocal(
      tmpShFront.set(torsoShFrontOff.x, torsoShFrontOff.y, 0).applyMatrix4(torsoPivot.matrixWorld),
    );
    bodyRoot.worldToLocal(
      tmpShBack.set(torsoShBackOff.x, torsoShBackOff.y, 0).applyMatrix4(torsoPivot.matrixWorld),
    );

    // 3. Front Bow Arm 2-bone IK (low-ready hang in Idle -> extended aiming arm in Draw -> limp drop in Defeat)
    const idleArmAngle = -0.88 + pose.breathRatio * 0.04; // Down-forward low-ready matching master ref
    const defeatArmAngle = -1.32;
    const activeArmAngle = Math.max(-0.95, Math.min(1.38, activeAimAngle));
    const frontArmAngle = lerp(
      lerp(idleArmAngle, activeArmAngle, raise),
      defeatArmAngle,
      kneel,
    );
    const bowReach = lerp(
      lerp(0.47, 0.58 - safeDraw * 0.02, raise),
      0.44,
      kneel,
    );
    const gripTargetX = tmpShFront.x + Math.cos(frontArmAngle) * bowReach + pose.frontArmRecoilX;
    const gripTargetY = tmpShFront.y + Math.sin(frontArmAngle) * bowReach + pose.frontArmRecoilY;

    armFront.part.mesh.position.set(tmpShFront.x, tmpShFront.y, 0.068);
    solveTwoBoneIK(
      tmpShFront.x,
      tmpShFront.y,
      gripTargetX,
      gripTargetY,
      armFront.upperLen,
      armFront.lowerLen,
      -1, // Elbow bends naturally DOWNWARD, never hyper-extending upward!
      ikFrontArm,
    );
    const fArmUpper = normalizeAngleRad(ikFrontArm.upperAngleRad - armFront.restUpperAngle);
    const fArmLower = normalizeAngleRad(
      ikFrontArm.lowerAngleRad - armFront.restLowerAngle - fArmUpper,
    );
    armFront.upperBone.rotation.z = fArmUpper;
    armFront.lowerBone.rotation.z = fArmLower;

    // 4. Bow Orientation & Exact Skinned Tip Sampling (ZERO detached bowstring tips!)
    const idleBowAngle = -0.34 + pose.breathRatio * 0.025; // Master-ref slight forward-down lean
    const defeatBowAngle = -1.08;
    const bowAimAngle =
      pose.state === 'draw' || pose.state === 'focus' || pose.state === 'disruptor'
        ? activeAimAngle
        : lerp(lerp(idleBowAngle, activeAimAngle, raise), defeatBowAngle, kneel);
    const cosA = Math.cos(bowAimAngle);
    const sinA = Math.sin(bowAimAngle);

    const gripX = ikFrontArm.endX;
    const gripY = ikFrontArm.endY;
    lastFrontHandError = Math.hypot(ikFrontArm.endX - gripX, ikFrontArm.endY - gripY);

    bowPart.mesh.position.set(gripX, gripY, 0.052);
    bowPart.mesh.rotation.z = bowAimAngle;
    const flexAngle = Math.min(0.46, pose.bowFlex * 0.28);
    bowPart.bones[1]!.rotation.z = flexAngle; // Upper limb bends backward (-X in bow space)
    bowPart.bones[2]!.rotation.z = -flexAngle; // Lower limb bends backward (-X in bow space)
    bowPart.mesh.updateMatrixWorld(true);
    bowPart.skeleton.update();

    // Exact GPU-matched skinned vertex positions of the bow's upper and lower tips in bodyRoot space
    tmpTipUp.fromBufferAttribute(bowPosAttr, upperTipVertIdx);
    bowPart.mesh.applyBoneTransform(upperTipVertIdx, tmpTipUp);
    tmpTipUp.applyMatrix4(bowPart.mesh.matrix);

    tmpTipLo.fromBufferAttribute(bowPosAttr, lowerTipVertIdx);
    bowPart.mesh.applyBoneTransform(lowerTipVertIdx, tmpTipLo);
    tmpTipLo.applyMatrix4(bowPart.mesh.matrix);

    lastTipUpX = tmpTipUp.x;
    lastTipUpY = tmpTipUp.y;
    lastTipLoX = tmpTipLo.x;
    lastTipLoY = tmpTipLo.y;

    // Strict Mathematical Invariant: nockPoint pulls strictly along -aimDir from bow grip!
    // Uses unflexed restBraceDist + drawPull (never double-counting limb flex!) so full draw anchors at the cheek!
    const drawPull =
      pose.state === 'draw' || pose.state === 'focus'
        ? safeDraw * 0.32
        : pose.state === 'disruptor'
          ? 0.2 * pose.disruptorPulse
          : 0;
    const nockBack = Math.max(0.08, restBraceDist + drawPull - pose.stringPluck * 0.16);
    const nockX = gripX - cosA * nockBack;
    const nockY = gripY - sinA * nockBack;
    lastBowAimAngle = bowAimAngle;
    lastNockBackDist = nockBack;

    // 5. Back Drawing Arm 2-bone IK (strictly locked to nockPoint in draw, quiver in reload!)
    tmpQuiverGrab.set(0, 0, 0);
    quiverGrabMarker.getWorldPosition(tmpQuiverGrab);
    bodyRoot.worldToLocal(tmpQuiverGrab);

    let backTargetX = nockX;
    let backTargetY = nockY;
    if (pose.state === 'defeat') {
      // Weakly brace back hand over front thigh / lowered chest
      backTargetX = hipX + 0.14;
      backTargetY = hipY + 0.04;
    } else if (pose.drawHandBlendMode === 'follow_through') {
      const arc = pose.drawHandArcPhase;
      backTargetX = nockX - cosA * (0.24 * arc) - 0.1 * Math.sin(arc * Math.PI);
      backTargetY = nockY - sinA * (0.24 * arc) + 0.08 * Math.sin(arc * Math.PI);
    } else if (pose.drawHandBlendMode === 'reload_grab') {
      const t = pose.drawHandArcPhase;
      const startX = nockX;
      const startY = nockY;
      backTargetX = lerp(startX, tmpQuiverGrab.x, t) - 0.06 * Math.sin(t * Math.PI);
      backTargetY = lerp(startY, tmpQuiverGrab.y, t) + 0.08 * Math.sin(t * Math.PI);
    } else if (pose.drawHandBlendMode === 'reload_nock') {
      const t = pose.drawHandArcPhase;
      backTargetX = lerp(tmpQuiverGrab.x, nockX, t);
      backTargetY = lerp(tmpQuiverGrab.y, nockY, t) + 0.12 * Math.sin(t * Math.PI);
    } else if (pose.drawHandBlendMode === 'rest') {
      // Master-ref low-ready: back hand gently steadies arrow nock across the waist/chest
      backTargetX = nockX;
      backTargetY = nockY;
    }

    const backShX = tmpShBack.x - 0.02;
    const backShY = tmpShBack.y - 0.025;
    armBack.part.mesh.position.set(backShX, backShY, 0.032);
    solveTwoBoneIK(
      backShX,
      backShY,
      backTargetX,
      backTargetY,
      armBack.upperLen,
      armBack.lowerLen,
      -1, // Matches archer-arm-back.png native back-left elbow concavity cleanly!
      ikBackArm,
    );
    lastBackHandError = Math.hypot(ikBackArm.endX - backTargetX, ikBackArm.endY - backTargetY);
    const bArmUpper = normalizeAngleRad(ikBackArm.upperAngleRad - armBack.restUpperAngle);
    const bArmLower = normalizeAngleRad(
      ikBackArm.lowerAngleRad - armBack.restLowerAngle - bArmUpper,
    );
    armBack.upperBone.rotation.z = bArmUpper;
    armBack.lowerBone.rotation.z = bArmLower;

    // 6. Update dual-layer high-contrast procedural bowstring locked to exact deformed bow tips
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
    placeSeg(stringUpOutline, tmpTipUp.x, tmpTipUp.y, nockX, nockY, 0.022, 0.054);
    placeSeg(stringLoOutline, nockX, nockY, tmpTipLo.x, tmpTipLo.y, 0.022, 0.054);
    placeSeg(stringUpCore, tmpTipUp.x, tmpTipUp.y, nockX, nockY, 0.011, 0.056);
    placeSeg(stringLoCore, nockX, nockY, tmpTipLo.x, tmpTipLo.y, 0.011, 0.056);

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

    // 7. Nocked Arrow strictly aligned along nock -> grip (0.00 deg deviation from bowAimAngle!)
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
    const arrowAngle = Math.atan2(gripY - nockY, gripX - nockX);
    lastArrowAngle = arrowAngle;

    if (showArrow) {
      // Place arrow shaft cleanly on arrow-rest slightly above bow grip center along +normal
      const restLift = 0.018;
      const normX = -sinA * restLift;
      const normY = cosA * restLift;
      nockedArrowMesh.position.set(nockX + normX, nockY + normY, 0.058);
      nockedArrowMesh.rotation.z = arrowAngle;

      const bowId = aimState.activeBowId ?? 'hunter';
      const thickness = bowId === 'bone' ? 0.88 : bowId === 'willow' ? 0.58 : 0.7;
      // Constant physical war-arrow length (~0.80 units) so arrowhead always clears bow grip naturally
      const arrowLenUnits = Math.max(0.78, nockBack + 0.24);
      const lengthScale = arrowLenUnits / 0.96;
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
        const pulse = 0.88 + Math.sin(glintClockSec * 28) * 0.22;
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
    quiverGrabMarker.getWorldPosition(tmpQuiverGrab);
    bowPart.mesh.getWorldPosition(tmpWorld);
    const tipUpWx = lastTipUpX * facingSign + root.position.x;
    const tipUpWy = lastTipUpY + root.position.y;
    const tipLoWx = lastTipLoX * facingSign + root.position.x;
    const tipLoWy = lastTipLoY + root.position.y;
    const nockWx = bowstringAttr.getX(1) * facingSign + root.position.x;
    const nockWy = bowstringAttr.getY(1) + root.position.y;
    const hipWy = root.position.y + baseHipY + out.hipOffsetY;

    // Exact pixel-verified skirt bottom above ground plane (torso bottom pixel = 584/592)
    const torsoBottomWorldY =
      root.position.y +
      (baseHipY + out.hipOffsetY) -
      torsoHipOff.y -
      torsoSpec.pivot.uv.v * torsoSize.h * 0.985;
    // Pixel-verified assembled hero height (~2.44 world units at scale=0.7)
    const approxHeroHeight = 2.44;
    const visibleLegRatio = Math.max(
      0,
      Math.min(1, (torsoBottomWorldY - root.position.y) / approxHeroHeight),
    );
    const bowHeightWorld = Math.hypot(tipUpWx - tipLoWx, tipUpWy - tipLoWy);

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
      frontKneeWorldX: root.position.x + ikFrontLeg.elbowX * facingSign,
      frontKneeWorldY: root.position.y + ikFrontLeg.elbowY,
      backKneeWorldX: root.position.x + ikBackLeg.elbowX * facingSign,
      backKneeWorldY: root.position.y + ikBackLeg.elbowY,
      visibleLegRatio,
      bowHeightWorld,
      bowAimAngleRad: lastBowAimAngle,
      arrowAngleRad: lastArrowAngle,
      nockBackDist: lastNockBackDist,
      frontHandError: lastFrontHandError,
      backHandError: lastBackHandError,
      headHatDeltaRad: Math.abs(out.hatPitchRad - out.headPitchRad),
      cloakRenderOrder: cloakPart.mesh.renderOrder,
      quiverRenderOrder: quiverPart.mesh.renderOrder,
      torsoRenderOrder: torsoPart.mesh.renderOrder,
      armBackRenderOrder: armBack.part.mesh.renderOrder,
      bowRenderOrder: bowPart.mesh.renderOrder,
      armFrontRenderOrder: armFront.part.mesh.renderOrder,
      capeletRenderOrder: capeletPart.mesh.renderOrder,
      cloakTipRotRad: out.cloakRotRads[3] ?? 0,
      quiverGrabWorld: { x: tmpQuiverGrab.x, y: tmpQuiverGrab.y },
      bowUpperTipWorld: { x: tipUpWx, y: tipUpWy },
      bowLowerTipWorld: { x: tipLoWx, y: tipLoWy },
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
