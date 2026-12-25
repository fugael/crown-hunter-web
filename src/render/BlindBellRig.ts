import * as THREE from 'three';
import {
  BLIND_BELL_PENDULUM_LENGTH,
  BLIND_BELL_PIVOT_OFFSET_Y,
  type BlindBellSnapshot,
} from '../core/ai/bosses/BlindBellBoss';
import rigLayoutRaw from '../data/blind-bell-rig-layout.json';
import {
  type PuppetSkinnedPart,
  type SpringScalarState,
  buildLinearBoneChain,
  clampAnimationDt,
  createPuppetSkinnedMesh,
  solveWingChainAngles,
  stepCriticallyDampedSpring,
  stepUnderdampedSpring,
  uvToMeshOffset,
} from './Puppet2DSkeleton';
import { RENDER_ORDER } from './dioramaConstants';

interface RigLayoutPart {
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly sourceCrop: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly pivotInPartUv: { readonly u: number; readonly v: number };
  readonly pivotInSourceNorm: { readonly x: number; readonly y: number };
  readonly tipInPartUv?: { readonly u: number; readonly v: number };
}

interface BlindBellRigLayout {
  readonly version: number;
  readonly sourceFile: string;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly uvOrigin: string;
  readonly parts: {
    readonly torso: RigLayoutPart;
    readonly wingFront: RigLayoutPart;
    readonly wingBack: RigLayoutPart;
  };
}

const RIG_LAYOUT = rigLayoutRaw as BlindBellRigLayout;

const TORSO_REL_PATH = 'assets/sprites/boss-blind-bell-torso.png';
const WING_FRONT_REL_PATH = 'assets/sprites/boss-blind-bell-wing-front.png';
const WING_BACK_REL_PATH = 'assets/sprites/boss-blind-bell-wing-back.png';
const BELL_REL_PATH = 'assets/sprites/boss-blind-bell-bell.png';

function normalizeBaseUrl(rawBase: string | undefined): string {
  const base = rawBase && rawBase.length > 0 ? rawBase : '/';
  return base.endsWith('/') ? base : `${base}/`;
}

export interface BlindBellSpritePaths {
  readonly torsoPath: string;
  readonly wingFrontPath: string;
  readonly wingBackPath: string;
  readonly bellPath: string;
}

export function resolveBlindBellSpritePaths(
  baseUrl?: string,
): BlindBellSpritePaths {
  const base = normalizeBaseUrl(baseUrl ?? import.meta.env.BASE_URL);
  return {
    torsoPath: `${base}${TORSO_REL_PATH}`,
    wingFrontPath: `${base}${WING_FRONT_REL_PATH}`,
    wingBackPath: `${base}${WING_BACK_REL_PATH}`,
    bellPath: `${base}${BELL_REL_PATH}`,
  };
}

export type BlindBellRigPoseMode =
  | 'normal'
  | 'phase_transition'
  | 'stun_break'
  | 'double_dive'
  | 'parry_staggered';

export type BlindBellAnimClipId =
  | 'patrol'
  | 'dive_telegraph'
  | 'diving'
  | 'phase_transition'
  | 'deafened'
  | 'parry_staggered';

export interface BlindBellAnimClipProfile {
  readonly id: BlindBellAnimClipId;
  readonly freqHz: number;
  readonly wingFrontBaseRad: number;
  readonly wingBackBaseRad: number;
  readonly wingFrontAmpRad: number;
  readonly wingBackAmpRad: number;
  readonly whipAmpRad: number;
  readonly wingFrontFoldRad: number;
  readonly wingBackFoldRad: number;
  readonly wingBackPhaseLagRad: number;
  readonly bobAmp: number;
  readonly bodyPitchRad: number;
  readonly skullPitchRad: number;
  readonly skullScanAmpRad: number;
  readonly tailPitchRad: number;
  readonly tailSwayAmpRad: number;
  readonly transitionSmoothTimeSec: number;
}

/**
 * 6 avian animation state profiles (native -X facing).
 * Wing Z sign lock:
 * - Downstroke: wingFront moves -Z (CW), wingBack moves +Z (CCW) -> both sweep downward.
 * - Falcon dive fold (diving): BOTH wingFront and wingBack rotate -Z (CW) back toward tail (+X).
 * - Parry stagger: BOTH droop below shoulder (wingFront -, wingBack +).
 */
export const BLIND_BELL_ANIM_CLIPS: Readonly<
  Record<BlindBellAnimClipId, BlindBellAnimClipProfile>
