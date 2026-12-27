import * as THREE from 'three';
import type { BowId } from '../core/schemas/gameDataSchemas';
import archerLayoutRaw from '../data/archer-rig-layout.json';
import {
  type PuppetBoneDef,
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
  | 'legUpper'
  | 'legShin'
  | 'legBoot'
  | 'legBootLeft'
  | 'bowArmUpper'
  | 'bowArmForearm'
  | 'torso'
  | 'bow'
  | 'drawArmUpper'
  | 'drawArmForearm'
  | 'capelet'
  | 'head'
  | 'hat';

export const ARCHER_PART_KEYS: readonly ArcherPartKey[] = Object.freeze([
  'cloak',
  'quiver',
  'legUpper',
  'legShin',
  'legBoot',
  'legBootLeft',
  'bowArmUpper',
  'bowArmForearm',
  'torso',
  'bow',
  'drawArmUpper',
  'drawArmForearm',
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

// 3-plane depth value separation tints (far shadowed -> mid -> crisp near hero arm/mask)
const TINT_PURE = 0xffffff;
const TINT_CLOAK_SHADOW = 0xd6d4d8;
const TINT_FAR_LEG = 0x86848c;
const TINT_FAR_ARM = 0xdad8de;

// Spine-grade layered renderOrder strictly inside [60..69] (below PROJECTILES_AND_VFX = 70):
// Back -> Front:
// cloak < quiver < legBack(upper/shin/boot) < legFront(upper/shin/boot)
// < bowArmUpper < torso(dark shadowed skirt) < bow < bowArmForearm(fist clasps bow)
// < bowstring < nockedArrow < drawArmUpper < drawArmForearm(bright foreground arm in front of skirt & string!)
// < capelet(covers both shoulder sockets!) < head < hat < sweetGlint
const ARCHER_RO = Object.freeze({
  cloak: RENDER_ORDER.ACTORS + 0.0,
  quiver: RENDER_ORDER.ACTORS + 0.4,
  legBackUpper: RENDER_ORDER.ACTORS + 0.8,
  legBackShin: RENDER_ORDER.ACTORS + 0.9,
  legBackBoot: RENDER_ORDER.ACTORS + 1.0,
  legFrontUpper: RENDER_ORDER.ACTORS + 1.4,
  legFrontShin: RENDER_ORDER.ACTORS + 1.5,
  legFrontBoot: RENDER_ORDER.ACTORS + 1.6,
  bowArmUpper: RENDER_ORDER.ACTORS + 2.0,
  torso: RENDER_ORDER.ACTORS + 2.5,
  bow: RENDER_ORDER.ACTORS + 3.0,
  bowArmForearm: RENDER_ORDER.ACTORS + 3.4,
  bowstring: RENDER_ORDER.ACTORS + 3.8,
  nockedArrow: RENDER_ORDER.ACTORS + 4.1,
  drawArmUpper: RENDER_ORDER.ACTORS + 4.8,
  capelet: RENDER_ORDER.ACTORS + 5.8,
  drawArmForearm: RENDER_ORDER.ACTORS + 6.4,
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
    legUpper: `${base}assets/sprites/${ARCHER_LAYOUT.parts.legUpper.file}`,
    legShin: `${base}assets/sprites/${ARCHER_LAYOUT.parts.legShin.file}`,
    legBoot: `${base}assets/sprites/${ARCHER_LAYOUT.parts.legBoot.file}`,
    legBootLeft: `${base}assets/sprites/${ARCHER_LAYOUT.parts.legBootLeft.file}`,
    bowArmUpper: `${base}assets/sprites/${ARCHER_LAYOUT.parts.bowArmUpper.file}`,
    bowArmForearm: `${base}assets/sprites/${ARCHER_LAYOUT.parts.bowArmForearm.file}`,
    torso: `${base}assets/sprites/${ARCHER_LAYOUT.parts.torso.file}`,
    bow: `${base}assets/sprites/${ARCHER_LAYOUT.parts.bow.file}`,
    drawArmUpper: `${base}assets/sprites/${ARCHER_LAYOUT.parts.drawArmUpper.file}`,
    drawArmForearm: `${base}assets/sprites/${ARCHER_LAYOUT.parts.drawArmForearm.file}`,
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

interface RigidSpritePart {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  readonly rootBone: THREE.Bone;
  readonly tipBone: THREE.Bone;
  readonly length: number;
  readonly restAngleRad: number;
  setTexture(tex: THREE.Texture | null): void;
  dispose(): void;
}

function createNockedArrowGeometry(): THREE.ShapeGeometry {
  const s = new THREE.Shape();
  s.moveTo(0.0, -0.014);
  s.lineTo(0.77, -0.012);
  s.lineTo(0.75, -0.048);
  s.lineTo(0.96, 0.0);
  s.lineTo(0.75, 0.048);
  s.lineTo(0.77, 0.012);
  s.lineTo(0.0, 0.014);
  s.lineTo(-0.085, 0.046);
  s.lineTo(-0.02, 0.0);
  s.lineTo(-0.085, -0.046);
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

  // Constant pixel-to-world scale (~2.44 world units tall at scale=0.7)
  const pxToWorld = (scale / 0.7) * (0.98 / 655);
  const partSize = (key: ArcherPartKey, scaleOverride?: number): { w: number; h: number } => {
    const spec = ARCHER_LAYOUT.parts[key];
    const mult = scaleOverride ?? spec.worldScale;
    return {
      w: spec.width * pxToWorld * mult,
      h: spec.height * pxToWorld * mult,
    };
  };

  // Helper: creates a razor-crisp rigid Spine segment mesh anchored at pivotUv (ZERO rubbery mesh warp!)
  const createRigidSegment = (
    name: string,
    key: ArcherPartKey,
    scaleMult: number,
    endJointName: string,
    renderOrder: number,
    tintHex: number,
    fallbackColor: number,
    initialTex: THREE.Texture | null,
  ): RigidSpritePart => {
    const spec = ARCHER_LAYOUT.parts[key];
    const sz = partSize(key, scaleMult);
    const endOff = partOffset(spec, endJointName, sz.w, sz.h);
    const geo = new THREE.PlaneGeometry(sz.w, sz.h, 1, 1);
    geo.translate(
      (0.5 - spec.pivot.uv.u) * sz.w,
      (0.5 - spec.pivot.uv.v) * sz.h,
      0,
    );
    const hasTex = initialTex !== null;
    if (initialTex) {
      initialTex.colorSpace = THREE.SRGBColorSpace;
    }
    const mat = new THREE.MeshBasicMaterial({
      map: initialTex,
      color: hasTex ? tintHex : fallbackColor,
      transparent: true,
      opacity: hasTex ? 1 : 0.9,
      alphaTest: hasTex ? 0.02 : 0,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.renderOrder = renderOrder;
    mesh.frustumCulled = false;

    // Attach lightweight debug bones so RigLab's skeleton gizmo visualizes rigid IK chains too!
    const rootBone = new THREE.Bone();
    rootBone.name = `${name}:Root`;
    const tipBone = new THREE.Bone();
    tipBone.name = `${name}:Tip`;
    tipBone.position.set(endOff.x, endOff.y, 0);
    rootBone.add(tipBone);
    mesh.add(rootBone);

    let segDisposed = false;
    const setTexture = (tex: THREE.Texture | null): void => {
      if (segDisposed) return;
      if (tex) {
        tex.colorSpace = THREE.SRGBColorSpace;
        mat.map = tex;
        mat.color.setHex(tintHex);
        mat.alphaTest = 0.02;
        mat.opacity = 1;
      } else {
        mat.map = null;
        mat.color.setHex(fallbackColor);
        mat.alphaTest = 0;
        mat.opacity = 0.9;
      }
      mat.needsUpdate = true;
    };

    const dispose = (): void => {
      if (segDisposed) return;
      segDisposed = true;
      geo.dispose();
      mat.dispose();
    };

    return {
      mesh,
      rootBone,
      tipBone,
      length: Math.max(0.06, Math.hypot(endOff.x, endOff.y)),
      restAngleRad: Math.atan2(endOff.y, endOff.x),
      setTexture,
      dispose,
    };
  };

  const root = new THREE.Group();
  root.name = 'ArcherRig';

  // Soft ink contact shadow anchoring the sharp boots to the cliff ledge
  const shadowGeo = new THREE.CircleGeometry(0.62 * scale, 20);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: INK_BLACK_HEX,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.name = 'ArcherContactShadow';
  contactShadow.scale.set(1.22, 0.2, 1);
  contactShadow.position.set(0.01, 0.014, -0.05);
  contactShadow.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS + 4;
  root.add(contactShadow);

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

  // Master-reference exact 2048x2048 proportional anchors (1 master px = 0.001313 world units, sole at y = 0.0)
  const legScale = 0.72;
  const baseHipX = 0.0;
  const baseHipY = 0.825;
  const plantedFrontAnkleX = 0.275;
  const plantedBackAnkleX = -0.285;
  const plantedAnkleY = 0.205;

  // --- 1. Flexible Cloth Parts (SkinnedMesh) ---
  const cloakSize = partSize('cloak', 1.38);
  const cloakSpec = ARCHER_LAYOUT.parts.cloak;
  const cMidU = partOffset(cloakSpec, 'midUpper', cloakSize.w, cloakSize.h);
  const cMidL = partOffset(cloakSpec, 'midLower', cloakSize.w, cloakSize.h);
  const cHem = partOffset(cloakSpec, 'hemTip', cloakSize.w, cloakSize.h);
  const cloakPart = createPuppetSkinnedMesh({
    name: 'Archer:Cloak',
    width: cloakSize.w,
    height: cloakSize.h,
    segmentsX: 12,
    segmentsY: 12,
    pivotUv: cloakSpec.pivot.uv,
    bones: [
      { name: 'cloakCollar', parentIndex: -1, x: 0, y: 0 },
      { name: 'cloakMidUpper', parentIndex: 0, x: cMidU.x, y: cMidU.y },
      { name: 'cloakMidLower', parentIndex: 1, x: cMidL.x, y: cMidL.y },
      { name: 'cloakHemTip', parentIndex: 2, x: cHem.x, y: cHem.y },
    ],
    texture: resolvedTextures.cloak ?? null,
    tintColor: TINT_CLOAK_SHADOW,
    renderOrder: ARCHER_RO.cloak,
    fallbackColor: 0x1a1a1f,
  });

  // Lower shadowed long diagonal tattered skirt (`torso`) + Upper ragged shoulder mantle (`capelet`)
  // Both extracted directly from 2048x2048 master ref with identical scale and 0px shared clasp anchor!
  const capeletScale = 1.22;
  const torsoScale = 1.22;
  const torsoSize = partSize('torso', torsoScale);
  const torsoSpec = ARCHER_LAYOUT.parts.torso;
  const torsoHipOff = partOffset(torsoSpec, 'hip', torsoSize.w, torsoSize.h);
  const torsoShFrontOff = partOffset(torsoSpec, 'shoulderFront', torsoSize.w, torsoSize.h);
  const torsoShBackOff = partOffset(torsoSpec, 'shoulderBack', torsoSize.w, torsoSize.h);
  const torsoPart = createPuppetSkinnedMesh({
    name: 'Archer:Torso',
    width: torsoSize.w,
    height: torsoSize.h,
    segmentsX: 10,
    segmentsY: 12,
    pivotUv: torsoSpec.pivot.uv,
    bones: [
      { name: 'torsoCollar', parentIndex: -1, x: 0, y: 0 },
      { name: 'torsoChest', parentIndex: 0, x: torsoHipOff.x * 0.45, y: torsoHipOff.y * 0.45 },
      { name: 'torsoHem', parentIndex: 1, x: torsoHipOff.x * 1.35, y: torsoHipOff.y * 1.35 },
    ],
    texture: resolvedTextures.torso ?? null,
    renderOrder: ARCHER_RO.torso,
    fallbackColor: 0x1a1a1f,
  });

  const capeletSize = partSize('capelet', capeletScale);
  const capeletSpec = ARCHER_LAYOUT.parts.capelet;
  const capeletNeckOff = partOffset(capeletSpec, 'neckSocket', capeletSize.w, capeletSize.h);
  const capeletPart = createPuppetSkinnedMesh({
    name: 'Archer:Capelet',
    width: capeletSize.w,
    height: capeletSize.h,
    segmentsX: 10,
    segmentsY: 8,
    pivotUv: capeletSpec.pivot.uv,
    bones: [
      { name: 'capeletCollar', parentIndex: -1, x: 0, y: 0 },
      { name: 'capeletHem', parentIndex: 0, x: 0, y: -capeletSize.h * 0.34 },
    ],
    texture: resolvedTextures.capelet ?? null,
    renderOrder: ARCHER_RO.capelet,
    fallbackColor: 0x28282f,
  });

  // Compact hip quiver with crimson binding cord & 4 clearly visible feathered arrows
  const quiverSize = partSize('quiver', 0.62);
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

  // Head & iconic wide-brimmed Hunter Hat (matched 1:1 to master head-to-body ratio, seated inside collar)
  const headSize = partSize('head', 0.9);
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

  const hatSize = partSize('hat', 1.02);
  const hatSpec = ARCHER_LAYOUT.parts.hat;
  const hatTipOff = partOffset(hatSpec, 'tipAnchor', hatSize.w, hatSize.h);
  const hatPart = createPuppetSkinnedMesh({
    name: 'Archer:Hat',
    width: hatSize.w,
    height: hatSize.h,
    segmentsX: 8,
    segmentsY: 6,
    pivotUv: hatSpec.pivot.uv,
    bones: [
      { name: 'hatCrown', parentIndex: -1, x: 0, y: 0 },
      { name: 'hatTip', parentIndex: 0, x: hatTipOff.x * 0.65, y: hatTipOff.y * 0.65 },
    ],
    texture: resolvedTextures.hat ?? null,
    renderOrder: ARCHER_RO.hat,
    fallbackColor: 0x18181c,
  });

  // --- 2. Razor-Crisp Rigid 2-Segment Arms & 3-Segment Master Needle Legs + Left/Right Master Boots ---
  const bowArmScale = 0.78;
  const drawArmScale = 0.76;

  const legBackUpper = createRigidSegment('Archer:LegBackUpper', 'legUpper', legScale, 'knee', ARCHER_RO.legBackUpper, TINT_FAR_LEG, 0x141418, resolvedTextures.legUpper ?? null);
  const legBackShin = createRigidSegment('Archer:LegBackShin', 'legShin', legScale, 'ankle', ARCHER_RO.legBackShin, TINT_FAR_LEG, 0x141418, resolvedTextures.legShin ?? null);
  const legBackBoot = createRigidSegment('Archer:LegBackBoot', 'legBootLeft', legScale, 'toe', ARCHER_RO.legBackBoot, TINT_PURE, 0x141418, resolvedTextures.legBootLeft ?? null);

  const legFrontUpper = createRigidSegment('Archer:LegFrontUpper', 'legUpper', legScale, 'knee', ARCHER_RO.legFrontUpper, TINT_PURE, 0x18181d, resolvedTextures.legUpper ?? null);
  const legFrontShin = createRigidSegment('Archer:LegFrontShin', 'legShin', legScale, 'ankle', ARCHER_RO.legFrontShin, TINT_PURE, 0x18181d, resolvedTextures.legShin ?? null);
  const legFrontBoot = createRigidSegment('Archer:LegFrontBoot', 'legBoot', legScale, 'toe', ARCHER_RO.legFrontBoot, TINT_PURE, 0x18181d, resolvedTextures.legBoot ?? null);

  const bowArmUpper = createRigidSegment('Archer:BowArmUpper', 'bowArmUpper', bowArmScale, 'elbow', ARCHER_RO.bowArmUpper, TINT_FAR_ARM, 0x222228, resolvedTextures.bowArmUpper ?? null);
  const bowArmForearm = createRigidSegment('Archer:BowArmForearm', 'bowArmForearm', bowArmScale, 'handGrip', ARCHER_RO.bowArmForearm, TINT_FAR_ARM, 0x26262c, resolvedTextures.bowArmForearm ?? null);

  const drawArmUpper = createRigidSegment('Archer:DrawArmUpper', 'drawArmUpper', drawArmScale, 'elbow', ARCHER_RO.drawArmUpper, 0xd8d4ce, 0x363438, resolvedTextures.drawArmUpper ?? null);
  const drawArmForearm = createRigidSegment('Archer:DrawArmForearm', 'drawArmForearm', drawArmScale, 'handNock', ARCHER_RO.drawArmForearm, 0xe8e4de, 0x3c3a3e, resolvedTextures.drawArmForearm ?? null);

  // --- 3. Sleek Whip-Thin 3-Bone Gothic Recurve Bow (applyBoneTransform exact tip lock!) ---
  const bowSize = partSize('bow', 1.72);
  const bowSpec = ARCHER_LAYOUT.parts.bow;
  const bowUpOff = partOffset(bowSpec, 'upperTip', bowSize.w, bowSize.h);
  const bowLoOff = partOffset(bowSpec, 'lowerTip', bowSize.w, bowSize.h);
  const bowBones: PuppetBoneDef[] = [
    { name: 'bowGrip', parentIndex: -1, x: 0, y: 0, tipX: 0, tipY: 0, weightFalloff: 0.16 },
    { name: 'bowUpperLimb', parentIndex: 0, x: bowUpOff.x * 0.24, y: bowUpOff.y * 0.24, tipX: bowUpOff.x, tipY: bowUpOff.y, weightFalloff: 0.22 },
    { name: 'bowLowerLimb', parentIndex: 0, x: bowLoOff.x * 0.24, y: bowLoOff.y * 0.24, tipX: bowLoOff.x, tipY: bowLoOff.y, weightFalloff: 0.22 },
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
  const restBraceDist = Math.max(0.14, -0.5 * (bowUpOff.x + bowLoOff.x));

  // Assemble hierarchical torso group (rigid limbs mount in bodyRoot so boots stay locked to y=0)
  const torsoPivot = new THREE.Group();
  torsoPivot.name = 'ArcherTorsoPivot';
  bodyRoot.add(
    legBackUpper.mesh,
    legBackShin.mesh,
    legBackBoot.mesh,
    legFrontUpper.mesh,
    legFrontShin.mesh,
    legFrontBoot.mesh,
    bowArmUpper.mesh,
    bowArmForearm.mesh,
    torsoPivot,
    bowPart.mesh,
    drawArmUpper.mesh,
    drawArmForearm.mesh,
  );
  torsoPivot.add(
    cloakPart.mesh,
    quiverPart.mesh,
    torsoPart.mesh,
    capeletPart.mesh,
    headPart.mesh,
  );
  headPart.mesh.add(hatPart.mesh);

  // Exact static mount offsets inside torsoPivot (origin = shared chest-clasp anchor directly from master ref!)
  cloakPart.mesh.position.set(-0.2, 0.1, -0.05);
  quiverPart.mesh.position.set(-0.56, -0.4, -0.025);
  quiverPart.mesh.rotation.z = 0.92;
  torsoPart.mesh.position.set(0, 0, 0);
  capeletPart.mesh.position.set(0, 0, 0.075);
  // Seat master cracked mask directly inside the high capelet collar rim (zero neck gap!)
  headPart.mesh.position.set(capeletNeckOff.x + 0.015, capeletNeckOff.y - 0.018, 0.085);
  hatPart.mesh.position.set(headHatOff.x - 0.012, headHatOff.y + 0.028, 0.01);

  // Procedural dynamic 3-point bowstring (high-contrast dual-layer quad + reference Line, zero-GC)
  const bowstringPositions = new Float32Array(9);
  const bowstringGeo = new THREE.BufferGeometry();
  const bowstringAttr = new THREE.BufferAttribute(bowstringPositions, 3);
  bowstringGeo.setAttribute('position', bowstringAttr);
  const bowstringMat = new THREE.LineBasicMaterial({
    color: 0xf2efe9,
    transparent: true,
    opacity: 0.92,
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
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const stringCoreMat = new THREE.MeshBasicMaterial({
    color: 0xf2efe9,
    transparent: true,
    opacity: 0.92,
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

  // Diegetic nocked arrow strictly aligned along nock -> bow grip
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

  // Muzzle anchor & Aim pivot for ArenaController gameplay ballistics
  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.name = 'ArcherMuzzleAnchor';
  muzzleAnchor.position.set(0.16, 0, 0.04);
  bowPart.mesh.add(muzzleAnchor);

  const aimPivot = new THREE.Object3D();
  aimPivot.name = 'ArcherAimPivot';
  aimPivot.position.set(torsoShFrontOff.x, torsoShFrontOff.y, 0);
  torsoPivot.add(aimPivot);

  // Texture dispatch helper for all 14 logical ArcherPartKeys (fanning shared leg textures to both legs)
  const applyTextureForKey = (key: ArcherPartKey, tex: THREE.Texture | null): void => {
    switch (key) {
      case 'cloak': cloakPart.setTexture(tex); break;
      case 'quiver': quiverPart.setTexture(tex); break;
      case 'torso': torsoPart.setTexture(tex); break;
      case 'capelet': capeletPart.setTexture(tex); break;
      case 'head': headPart.setTexture(tex); break;
      case 'hat': hatPart.setTexture(tex); break;
      case 'bow': bowPart.setTexture(tex); break;
      case 'bowArmUpper': bowArmUpper.setTexture(tex); break;
      case 'bowArmForearm': bowArmForearm.setTexture(tex); break;
      case 'drawArmUpper': drawArmUpper.setTexture(tex); break;
      case 'drawArmForearm': drawArmForearm.setTexture(tex); break;
      case 'legUpper':
        legFrontUpper.setTexture(tex);
        legBackUpper.setTexture(tex);
        break;
      case 'legShin':
        legFrontShin.setTexture(tex);
        legBackShin.setTexture(tex);
        break;
      case 'legBoot':
        legFrontBoot.setTexture(tex);
        break;
      case 'legBootLeft':
        legBackBoot.setTexture(tex);
        break;
    }
  };

  // Pure choreography machine & reusable scratch allocations (ZERO-GC frame loop!)
  const animMachine: ArcherAnimationMachine = createArcherAnimationMachine();
  const ikFrontLeg = createIKResult();
  const ikBackLeg = createIKResult();
  const ikBowArm = createIKResult();
  const ikDrawArm = createIKResult();
  const tmpShFront = new THREE.Vector3();
  const tmpShBack = new THREE.Vector3();
  const tmpTipUp = new THREE.Vector3();
  const tmpTipLo = new THREE.Vector3();
  const tmpQuiverGrab = new THREE.Vector3();
  const tmpWorld = new THREE.Vector3();

  let lastBowAimAngle = -0.36;
  let lastArrowAngle = -0.36;
  let lastNockBackDist = 0.2;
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

    const isActivelyAiming =
      pose.state === 'draw' ||
      pose.state === 'focus' ||
      pose.state === 'disruptor' ||
      pose.state === 'release';
    const raise = isActivelyAiming
      ? Math.max(pose.aimRaiseBlend, pose.aimRaiseBlend > 0.92 ? 1 : pose.aimRaiseBlend)
      : pose.aimRaiseBlend;
    const kneel = pose.kneelBlend;

    // 1. Hip & Torso Pivot (scale kneel hip drop to exact 0.805 hip height -> 0.48 single-knee kneel!)
    const hipX = baseHipX + pose.hipOffsetX;
    const hipY = baseHipY + pose.hipOffsetY * (pose.state === 'defeat' ? 0.65 : 0.78);
    const collarY = hipY - torsoHipOff.y;
    const collarX = hipX - torsoHipOff.x;
    torsoPivot.position.set(collarX, collarY, 0);
    torsoPivot.rotation.z = pose.torsoPitchRad;

    torsoPart.bones[1]!.scale.set(1, pose.chestScaleY, 1);
    torsoPart.bones[2]!.rotation.z = pose.ponchoSwayRad;
    capeletPart.bones[1]!.rotation.z = pose.ponchoSwayRad * 0.55;

    headPart.mesh.rotation.z = pose.headPitchRad - pose.torsoPitchRad * 0.45;
    hatPart.mesh.rotation.z = 0.04 + pose.hatPitchRad - pose.headPitchRad;
    hatPart.bones[1]!.rotation.z = pose.hatTipFlexRad;

    for (let i = 0; i < 4; i++) {
      cloakPart.bones[i]!.rotation.z = pose.cloakRotRads[i]!;
    }

    quiverPart.mesh.position.y = -0.4 + pose.quiverOffsetY;
    quiverPart.mesh.rotation.z = 0.92 + pose.quiverRotRad + pose.hairSwayRad * 0.12;

    // 2. Razor-Crisp Rigid 3-Segment Master Skeletal Legs & Exact Master Left/Right Boots!
    const frontHipX = hipX + 0.13;
    const backHipX = hipX - 0.13;

    const frontAnkleX = lerp(plantedFrontAnkleX, 0.28, kneel);
    const frontAnkleY = plantedAnkleY;
    solveTwoBoneIK(
      frontHipX,
      hipY,
      frontAnkleX,
      frontAnkleY,
      legFrontUpper.length,
      legFrontShin.length,
      1,
      ikFrontLeg,
    );
    legFrontUpper.mesh.position.set(frontHipX, hipY, 0.015);
    legFrontUpper.mesh.rotation.z = normalizeAngleRad(ikFrontLeg.upperAngleRad - legFrontUpper.restAngleRad);
    legFrontShin.mesh.position.set(ikFrontLeg.elbowX, ikFrontLeg.elbowY, 0.016);
    legFrontShin.mesh.rotation.z = normalizeAngleRad(ikFrontLeg.lowerAngleRad - legFrontShin.restAngleRad);
    legFrontBoot.mesh.position.set(ikFrontLeg.endX, ikFrontLeg.endY, 0.017);
    legFrontBoot.mesh.rotation.z = 0;

    // Back leg: master A-stance -> single-knee kneel (knee drops cleanly onto cliff stone!)
    const backAnkleX = lerp(plantedBackAnkleX, -0.39, kneel);
    const backAnkleY = lerp(plantedAnkleY, 0.23, kneel);
    solveTwoBoneIK(
      backHipX,
      hipY,
      backAnkleX,
      backAnkleY,
      legBackUpper.length,
      legBackShin.length,
      1,
      ikBackLeg,
    );
    legBackUpper.mesh.position.set(backHipX, hipY, -0.015);
    legBackUpper.mesh.rotation.z = normalizeAngleRad(ikBackLeg.upperAngleRad - legBackUpper.restAngleRad);
    legBackShin.mesh.position.set(ikBackLeg.elbowX, ikBackLeg.elbowY, -0.014);
    legBackShin.mesh.rotation.z = normalizeAngleRad(ikBackLeg.lowerAngleRad - legBackShin.restAngleRad);
    legBackBoot.mesh.position.set(ikBackLeg.endX, ikBackLeg.endY, -0.013);
    legBackBoot.mesh.rotation.z = lerp(0, -0.18, kneel);

    // Update torso world matrix to get exact under-capelet master shoulder sockets
    torsoPivot.updateMatrixWorld(true);
    bodyRoot.worldToLocal(
      tmpShFront.set(torsoShFrontOff.x, torsoShFrontOff.y, 0).applyMatrix4(torsoPivot.matrixWorld),
    );
    bodyRoot.worldToLocal(
      tmpShBack.set(torsoShBackOff.x, torsoShBackOff.y, 0).applyMatrix4(torsoPivot.matrixWorld),
    );

    // 3. Far Bow Arm: EXACT MASTER IDLE POSITION (-56 deg straight down-right to low thigh grip!)
    // Separates bow fist completely from mid-chest drawing hand and opens clean V-angle with arrow!
    const idleArmAngle = -0.98 + pose.breathRatio * 0.03;
    const defeatArmAngle = -1.18;
    const activeArmAngle = Math.max(-0.92, Math.min(1.38, activeAimAngle));
    const bowArmAngle = lerp(
      lerp(idleArmAngle, activeArmAngle, raise),
      defeatArmAngle,
      kneel,
    );
    const bowReach = lerp(
      lerp(0.57, 0.59 - safeDraw * 0.02, raise),
      0.44,
      kneel,
    );
    const frontShX = tmpShFront.x + 0.015;
    const frontShY = tmpShFront.y + 0.02;
    const gripTargetX = frontShX + Math.cos(bowArmAngle) * bowReach + pose.frontArmRecoilX;
    const gripTargetY = frontShY + Math.sin(bowArmAngle) * bowReach + pose.frontArmRecoilY;

    solveTwoBoneIK(
      frontShX,
      frontShY,
      gripTargetX,
      gripTargetY,
      bowArmUpper.length,
      bowArmForearm.length,
      -1,
      ikBowArm,
    );
    bowArmUpper.mesh.position.set(frontShX, frontShY, 0.02);
    bowArmUpper.mesh.rotation.z = normalizeAngleRad(ikBowArm.upperAngleRad - bowArmUpper.restAngleRad);
    bowArmForearm.mesh.position.set(ikBowArm.elbowX, ikBowArm.elbowY, 0.056);
    bowArmForearm.mesh.rotation.z = normalizeAngleRad(ikBowArm.lowerAngleRad - bowArmForearm.restAngleRad);

    // 4. Sleek 3-Bone Gothic Recurve Bow: exact master -21.7 deg (-0.379 rad) in Idle!
    const idleBowAngle = -0.379 + pose.breathRatio * 0.018;
    const defeatBowAngle = -0.82;
    const bowAimAngle =
      pose.state === 'draw' || pose.state === 'focus' || pose.state === 'disruptor'
        ? activeAimAngle
        : lerp(lerp(idleBowAngle, activeAimAngle, raise), defeatBowAngle, kneel);
    const cosA = Math.cos(bowAimAngle);
    const sinA = Math.sin(bowAimAngle);

    const gripX = ikBowArm.endX;
    const gripY = ikBowArm.endY;
    lastFrontHandError = Math.hypot(ikBowArm.endX - gripX, ikBowArm.endY - gripY);

    bowPart.mesh.position.set(gripX, gripY, 0.052);
    bowPart.mesh.rotation.z = bowAimAngle;
    const flexAngle = Math.min(0.46, pose.bowFlex * 0.28);
    bowPart.bones[1]!.rotation.z = flexAngle;
    bowPart.bones[2]!.rotation.z = -flexAngle;
    bowPart.mesh.updateMatrixWorld(true);
    bowPart.skeleton.update();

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

    // Strict Mathematical Invariant: nock pulls strictly along -aimDir from bow grip!
    const drawPull =
      pose.state === 'draw' || pose.state === 'focus'
        ? safeDraw * 0.36
        : pose.state === 'disruptor'
          ? 0.22 * pose.disruptorPulse
          : 0;
    const nockBack = Math.max(0.08, restBraceDist + drawPull - pose.stringPluck * 0.16);
    const nockX = gripX - cosA * nockBack;
    const nockY = gripY - sinA * nockBack;
    lastBowAimAngle = bowAimAngle;
    lastNockBackDist = nockBack;

    // 5. Near Drawing Arm (bright foreground arm crossing horizontally across mid-waist in Idle, 170px ABOVE bow fist!)
    tmpQuiverGrab.set(0, 0, 0);
    quiverGrabMarker.getWorldPosition(tmpQuiverGrab);
    bodyRoot.worldToLocal(tmpQuiverGrab);

    // In Idle (master ref), near drawing hand holds the arrow fletching ~0.46 units back-up from the low bow fist!
    const idleArrowTailX = gripX - cosA * 0.45;
    const idleArrowTailY = gripY - sinA * 0.45;
    let drawHandTargetX = nockX;
    let drawHandTargetY = nockY;
    if (pose.state === 'defeat') {
      drawHandTargetX = hipX + 0.14;
      drawHandTargetY = hipY + 0.04;
    } else if (pose.drawHandBlendMode === 'follow_through') {
      const arc = pose.drawHandArcPhase;
      drawHandTargetX = nockX - cosA * (0.24 * arc) - 0.1 * Math.sin(arc * Math.PI);
      drawHandTargetY = nockY - sinA * (0.24 * arc) + 0.08 * Math.sin(arc * Math.PI);
    } else if (pose.drawHandBlendMode === 'reload_grab') {
      const t = pose.drawHandArcPhase;
      drawHandTargetX = lerp(idleArrowTailX, tmpQuiverGrab.x, t) - 0.05 * Math.sin(t * Math.PI);
      drawHandTargetY = lerp(idleArrowTailY, tmpQuiverGrab.y, t) + 0.08 * Math.sin(t * Math.PI);
    } else if (pose.drawHandBlendMode === 'reload_nock') {
      const t = pose.drawHandArcPhase;
      drawHandTargetX = lerp(tmpQuiverGrab.x, nockX, t);
      drawHandTargetY = lerp(tmpQuiverGrab.y, nockY, t) + 0.12 * Math.sin(t * Math.PI);
    } else if (pose.drawHandBlendMode === 'rest') {
      drawHandTargetX = lerp(idleArrowTailX, nockX, raise);
      drawHandTargetY = lerp(idleArrowTailY, nockY, raise);
    }

    const backShX = tmpShBack.x;
    const backShY = tmpShBack.y;
    solveTwoBoneIK(
      backShX,
      backShY,
      drawHandTargetX,
      drawHandTargetY,
      drawArmUpper.length,
      drawArmForearm.length,
      -1,
      ikDrawArm,
    );
    lastBackHandError = Math.hypot(
      ikDrawArm.endX - drawHandTargetX,
      ikDrawArm.endY - drawHandTargetY,
    );
    drawArmUpper.mesh.position.set(backShX, backShY, 0.064);
    drawArmUpper.mesh.rotation.z = normalizeAngleRad(ikDrawArm.upperAngleRad - drawArmUpper.restAngleRad);
    drawArmForearm.mesh.position.set(ikDrawArm.elbowX, ikDrawArm.elbowY, 0.066);
    drawArmForearm.mesh.rotation.z = normalizeAngleRad(ikDrawArm.lowerAngleRad - drawArmForearm.restAngleRad);

    // 6. Hair-thin ink-black bowstring in Idle (matching master illustration!), glowing Gold at full draw / Cyan on Disruptor!
    bowstringAttr.setXYZ(0, tmpTipUp.x, tmpTipUp.y, 0.058);
    bowstringAttr.setXYZ(1, nockX, nockY, 0.058);
    bowstringAttr.setXYZ(2, tmpTipLo.x, tmpTipLo.y, 0.058);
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
    const isLitString = pose.disruptorPulse > 0.05 || aimState.sweetSpotActive || safeDraw >= 0.85;
    const outThick = isLitString ? 0.012 : 0.0065;
    const coreThick = isLitString ? 0.0055 : 0.0025;
    placeSeg(stringUpOutline, tmpTipUp.x, tmpTipUp.y, nockX, nockY, outThick, 0.057);
    placeSeg(stringLoOutline, nockX, nockY, tmpTipLo.x, tmpTipLo.y, outThick, 0.057);
    placeSeg(stringUpCore, tmpTipUp.x, tmpTipUp.y, nockX, nockY, coreThick, 0.058);
    placeSeg(stringLoCore, nockX, nockY, tmpTipLo.x, tmpTipLo.y, coreThick, 0.058);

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
      // Hair-thin pure dark ink bowstring matching master-ref!
      bowstringMat.color.setHex(INK_BLACK_HEX);
      stringCoreMat.color.setHex(0x2a2826);
      bowstringMat.opacity = 0.82;
      stringCoreMat.opacity = 0.65;
    }

    // 7. Nocked Arrow strictly aligned along arrowTail -> grip (0.00 deg error!)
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
    const arrowTailX = pose.state === 'idle' ? lerp(idleArrowTailX, nockX, raise) : nockX;
    const arrowTailY = pose.state === 'idle' ? lerp(idleArrowTailY, nockY, raise) : nockY;
    const arrowAngle = Math.atan2(gripY - arrowTailY, gripX - arrowTailX);
    lastArrowAngle = arrowAngle;

    if (showArrow) {
      const restLift = 0.016;
      nockedArrowMesh.position.set(
        arrowTailX - sinA * restLift,
        arrowTailY + cosA * restLift,
        0.06,
      );
      nockedArrowMesh.rotation.z = arrowAngle;

      const bowId = aimState.activeBowId ?? 'hunter';
      const thickness = bowId === 'bone' ? 0.86 : bowId === 'willow' ? 0.56 : 0.68;
      const tailToGrip = Math.hypot(gripX - arrowTailX, gripY - arrowTailY);
      const arrowLenUnits = Math.max(0.86, tailToGrip + 0.34);
      nockedArrowMesh.scale.set(
        arrowLenUnits / 0.96,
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
        applyTextureForKey(key, tex);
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
    const hipWy =
      root.position.y + baseHipY + out.hipOffsetY * (out.state === 'defeat' ? 0.65 : 0.78);

    // Master long diagonal tattered skirt reaches knee level (~0.45 above ground)
    const torsoBottomWorldY =
      root.position.y +
      (baseHipY + out.hipOffsetY * 0.78) -
      torsoHipOff.y -
      torsoSpec.pivot.uv.v * torsoSize.h * 0.82;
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
      armBackRenderOrder: drawArmForearm.mesh.renderOrder,
      bowRenderOrder: bowPart.mesh.renderOrder,
      armFrontRenderOrder: bowArmForearm.mesh.renderOrder,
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
    cloakPart.dispose();
    quiverPart.dispose();
    torsoPart.dispose();
    capeletPart.dispose();
    headPart.dispose();
    hatPart.dispose();
    bowPart.dispose();
    legBackUpper.dispose();
    legBackShin.dispose();
    legBackBoot.dispose();
    legFrontUpper.dispose();
    legFrontShin.dispose();
    legFrontBoot.dispose();
    bowArmUpper.dispose();
    bowArmForearm.dispose();
    drawArmUpper.dispose();
    drawArmForearm.dispose();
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
