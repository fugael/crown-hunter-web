import * as THREE from 'three';
import {
  BLIND_BELL_PENDULUM_LENGTH,
  BLIND_BELL_PIVOT_OFFSET_Y,
  type BlindBellSnapshot,
} from '../core/ai/bosses/BlindBellBoss';
import { RENDER_ORDER } from './dioramaConstants';

export const BLIND_BELL_BODY_TEXTURE_PATH =
  '/assets/sprites/boss-blind-bell-body.png';
export const BLIND_BELL_BELL_TEXTURE_PATH =
  '/assets/sprites/boss-blind-bell-bell.png';

export function resolveBlindBellSpritePaths(): Readonly<{
  bodyPath: string;
  bellPath: string;
}> {
  return {
    bodyPath: BLIND_BELL_BODY_TEXTURE_PATH,
    bellPath: BLIND_BELL_BELL_TEXTURE_PATH,
  };
}

export type BlindBellRigPoseMode =
  | 'normal'
  | 'phase_transition'
  | 'stun_break'
  | 'double_dive'
  | 'parry_staggered';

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

export interface BlindBellRigOptions {
  readonly bodyTexture?: THREE.Texture | null;
  readonly bellTexture?: THREE.Texture | null;
}

export interface BlindBellRig {
  readonly root: THREE.Group;
  syncState(snapshot: BlindBellSnapshot, dt: number): void;
  triggerHitFlash(colorHex?: number, durationSec?: number): void;
  triggerStunBreakFeedback(): void;
  triggerResistantHitShudder(): void;
  resetFeedback(): void;
  dispose(): void;
}

const PURE_WHITE_HEX = 0xffffff;
const FALLBACK_BODY_HEX = 0x16161a;
const FALLBACK_BELL_HEX = 0x8d6e3f;
const PAPER_WHITE_HEX = 0xf2efe9;
const BLOOD_RED_HEX = 0xb81d24;
const ICE_CYAN_HEX = 0x29b6c9;
const DEAFENED_BELL_TINT_HEX = 0x8be4f0;
const OLD_GOLD_HEX = 0xc9a45c;

// Hitbox-aligned 4:3 raven body & 3:4 bell planes (native body PNG faces -X)
const BODY_PLANE_WIDTH = 5.2;
const BODY_PLANE_HEIGHT = BODY_PLANE_WIDTH * (960 / 1280);
const BODY_OFFSET_Y = 0.86;

const BELL_PLANE_WIDTH = 1.86;
const BELL_PLANE_HEIGHT = BELL_PLANE_WIDTH * (1280 / 960);
const BELL_LOCAL_OFFSET_Y = -BLIND_BELL_PENDULUM_LENGTH + 0.24;

// Skull eye socket aligned inside root-local (+X mirrors to native -X when root.scale.x === -1)
// Distance from body origin = hypot(1.11, 0.77) = 1.35 <= BLIND_BELL_BODY_RADIUS (1.45)
const SKULL_GLINT_LOCAL_X = 1.11;
const SKULL_GLINT_LOCAL_Y = 0.77;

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

/**
 * 2-part gothic engraving Blind Bell boss rig (PAKET C-2).
 * Body layer (`boss-blind-bell-body.png`, native -X facing) + swinging pendulum bell
 * (`boss-blind-bell-bell.png`) anchored at BLIND_BELL_PIVOT_OFFSET_Y / BLIND_BELL_PENDULUM_LENGTH.
 * Safe in headless Vitest when textures are omitted.
 */