> = Object.freeze({
  patrol: Object.freeze({
    id: 'patrol',
    freqHz: 1.05,
    wingFrontBaseRad: 0.04,
    wingBackBaseRad: -0.04,
    wingFrontAmpRad: 0.56,
    wingBackAmpRad: 0.46,
    whipAmpRad: 0.34,
    wingFrontFoldRad: 0,
    wingBackFoldRad: 0,
    wingBackPhaseLagRad: 0.38,
    bobAmp: 0.14,
    bodyPitchRad: 0,
    skullPitchRad: 0,
    skullScanAmpRad: 0.08,
    tailPitchRad: 0.04,
    tailSwayAmpRad: 0.16,
    transitionSmoothTimeSec: 0.18,
  }),
  dive_telegraph: Object.freeze({
    id: 'dive_telegraph',
    freqHz: 2.2,
    wingFrontBaseRad: 0.36,
    wingBackBaseRad: -0.44,
    wingFrontAmpRad: 0.14,
    wingBackAmpRad: 0.12,
    whipAmpRad: 0.16,
    wingFrontFoldRad: 0,
    wingBackFoldRad: 0,
    wingBackPhaseLagRad: 0.25,
    bobAmp: 0.04,
    bodyPitchRad: -0.06,
    skullPitchRad: 0.22,
    skullScanAmpRad: 0.04,
    tailPitchRad: -0.1,
    tailSwayAmpRad: 0.08,
    transitionSmoothTimeSec: 0.12,
  }),
  diving: Object.freeze({
    id: 'diving',
    freqHz: 3.4,
    wingFrontBaseRad: -0.1,
    wingBackBaseRad: -0.14,
    wingFrontAmpRad: 0.09,
    wingBackAmpRad: 0.08,
    whipAmpRad: 0.09,
    wingFrontFoldRad: -0.82,
    wingBackFoldRad: -1.48,
    wingBackPhaseLagRad: 0.2,
    bobAmp: 0.02,
    bodyPitchRad: 0.26,
    skullPitchRad: 0.12,
    skullScanAmpRad: 0.02,
    tailPitchRad: -0.18,
    tailSwayAmpRad: 0.04,
    transitionSmoothTimeSec: 0.1,
  }),
  phase_transition: Object.freeze({
    id: 'phase_transition',
    freqHz: 1.9,
    wingFrontBaseRad: 0.28,
    wingBackBaseRad: -0.32,
    wingFrontAmpRad: 0.44,
    wingBackAmpRad: 0.4,
    whipAmpRad: 0.28,
    wingFrontFoldRad: 0,
    wingBackFoldRad: 0,
    wingBackPhaseLagRad: 0.3,
    bobAmp: 0.06,
    bodyPitchRad: -0.14,
    skullPitchRad: -0.28,
    skullScanAmpRad: 0.14,
    tailPitchRad: -0.24,
    tailSwayAmpRad: 0.2,
    transitionSmoothTimeSec: 0.14,
  }),
  deafened: Object.freeze({
    id: 'deafened',
    freqHz: 3.2,
    wingFrontBaseRad: 0.08,
    wingBackBaseRad: -0.1,
    wingFrontAmpRad: 0.34,
    wingBackAmpRad: 0.3,
    whipAmpRad: 0.42,
    wingFrontFoldRad: 0,
    wingBackFoldRad: 0,
    wingBackPhaseLagRad: 1.45,
    bobAmp: 0.09,
    bodyPitchRad: 0.06,
    skullPitchRad: -0.06,
    skullScanAmpRad: 0.26,
    tailPitchRad: 0.08,
    tailSwayAmpRad: 0.24,
    transitionSmoothTimeSec: 0.1,
  }),
  parry_staggered: Object.freeze({
    id: 'parry_staggered',
    freqHz: 0.42,
    wingFrontBaseRad: -0.52,
    wingBackBaseRad: 0.48,
    wingFrontAmpRad: 0.16,
    wingBackAmpRad: 0.14,
    whipAmpRad: 0.12,
    wingFrontFoldRad: 0,
    wingBackFoldRad: 0,
    wingBackPhaseLagRad: 0.55,
    bobAmp: 0.03,
    bodyPitchRad: 0.18,
    skullPitchRad: 0.34,
    skullScanAmpRad: 0.05,
    tailPitchRad: 0.22,
    tailSwayAmpRad: 0.08,
    transitionSmoothTimeSec: 0.2,
  }),
});

export function resolveBlindBellAnimClip(
  snapshot: BlindBellSnapshot,
): BlindBellAnimClipId {
  if (snapshot.isPhaseTransition) return 'phase_transition';
  if (snapshot.isParryStaggered) return 'parry_staggered';
  if (snapshot.isDeafened || snapshot.state === 'deafened') return 'deafened';
  if (snapshot.state === 'lightning_dive' || snapshot.isDoubleDiveChain) {
    return 'diving';
  }
  if (snapshot.state === 'sound_lock') return 'dive_telegraph';
  return 'patrol';
}

/**
 * Asymmetric avian wing stroke phase: brisk powerful downstroke (~42% of cycle),
 * softer tucked recovery upstroke (~58% of cycle).
 */
export function evalAsymmetricFlapPhase(phaseRad: number): {
  strokeValue: number;
  mappedPhaseRad: number;
} {
  const safePhase = Number.isFinite(phaseRad) ? phaseRad : 0;
  const twoPi = Math.PI * 2;
  const cycleU = ((safePhase % twoPi) + twoPi) % twoPi / twoPi;
  const downFrac = 0.42;

  let mappedPhaseRad: number;
  if (cycleU < downFrac) {
    // Downstroke: mapped angle goes from +pi/2 (high) -> -pi/2 (low) rapidly
    const t = cycleU / downFrac;
    mappedPhaseRad = Math.PI * 0.5 - t * Math.PI;
  } else {
    // Upstroke: mapped angle recovers slowly from -pi/2 (low) -> +3pi/2 (equivalent to +pi/2)
    const t = (cycleU - downFrac) / (1 - downFrac);
    mappedPhaseRad = -Math.PI * 0.5 + t * Math.PI;
  }

  return {
    strokeValue: Math.sin(mappedPhaseRad),
    mappedPhaseRad,
  };
}

export interface BlindBellRigFeedback {
  readonly mode: BlindBellRigPoseMode;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly bodyRotationZ: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly flapSpeed: number;
  readonly flapAmp: number;
  readonly bellExtraSwayRad: number;
  readonly glintColorHex: number;
  readonly glintOpacity: number;
  readonly soundRingColorHex: number;
  readonly soundRingOpacity: number;
  readonly bodyFlashColorHex: number;
  readonly bodyFlashActive: boolean;
}

export interface BlindBellPartTextures {
  readonly torso?: THREE.Texture | null;
  readonly wingFront?: THREE.Texture | null;
  readonly wingBack?: THREE.Texture | null;
  readonly bell?: THREE.Texture | null;
}

export interface BlindBellRigOptions {
  readonly torsoTexture?: THREE.Texture | null;
  readonly wingFrontTexture?: THREE.Texture | null;
  readonly wingBackTexture?: THREE.Texture | null;
  readonly bellTexture?: THREE.Texture | null;
}

export interface BlindBellRigParts {
  readonly wingBack: PuppetSkinnedPart;
  readonly torso: PuppetSkinnedPart;
  readonly wingFront: PuppetSkinnedPart;
  readonly facingGroup: THREE.Group;
  readonly bellPivot: THREE.Group;
}

export interface BlindBellRig {
  readonly root: THREE.Group;
  readonly parts: BlindBellRigParts;
  getAnimClip(): BlindBellAnimClipId;
  setPartTextures(textures: BlindBellPartTextures): void;
  setTextures(textures: BlindBellPartTextures): void;
  syncState(snapshot: BlindBellSnapshot, dt: number): void;
  triggerHitFlash(colorHex?: number, durationSec?: number): void;
  triggerStunBreakFeedback(): void;
  triggerResistantHitShudder(): void;
  resetFeedback(): void;
  dispose(): void;
}

const PURE_WHITE_HEX = 0xffffff;
const WING_BACK_DEPTH_TINT_HEX = 0xb8b8c0;
const FALLBACK_WING_BACK_HEX = 0x16161a;
const FALLBACK_TORSO_HEX = 0x1e1e24;
const FALLBACK_WING_FRONT_HEX = 0x222228;
const FALLBACK_BELL_HEX = 0x8d6e3f;
const PAPER_WHITE_HEX = 0xf2efe9;
const BLOOD_RED_HEX = 0xb81d24;
const ICE_CYAN_HEX = 0x29b6c9;
const DEAFENED_BELL_TINT_HEX = 0x8be4f0;
const OLD_GOLD_HEX = 0xc9a45c;

// Hitbox-aligned 4:3 raven source canvas (1280x960 -> 5.2x3.9 world units)
const SOURCE_WORLD_WIDTH = 5.2;
const SOURCE_WORLD_HEIGHT =
  SOURCE_WORLD_WIDTH * (RIG_LAYOUT.sourceHeight / RIG_LAYOUT.sourceWidth);
const PX_TO_WORLD = SOURCE_WORLD_WIDTH / RIG_LAYOUT.sourceWidth;
const BODY_OFFSET_Y = 0.86;

const BELL_PLANE_WIDTH = 1.86;
const BELL_PLANE_HEIGHT = BELL_PLANE_WIDTH * (1280 / 960);
const BELL_LOCAL_OFFSET_Y = -BLIND_BELL_PENDULUM_LENGTH + 0.24;

// Skull eye socket in facingGroup local space (native -X facing, inside r=1.45 hitbox)
// hypot(-1.11, 0.77) = 1.35 <= BLIND_BELL_BODY_RADIUS (1.45)
const SKULL_GLINT_LOCAL_X = -1.11;
const SKULL_GLINT_LOCAL_Y = 0.77;

const TAIL_FOLLOW_LAG_RAD = 0.7;