export function createBlindBellRig(
  options: BlindBellRigOptions = {},
): BlindBellRig {
  const { bodyTexture = null, bellTexture = null } = options;

  if (bodyTexture) {
    bodyTexture.colorSpace = THREE.SRGBColorSpace;
  }
  if (bellTexture) {
    bellTexture.colorSpace = THREE.SRGBColorSpace;
  }

  const root = new THREE.Group();
  root.name = 'Boss:BlindBell';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const baseBodyColorHex = bodyTexture ? PURE_WHITE_HEX : FALLBACK_BODY_HEX;
  const baseBellColorHex = bellTexture ? PURE_WHITE_HEX : FALLBACK_BELL_HEX;

  const bodyMat = new THREE.MeshBasicMaterial({
    map: bodyTexture,
    color: baseBodyColorHex,
    transparent: true,
    opacity: bodyTexture ? 1 : 0.92,
    alphaTest: bodyTexture ? 0.03 : 0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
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
    bodyMat,
    bellMat,
    soundRingMat,
    deafenRingMat,
    bellGlintMat,
    parryGlintMat,
  );

  // 1. Gothic Raven Body Layer (native PNG faces -X; scale.x = -1 aligns with root.scale.x = facingX)
  const bodyGeo = new THREE.PlaneGeometry(BODY_PLANE_WIDTH, BODY_PLANE_HEIGHT);
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.name = 'BlindBell:Body';
  bodyMesh.position.set(0, BODY_OFFSET_Y, 0.01);
  bodyMesh.scale.set(-1, 1, 1);
  bodyMesh.renderOrder = RENDER_ORDER.ACTORS + 1;

  // Gold-white / crimson-gold Parry glint ring aligned on the eyeless skull socket
  const parryRingGeo = new THREE.RingGeometry(0.22, 0.36, 24);
  const parryRing = new THREE.Mesh(parryRingGeo, parryGlintMat);
  parryRing.name = 'BlindBell:ParryRing';
  parryRing.position.set(SKULL_GLINT_LOCAL_X, SKULL_GLINT_LOCAL_Y, 0.035);
  parryRing.renderOrder = RENDER_ORDER.ACTORS + 2;

  // 2. Swinging Cracked Bronze Bell Pivot (chain tucked cleanly beneath raven talons)
  const bellPivot = new THREE.Group();
  bellPivot.name = 'BlindBell:BellPivot';
  bellPivot.position.set(0, BLIND_BELL_PIVOT_OFFSET_Y, 0);

  const bellGeo = new THREE.PlaneGeometry(BELL_PLANE_WIDTH, BELL_PLANE_HEIGHT);
  const bellMesh = new THREE.Mesh(bellGeo, bellMat);
  bellMesh.name = 'BlindBell:Bell';
  bellMesh.position.set(0, BELL_LOCAL_OFFSET_Y, 0);
  bellMesh.renderOrder = RENDER_ORDER.ACTORS;

  const bellGlintGeo = new THREE.RingGeometry(0.68, 0.84, 28);
  const bellGlint = new THREE.Mesh(bellGlintGeo, bellGlintMat);
  bellGlint.name = 'BlindBell:BellGlint';
  bellGlint.position.set(0, -BLIND_BELL_PENDULUM_LENGTH, 0.02);
  bellGlint.renderOrder = RENDER_ORDER.ACTORS + 2;

  bellPivot.add(bellMesh, bellGlint);

  // 3. Diegetic acoustic sound-lock wave + deafened cyan echo halo centered on the swinging bell
  const soundRingGeo = new THREE.RingGeometry(1.15, 1.38, 32);
  const soundRing = new THREE.Mesh(soundRingGeo, soundRingMat);
  soundRing.name = 'BlindBell:SoundRing';
  soundRing.position.set(0, -BLIND_BELL_PENDULUM_LENGTH, 0.04);
  soundRing.renderOrder = RENDER_ORDER.ACTORS + 3;

  const deafenRingGeo = new THREE.RingGeometry(0.92, 1.14, 28);
  const deafenRing = new THREE.Mesh(deafenRingGeo, deafenRingMat);
  deafenRing.name = 'BlindBell:DeafenRing';
  deafenRing.position.set(0, -BLIND_BELL_PENDULUM_LENGTH, 0.04);
  deafenRing.renderOrder = RENDER_ORDER.ACTORS + 3;

  bellPivot.add(soundRing, deafenRing);

  geometries.push(
    bodyGeo,
    parryRingGeo,
    bellGeo,
    bellGlintGeo,
    soundRingGeo,
    deafenRingGeo,
  );

  root.add(bellPivot, bodyMesh, parryRing);

  let flapTime = 0;
  let flashRemaining = 0;
  let stunBreakFlashRemaining = 0;
  let shudderRemaining = 0;
  let disposed = false;

  const syncState = (snapshot: BlindBellSnapshot, dt: number): void => {
    if (disposed) return;
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 1.0) : 0;
    flapTime += safeDt;

    root.visible = snapshot.active;
    if (!snapshot.active) return;

    if (stunBreakFlashRemaining > 0) {
      stunBreakFlashRemaining = Math.max(0, stunBreakFlashRemaining - safeDt);
    }
    if (shudderRemaining > 0) {
      shudderRemaining = Math.max(0, shudderRemaining - safeDt);
    }
    if (flashRemaining > 0) {
      flashRemaining = Math.max(0, flashRemaining - safeDt);
    }

    const fb = computeBlindBellRigFeedback(
      snapshot,
      flapTime,
      stunBreakFlashRemaining,
    );
    const shudderX =
      shudderRemaining > 0 ? Math.sin(flapTime * 88) * 0.11 : 0;
    const breathWave = Math.sin(flapTime * fb.flapSpeed) * fb.flapAmp;
    const hoverBob =
      snapshot.isPhaseTransition || snapshot.isParryStaggered
        ? 0
        : breathWave * 0.075;

    root.position.set(
      snapshot.x + fb.offsetX + shudderX,
      snapshot.y + fb.offsetY + hoverBob,
      0.05,
    );
    root.scale.set(snapshot.facingX * fb.scaleX, fb.scaleY, 1);
    root.rotation.z = fb.bodyRotationZ * snapshot.facingX;

    // Subtle organic breathing & wing-cadence squash/stretch (zero GC, native -X preserved via negative X)
    const bodyBreathScale = breathWave * 0.04;
    bodyMesh.scale.set(
      -(1 + bodyBreathScale * 0.7),
      1 - bodyBreathScale * 0.45,
      1,
    );

    // Swinging cracked bronze bell (compensate root.scale.x mirror so world X matches hitbox)
    bellPivot.rotation.z =
      (snapshot.bellSwayRad + fb.bellExtraSwayRad) * snapshot.facingX;
    bellGlintMat.opacity = fb.glintOpacity;
    bellGlintMat.color.setHex(fb.glintColorHex);
    bellMat.color.setHex(
      snapshot.isDeafened ? DEAFENED_BELL_TINT_HEX : baseBellColorHex,
    );

    // Parry window glint ring (gold-white flash; crimson-gold pulse on Double-Dive 2/2)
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

    // Acoustic wave ring
    if (fb.soundRingOpacity > 0) {
      const pulse = (flapTime * 2.8) % 1;
      soundRing.scale.setScalar(0.8 + pulse * 2.3);
      soundRingMat.color.setHex(fb.soundRingColorHex);
      soundRingMat.opacity = fb.soundRingOpacity;
    } else {
      soundRingMat.opacity = 0;
    }

    // Cyan vibrating echo ring while deafened (2x damage window!)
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
      bodyMat.color.setHex(fb.bodyFlashColorHex);
    } else if (flashRemaining === 0) {
      bodyMat.color.setHex(baseBodyColorHex);
    }
  };

  const triggerHitFlash = (
    colorHex = PAPER_WHITE_HEX,
    durationSec = 0.065,
  ): void => {
    if (disposed) return;
    bodyMat.color.setHex(colorHex);
    flashRemaining = Math.max(flashRemaining, durationSec);
  };

  const triggerStunBreakFeedback = (): void => {
    if (disposed) return;
    stunBreakFlashRemaining = 0.45;
    triggerHitFlash(ICE_CYAN_HEX, 0.22);
  };

  const triggerResistantHitShudder = (): void => {
    if (disposed) return;
    shudderRemaining = 0.09;
    triggerHitFlash(OLD_GOLD_HEX, 0.05);
  };

  const resetFeedback = (): void => {
    if (disposed) return;
    flapTime = 0;
    flashRemaining = 0;
    stunBreakFlashRemaining = 0;
    shudderRemaining = 0;
    bodyMat.color.setHex(baseBodyColorHex);
    bellMat.color.setHex(baseBellColorHex);
    parryGlintMat.opacity = 0;
    soundRingMat.opacity = 0;
    deafenRingMat.opacity = 0;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    root.clear();
  };

  return {
    root,
    syncState,
    triggerHitFlash,
    triggerStunBreakFeedback,
    triggerResistantHitShudder,
    resetFeedback,
    dispose,
  };
}