export function computeBlindBellRigFeedback(
  snapshot: BlindBellSnapshot,
  timeSec: number,
  stunBreakFlashRemaining: number,
): BlindBellRigFeedback {
  const t = Number.isFinite(timeSec) ? timeSec : 0;
  const stunRem = Math.max(
    0,
    Number.isFinite(stunBreakFlashRemaining) ? stunBreakFlashRemaining : 0,
  );

  if (snapshot.isPhaseTransition) {
    const pulse = 0.5 + 0.5 * Math.sin(t * 22);
    return {
      mode: 'phase_transition',
      offsetX: Math.sin(t * 48) * 0.14,
      offsetY: 0.42 + Math.sin(t * 7) * 0.08,
      bodyRotationZ: Math.sin(t * 28) * 0.07,
      scaleX: 1.0 + pulse * 0.06,
      scaleY: 1.04 + pulse * 0.08,
      flapSpeed: 10.5,
      flapAmp: 0.78,
      bellExtraSwayRad: Math.sin(t * 18) * 0.34,
      glintColorHex: pulse > 0.5 ? BLOOD_RED_HEX : OLD_GOLD_HEX,
      glintOpacity: 0.72 + pulse * 0.28,
      soundRingColorHex: BLOOD_RED_HEX,
      soundRingOpacity: 0.5 + pulse * 0.45,
      bodyFlashColorHex: pulse > 0.5 ? BLOOD_RED_HEX : OLD_GOLD_HEX,
      bodyFlashActive: pulse > 0.65,
    };
  }

  if (stunRem > 0) {
    const recoil = Math.min(1, stunRem / 0.45);
    return {
      mode: 'stun_break',
      offsetX: Math.sin(t * 62) * 0.18 * recoil,
      offsetY: 0.2 * recoil,
      bodyRotationZ: -0.18 * recoil,
      scaleX: 1.0 + 0.1 * recoil,
      scaleY: 1.0 - 0.07 * recoil,
      flapSpeed: 18,
      flapAmp: 0.85,
      bellExtraSwayRad: Math.sin(t * 28) * 0.42 * recoil,
      glintColorHex: ICE_CYAN_HEX,
      glintOpacity: 0.9,
      soundRingColorHex: ICE_CYAN_HEX,
      soundRingOpacity: 0.75 * recoil,
      bodyFlashColorHex: recoil > 0.5 ? PAPER_WHITE_HEX : ICE_CYAN_HEX,
      bodyFlashActive: true,
    };
  }

  if (snapshot.isDoubleDiveChain) {
    const pulse = 0.5 + 0.5 * Math.sin(t * 30);
    return {
      mode: 'double_dive',
      offsetX: 0,
      offsetY: 0.1,
      bodyRotationZ: -0.12,
      scaleX: 1.03,
      scaleY: 0.98,
      flapSpeed: 3.4,
      flapAmp: 0.28,
      bellExtraSwayRad: Math.sin(t * 14) * 0.18,
      glintColorHex: pulse > 0.5 ? BLOOD_RED_HEX : OLD_GOLD_HEX,
      glintOpacity: 0.82 + pulse * 0.18,
      soundRingColorHex: pulse > 0.5 ? BLOOD_RED_HEX : OLD_GOLD_HEX,
      soundRingOpacity: 0.68 + pulse * 0.28,
      bodyFlashColorHex: BLOOD_RED_HEX,
      bodyFlashActive: false,
    };
  }

  if (snapshot.isParryStaggered) {
    const slump = Math.sin(t * 4.5) * 0.05;
    return {
      mode: 'parry_staggered',
      offsetX: 0,
      offsetY: -0.42 + slump,
      bodyRotationZ: 0.2,
      scaleX: 0.96,
      scaleY: 0.94,
      flapSpeed: 2.2,
      flapAmp: 0.22,
      bellExtraSwayRad: Math.sin(t * 6) * 0.16,
      glintColorHex: OLD_GOLD_HEX,
      glintOpacity: 0.78 + Math.sin(t * 9) * 0.16,
      soundRingColorHex: OLD_GOLD_HEX,
      soundRingOpacity: 0.42,
      bodyFlashColorHex: OLD_GOLD_HEX,
      bodyFlashActive: false,
    };
  }

  return {
    mode: 'normal',
    offsetX: 0,
    offsetY: 0,
    bodyRotationZ: 0,
    scaleX: 1,
    scaleY: 1,
    flapSpeed:
      snapshot.state === 'deafened'
        ? 15
        : snapshot.state === 'lightning_dive'
          ? 2.5
          : snapshot.phase === 2
            ? 7.2
            : 5.4,
    flapAmp: snapshot.state === 'lightning_dive' ? 0.18 : 0.62,
    bellExtraSwayRad: 0,
    glintColorHex:
      snapshot.state === 'bell_tolling' ? OLD_GOLD_HEX : ICE_CYAN_HEX,
    glintOpacity:
      snapshot.state === 'deafened'
        ? 0.92
        : 0.34 + Math.sin(t * 4.5) * 0.18,
    soundRingColorHex:
      snapshot.state === 'sound_lock' ? BLOOD_RED_HEX : OLD_GOLD_HEX,
    soundRingOpacity:
      snapshot.state === 'sound_lock' || snapshot.state === 'bell_tolling'
        ? (1 - ((t * 2.8) % 1)) * 0.78
        : 0,
    bodyFlashColorHex: PAPER_WHITE_HEX,
    bodyFlashActive: false,
  };
}

function createSpring(initial = 0): SpringScalarState {
  return { value: initial, velocity: 0 };
}

/**
 * 4-part, 11-bone animated 2D SkinnedMesh Blind Bell rig (PAKET C-2b-3).
 * Assembled directly from `src/data/blind-bell-rig-layout.json` via `Puppet2DSkeleton`:
 * - wingBack (4 bones, RENDER_ORDER.ACTORS - 1, depth tint 0xB8B8C0)
 * - bell pendulum (RENDER_ORDER.ACTORS, preserved pivot/length/rings)
 * - torso (3-bone tree: root -> skull + root -> tail, RENDER_ORDER.ACTORS + 1)
 * - wingFront (4 bones, RENDER_ORDER.ACTORS + 2)
 */
export function createBlindBellRig(
  options: BlindBellRigOptions = {},
): BlindBellRig {
  const {
    torsoTexture = null,
    wingFrontTexture = null,
    wingBackTexture = null,
    bellTexture = null,
  } = options;

  if (bellTexture) {
    bellTexture.colorSpace = THREE.SRGBColorSpace;
  }

  const root = new THREE.Group();
  root.name = 'Boss:BlindBell';

  // Common mirror group: bones & SkinnedMeshes stay at neutral (1, 1, 1) scale
  const facingGroup = new THREE.Group();
  facingGroup.name = 'BlindBell:FacingGroup';

  // 1. Wing Back (4 bones, behind torso & bell)
  const wbLayout = RIG_LAYOUT.parts.wingBack;
  const wbW = wbLayout.width * PX_TO_WORLD;
  const wbH = wbLayout.height * PX_TO_WORLD;
  const wbTip = wbLayout.tipInPartUv ?? { u: 0.05, v: 0.98 };
  const wbTipOffset = uvToMeshOffset(
    wbTip.u,
    wbTip.v,
    wbW,
    wbH,
    wbLayout.pivotInPartUv.u,
    wbLayout.pivotInPartUv.v,
  );
  const wingBackPart = createPuppetSkinnedMesh({
    name: 'BlindBell:WingBack',
    width: wbW,
    height: wbH,
    segmentsX: 12,
    segmentsY: 6,
    pivotUv: wbLayout.pivotInPartUv,
    bones: buildLinearBoneChain(
      [
        'wingBack_shoulder',
        'wingBack_elbow',
        'wingBack_wrist',
        'wingBack_tip',
      ],
      wbTipOffset.x,
      wbTipOffset.y,
    ),
    texture: wingBackTexture,
    renderOrder: RENDER_ORDER.ACTORS - 1,
    tintColor: WING_BACK_DEPTH_TINT_HEX,
    fallbackColor: FALLBACK_WING_BACK_HEX,
  });
  wingBackPart.mesh.position.set(
    wbLayout.pivotInSourceNorm.x * SOURCE_WORLD_WIDTH,
    BODY_OFFSET_Y + wbLayout.pivotInSourceNorm.y * SOURCE_WORLD_HEIGHT,
    -0.02,
  );

  // 2. Torso (3-bone branching tree: root -> skull + root -> tail)
  const torsoLayout = RIG_LAYOUT.parts.torso;
  const torsoW = torsoLayout.width * PX_TO_WORLD;
  const torsoH = torsoLayout.height * PX_TO_WORLD;
  const torsoPart = createPuppetSkinnedMesh({
    name: 'BlindBell:Torso',
    width: torsoW,
    height: torsoH,
    segmentsX: 14,
    segmentsY: 8,
    pivotUv: torsoLayout.pivotInPartUv,
    bones: [
      { name: 'torso_root', parentIndex: -1, x: 0, y: 0 },
      { name: 'skull', parentIndex: 0, x: -1.12, y: 0.48 },
      { name: 'tail', parentIndex: 0, x: 1.25, y: -0.22 },
    ],
    texture: torsoTexture,
    renderOrder: RENDER_ORDER.ACTORS + 1,
    tintColor: PURE_WHITE_HEX,
    fallbackColor: FALLBACK_TORSO_HEX,
  });
  torsoPart.mesh.position.set(
    torsoLayout.pivotInSourceNorm.x * SOURCE_WORLD_WIDTH,
    BODY_OFFSET_Y + torsoLayout.pivotInSourceNorm.y * SOURCE_WORLD_HEIGHT,
    0.01,
  );

  // 3. Wing Front (4 bones, in front of torso)
  const wfLayout = RIG_LAYOUT.parts.wingFront;
  const wfW = wfLayout.width * PX_TO_WORLD;
  const wfH = wfLayout.height * PX_TO_WORLD;
  const wfTip = wfLayout.tipInPartUv ?? { u: 0.92, v: 0.98 };
  const wfTipOffset = uvToMeshOffset(
    wfTip.u,
    wfTip.v,
    wfW,
    wfH,
    wfLayout.pivotInPartUv.u,
    wfLayout.pivotInPartUv.v,
  );
  const wingFrontPart = createPuppetSkinnedMesh({
    name: 'BlindBell:WingFront',
    width: wfW,
    height: wfH,
    segmentsX: 12,
    segmentsY: 6,
    pivotUv: wfLayout.pivotInPartUv,
    bones: buildLinearBoneChain(
      [
        'wingFront_shoulder',
        'wingFront_elbow',
        'wingFront_wrist',
        'wingFront_tip',
      ],
      wfTipOffset.x,
      wfTipOffset.y,
    ),
    texture: wingFrontTexture,
    renderOrder: RENDER_ORDER.ACTORS + 2,
    tintColor: PURE_WHITE_HEX,
    fallbackColor: FALLBACK_WING_FRONT_HEX,
  });
  wingFrontPart.mesh.position.set(
    wfLayout.pivotInSourceNorm.x * SOURCE_WORLD_WIDTH,
    BODY_OFFSET_Y + wfLayout.pivotInSourceNorm.y * SOURCE_WORLD_HEIGHT,
    0.03,
  );

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  let baseBellColorHex = bellTexture ? PURE_WHITE_HEX : FALLBACK_BELL_HEX;
  const bellMat = new THREE.MeshBasicMaterial({
    map: bellTexture,
    color: baseBellColorHex,
    transparent: true,
    opacity: bellTexture ? 1 : 0.92,
    alphaTest: bellTexture ? 0.03 : 0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const soundRingMat = new THREE.MeshBasicMaterial({
    color: BLOOD_RED_HEX,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const deafenRingMat = new THREE.MeshBasicMaterial({
    color: ICE_CYAN_HEX,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const bellGlintMat = new THREE.MeshBasicMaterial({
    color: ICE_CYAN_HEX,
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const parryGlintMat = new THREE.MeshBasicMaterial({
    color: OLD_GOLD_HEX,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  materials.push(
    bellMat,
    soundRingMat,
    deafenRingMat,
    bellGlintMat,
    parryGlintMat,
  );

  // Parry glint ring aligned inside facingGroup on the eyeless skull socket
  const parryRingGeo = new THREE.RingGeometry(0.32, 0.36, 32);
  const parryRing = new THREE.Mesh(parryRingGeo, parryGlintMat);
  parryRing.name = 'BlindBell:ParryRing';
  parryRing.position.set(SKULL_GLINT_LOCAL_X, SKULL_GLINT_LOCAL_Y, 0.045);
  parryRing.renderOrder = RENDER_ORDER.ACTORS + 2;

  facingGroup.add(
    wingBackPart.mesh,
    torsoPart.mesh,
    wingFrontPart.mesh,
    parryRing,
  );

  // 4. Swinging Cracked Bronze Bell Pivot (preserved constants & rings)
  const bellPivot = new THREE.Group();
  bellPivot.name = 'BlindBell:BellPivot';
  bellPivot.position.set(0, BLIND_BELL_PIVOT_OFFSET_Y, 0);

  const bellGeo = new THREE.PlaneGeometry(BELL_PLANE_WIDTH, BELL_PLANE_HEIGHT);
  const bellMesh = new THREE.Mesh(bellGeo, bellMat);
  bellMesh.name = 'BlindBell:Bell';
  bellMesh.position.set(0, BELL_LOCAL_OFFSET_Y, 0);
  bellMesh.renderOrder = RENDER_ORDER.ACTORS;

  const bellGlintGeo = new THREE.RingGeometry(0.77, 0.84, 36);
  const bellGlint = new THREE.Mesh(bellGlintGeo, bellGlintMat);
  bellGlint.name = 'BlindBell:BellGlint';
  bellGlint.position.set(0, -BLIND_BELL_PENDULUM_LENGTH, 0.02);
  bellGlint.renderOrder = RENDER_ORDER.ACTORS + 2;

  const soundRingGeo = new THREE.RingGeometry(1.26, 1.38, 40);
  const soundRing = new THREE.Mesh(soundRingGeo, soundRingMat);
  soundRing.name = 'BlindBell:SoundRing';
  soundRing.position.set(0, -BLIND_BELL_PENDULUM_LENGTH, 0.04);
  soundRing.renderOrder = RENDER_ORDER.ACTORS + 3;

  const deafenRingGeo = new THREE.RingGeometry(0.92, 1.14, 28);
  const deafenRing = new THREE.Mesh(deafenRingGeo, deafenRingMat);
  deafenRing.name = 'BlindBell:DeafenRing';
  deafenRing.position.set(0, -BLIND_BELL_PENDULUM_LENGTH, 0.04);
  deafenRing.renderOrder = RENDER_ORDER.ACTORS + 3;

  bellPivot.add(bellMesh, bellGlint, soundRing, deafenRing);
  geometries.push(
    parryRingGeo,
    bellGeo,
    bellGlintGeo,
    soundRingGeo,
    deafenRingGeo,
  );

  root.add(bellPivot, facingGroup);

  // Pre-allocated animation buffers & springs (ZERO GC in syncState)
  const wingFrontAngles = new Float32Array(4);
  const wingBackAngles = new Float32Array(4);

  const initialClip = BLIND_BELL_ANIM_CLIPS.patrol;
  const wfBaseSpring = createSpring(initialClip.wingFrontBaseRad);
  const wbBaseSpring = createSpring(initialClip.wingBackBaseRad);
  const wfFoldSpring = createSpring(initialClip.wingFrontFoldRad);
  const wbFoldSpring = createSpring(initialClip.wingBackFoldRad);
  const wfAmpSpring = createSpring(initialClip.wingFrontAmpRad);
  const wbAmpSpring = createSpring(initialClip.wingBackAmpRad);
  const whipAmpSpring = createSpring(initialClip.whipAmpRad);
  const bodyPitchSpring = createSpring(initialClip.bodyPitchRad);
  const skullPitchSpring = createSpring(initialClip.skullPitchRad);
  const tailPitchSpring = createSpring(initialClip.tailPitchRad);
  const bobAmpSpring = createSpring(initialClip.bobAmp);
  const freqSpring = createSpring(initialClip.freqHz);
  const stunBreakSpring = createSpring(0);
  const shudderSpring = createSpring(0);

  const skullBone = torsoPart.getBone('skull') ?? null;
  const tailBone = torsoPart.getBone('tail') ?? null;

  let flapTime = 0;
  let flapPhaseRad = 0;
  let flashRemaining = 0;
  let flashColorHex = PURE_WHITE_HEX;
  let stunBreakFlashRemaining = 0;
  let shudderRemaining = 0;
  let activeClipId: BlindBellAnimClipId = 'patrol';
  let disposed = false;

  const restoreBasePartColors = (): void => {
    wingBackPart.material.color.setHex(
      wingBackPart.material.map ? WING_BACK_DEPTH_TINT_HEX : FALLBACK_WING_BACK_HEX,
    );
    torsoPart.material.color.setHex(
      torsoPart.material.map ? PURE_WHITE_HEX : FALLBACK_TORSO_HEX,
    );
    wingFrontPart.material.color.setHex(
      wingFrontPart.material.map ? PURE_WHITE_HEX : FALLBACK_WING_FRONT_HEX,
    );
  };

  const applyFlashPartColors = (colorHex: number): void => {
    wingBackPart.material.color.setHex(colorHex);
    torsoPart.material.color.setHex(colorHex);
    wingFrontPart.material.color.setHex(colorHex);
  };

  const setPartTextures = (textures: BlindBellPartTextures): void => {
    if (disposed) return;
    if (textures.wingBack !== undefined) {
      wingBackPart.setTexture(textures.wingBack);
    }
    if (textures.torso !== undefined) {
      torsoPart.setTexture(textures.torso);
    }
    if (textures.wingFront !== undefined) {
      wingFrontPart.setTexture(textures.wingFront);
    }
    if (textures.bell !== undefined) {
      const nextBell = textures.bell;
      if (nextBell) {
        nextBell.colorSpace = THREE.SRGBColorSpace;
        baseBellColorHex = PURE_WHITE_HEX;
        bellMat.map = nextBell;
        bellMat.color.setHex(baseBellColorHex);
        bellMat.alphaTest = 0.03;
        bellMat.opacity = 1;
      } else {
        baseBellColorHex = FALLBACK_BELL_HEX;
        bellMat.map = null;
        bellMat.color.setHex(baseBellColorHex);
        bellMat.alphaTest = 0;
        bellMat.opacity = 0.92;
      }
      bellMat.needsUpdate = true;
    }
    if (flashRemaining === 0) {
      restoreBasePartColors();
    }
  };

  const syncState = (snapshot: BlindBellSnapshot, dt: number): void => {
    if (disposed) return;
    const feedbackDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 1.0) : 0;
    const animDt = clampAnimationDt(dt);
    flapTime += feedbackDt;

    root.visible = snapshot.active;
    if (!snapshot.active) return;

    if (stunBreakFlashRemaining > 0) {
      stunBreakFlashRemaining = Math.max(
        0,
        stunBreakFlashRemaining - feedbackDt,
      );
    }
    if (shudderRemaining > 0) {
      shudderRemaining = Math.max(0, shudderRemaining - feedbackDt);
    }
    if (flashRemaining > 0) {
      flashRemaining = Math.max(0, flashRemaining - feedbackDt);
    }

    const fb = computeBlindBellRigFeedback(
      snapshot,
      flapTime,
      stunBreakFlashRemaining,
    );

    activeClipId = resolveBlindBellAnimClip(snapshot);
    const clip = BLIND_BELL_ANIM_CLIPS[activeClipId];
    const smooth = clip.transitionSmoothTimeSec;

    // Smooth crossfade springs (zero 1-frame snap between clips)
    const curFreq = stepCriticallyDampedSpring(freqSpring, clip.freqHz, smooth, animDt);
    const curWfBase = stepCriticallyDampedSpring(wfBaseSpring, clip.wingFrontBaseRad, smooth, animDt);
    const curWbBase = stepCriticallyDampedSpring(wbBaseSpring, clip.wingBackBaseRad, smooth, animDt);
    const curWfFold = stepCriticallyDampedSpring(wfFoldSpring, clip.wingFrontFoldRad, smooth, animDt);
    const curWbFold = stepCriticallyDampedSpring(wbFoldSpring, clip.wingBackFoldRad, smooth, animDt);
    const curWfAmp = stepCriticallyDampedSpring(wfAmpSpring, clip.wingFrontAmpRad, smooth, animDt);
    const curWbAmp = stepCriticallyDampedSpring(wbAmpSpring, clip.wingBackAmpRad, smooth, animDt);
    const curWhipAmp = stepCriticallyDampedSpring(whipAmpSpring, clip.whipAmpRad, smooth, animDt);
    const curBodyPitch = stepCriticallyDampedSpring(bodyPitchSpring, clip.bodyPitchRad, smooth, animDt);
    const curSkullPitch = stepCriticallyDampedSpring(skullPitchSpring, clip.skullPitchRad, smooth, animDt);
    const curTailPitch = stepCriticallyDampedSpring(tailPitchSpring, clip.tailPitchRad, smooth, animDt);
    const curBobAmp = stepCriticallyDampedSpring(bobAmpSpring, clip.bobAmp, smooth, animDt);

    // Impact springs (underdamped snap/recoil)
    const stunRecoil = stepUnderdampedSpring(stunBreakSpring, 0, 145, 0.36, animDt);
    const armorShudder = stepUnderdampedSpring(shudderSpring, 0, 260, 0.42, animDt);

    flapPhaseRad += Math.PI * 2 * curFreq * animDt;
    const frontEval = evalAsymmetricFlapPhase(flapPhaseRad);
    const backEval = evalAsymmetricFlapPhase(
      flapPhaseRad - clip.wingBackPhaseLagRad,
    );
    const tailEval = evalAsymmetricFlapPhase(flapPhaseRad - TAIL_FOLLOW_LAG_RAD);

    // Counter-phase body lift: peaks just after downstroke pushes air down
    const liftEval = evalAsymmetricFlapPhase(flapPhaseRad - 0.85);
    const counterPhaseBob =
      snapshot.isPhaseTransition || snapshot.isParryStaggered
        ? 0
        : -liftEval.strokeValue * curBobAmp;

    const shudderX =
      (shudderRemaining > 0 ? Math.sin(flapTime * 88) * 0.11 : 0) +
      armorShudder * 0.35;

    root.position.set(
      snapshot.x + fb.offsetX + shudderX,
      snapshot.y + fb.offsetY + counterPhaseBob,
      0.05,
    );
    // ONLY facingGroup mirrors horizontal direction; root, SkinnedMeshes & bones remain +1 scale
    root.scale.set(1, 1, 1);
    const facingDir = snapshot.facingX < 0 ? 1 : -1;
    facingGroup.scale.set(facingDir * fb.scaleX, fb.scaleY, 1);
    facingGroup.rotation.z =
      curBodyPitch + fb.bodyRotationZ * 0.35 + stunRecoil * -0.14;

    // Solve 4-bone wing chains in place (zero GC)
    // Wing sign lock: downstroke uses front -Z, back +Z; dive fold uses both -Z
    solveWingChainAngles(wingFrontAngles, {
      phaseRad: frontEval.mappedPhaseRad,
      baseAngleRad: curWfBase + stunRecoil * 0.42,
      flapAmplitudeRad: curWfAmp,
      whipAmplitudeRad: curWhipAmp,
      phaseLagPerBoneRad: 0.48,
      foldBiasRad: curWfFold,
    });
    solveWingChainAngles(wingBackAngles, {
      phaseRad: backEval.mappedPhaseRad,
      baseAngleRad: curWbBase - stunRecoil * 0.42,
      flapAmplitudeRad: -curWbAmp, // opposite Z sign so both wings push DOWN symmetrically
      whipAmplitudeRad: -curWhipAmp * 0.9,
      phaseLagPerBoneRad: 0.52,
      foldBiasRad: curWbFold,
    });

    for (let i = 0; i < 4; i++) {
      wingFrontPart.bones[i]!.rotation.z = wingFrontAngles[i]!;
      wingBackPart.bones[i]!.rotation.z = wingBackAngles[i]!;
    }

    // Skull leads gaze; tail trails ~0.70 rad behind flap cycle
    if (skullBone) {
      const scanWave = Math.sin(flapPhaseRad * 0.5) * clip.skullScanAmpRad;
      const panicTremor =
        activeClipId === 'deafened' ? Math.sin(flapTime * 34) * 0.08 : 0;
      skullBone.rotation.z =
        curSkullPitch + scanWave + panicTremor - stunRecoil * 0.3;
    }
    if (tailBone) {
      tailBone.rotation.z =
        curTailPitch + tailEval.strokeValue * clip.tailSwayAmpRad;
    }

    wingBackPart.mesh.updateMatrixWorld(true);
    wingBackPart.skeleton.update();
    torsoPart.mesh.updateMatrixWorld(true);
    torsoPart.skeleton.update();
    wingFrontPart.mesh.updateMatrixWorld(true);
    wingFrontPart.skeleton.update();

    // Swinging cracked bronze bell (compensate facingX so world X matches hitbox)
    bellPivot.rotation.z =
      (snapshot.bellSwayRad + fb.bellExtraSwayRad) * snapshot.facingX;
    // Soft calligraphic rim opacity applied to thin bell rings (keeps feedback contract intact)
    bellGlintMat.opacity = Math.min(0.62, fb.glintOpacity * 0.62);
    bellGlintMat.color.setHex(fb.glintColorHex);
    bellMat.color.setHex(
      snapshot.isDeafened ? DEAFENED_BELL_TINT_HEX : baseBellColorHex,
    );

    // Parry window glint ring aligned on eyeless skull socket
    const inParryWindow =
      snapshot.state === 'lightning_dive' &&
      snapshot.timeToImpactSec > 0 &&
      snapshot.timeToImpactSec <= 0.3;
    if (inParryWindow || fb.mode === 'double_dive') {
      const pulse = 0.8 + Math.sin(flapTime * 36) * 0.2;
      parryGlintMat.color.setHex(
        fb.mode === 'double_dive' ? fb.glintColorHex : OLD_GOLD_HEX,
      );
      parryGlintMat.opacity = inParryWindow ? 0.96 : 0.74;
      parryRing.scale.setScalar(1.0 + pulse * 0.45);
    } else {
      parryGlintMat.opacity = 0;
    }

    // Acoustic sound-lock wave ring
    if (fb.soundRingOpacity > 0) {
      const pulse = (flapTime * 2.8) % 1;
      soundRing.scale.setScalar(0.8 + pulse * 2.3);
      soundRingMat.color.setHex(fb.soundRingColorHex);
      soundRingMat.opacity = Math.min(0.58, fb.soundRingOpacity * 0.66);
    } else {
      soundRingMat.opacity = 0;
    }

    // Cyan vibrating echo ring while deafened (2x damage window)
    if (snapshot.isDeafened) {
      const pulse = (flapTime * 4.2) % 1;
      deafenRing.scale.setScalar(0.95 + pulse * 1.4);
      deafenRingMat.opacity = (1 - pulse) * 0.85;
    } else if (fb.mode === 'parry_staggered') {
      const pulse = (flapTime * 2.4) % 1;
      deafenRing.scale.setScalar(0.85 + pulse * 0.85);
      deafenRingMat.opacity = (1 - pulse) * 0.5;
    } else {
      deafenRingMat.opacity = 0;
    }

    if (fb.bodyFlashActive) {
      applyFlashPartColors(fb.bodyFlashColorHex);
    } else if (flashRemaining > 0) {
      applyFlashPartColors(flashColorHex);
    } else {
      restoreBasePartColors();
    }
  };

  const triggerHitFlash = (
    colorHex = PAPER_WHITE_HEX,
    durationSec = 0.065,
  ): void => {
    if (disposed) return;
    flashColorHex = colorHex;
    applyFlashPartColors(colorHex);
    flashRemaining = Math.max(flashRemaining, durationSec);
  };

  const triggerStunBreakFeedback = (): void => {
    if (disposed) return;
    stunBreakFlashRemaining = 0.45;
    stunBreakSpring.value = 1.0;
    stunBreakSpring.velocity = 8.5;
    triggerHitFlash(ICE_CYAN_HEX, 0.22);
  };

  const triggerResistantHitShudder = (): void => {
    if (disposed) return;
    shudderRemaining = 0.09;
    shudderSpring.value = 0.16;
    shudderSpring.velocity = 4.2;
    triggerHitFlash(OLD_GOLD_HEX, 0.05);
  };

  const resetFeedback = (): void => {
    if (disposed) return;
    flapTime = 0;
    flapPhaseRad = 0;
    flashRemaining = 0;
    stunBreakFlashRemaining = 0;
    shudderRemaining = 0;
    activeClipId = 'patrol';
    stunBreakSpring.value = 0;
    stunBreakSpring.velocity = 0;
    shudderSpring.value = 0;
    shudderSpring.velocity = 0;
    wingBackPart.resetPose();
    torsoPart.resetPose();
    wingFrontPart.resetPose();
    restoreBasePartColors();
    bellMat.color.setHex(baseBellColorHex);
    parryGlintMat.opacity = 0;
    soundRingMat.opacity = 0;
    deafenRingMat.opacity = 0;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    wingBackPart.dispose();
    torsoPart.dispose();
    wingFrontPart.dispose();
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    root.clear();
  };

  return {
    root,
    parts: {
      wingBack: wingBackPart,
      torso: torsoPart,
      wingFront: wingFrontPart,
      facingGroup,
      bellPivot,
    },
    getAnimClip: () => activeClipId,
    setPartTextures,
    setTextures: setPartTextures,
    syncState,
    triggerHitFlash,
    triggerStunBreakFeedback,
    triggerResistantHitShudder,
    resetFeedback,
    dispose,
  };
}
