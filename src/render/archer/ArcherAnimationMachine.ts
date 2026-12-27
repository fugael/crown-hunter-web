/**
 * Pure, deterministic, WebGL-independent 8-state "Tired Executioner" choreography
 * and 4-weapon weight profile machine for the 10-part modular Archer rig (PAKET AVCI-2).
 *
 * ZERO-GC contract: `step()` mutates a single pre-allocated `ArcherPoseOutput` in place.
 */

import {
  SecondOrderDynamics,
  createFourBoneCloakPhysics,
} from './ArcherKinematics';

export type ArcherAnimStateId =
  | 'idle'
  | 'draw'
  | 'release'
  | 'reload'
  | 'focus'
  | 'hurt'
  | 'disruptor'
  | 'defeat';

export type ArcherWeaponProfileId = 'hunter' | 'willow' | 'bone' | 'disruptor';

export interface ArcherWeaponWeightProfile {
  readonly id: ArcherWeaponProfileId;
  readonly bowFlexFactor: number;
  readonly recoilKick: number;
  readonly tremorAmp: number;
  readonly reloadSec: number;
  readonly crouchDepth: number;
  readonly cloakShock: number;
  readonly headLagScale: number;
}

export const ARCHER_WEAPON_PROFILES: Readonly<
  Record<ArcherWeaponProfileId, ArcherWeaponWeightProfile>
> = Object.freeze({
  hunter: Object.freeze({
    id: 'hunter',
    bowFlexFactor: 1.0,
    recoilKick: 1.0,
    tremorAmp: 0.018,
    reloadSec: 0.28,
    crouchDepth: 0.06,
    cloakShock: 1.0,
    headLagScale: 1.0,
  }),
  willow: Object.freeze({
    id: 'willow',
    bowFlexFactor: 0.72,
    recoilKick: 0.45,
    tremorAmp: 0.008,
    reloadSec: 0.2,
    crouchDepth: 0.03,
    cloakShock: 0.55,
    headLagScale: 0.8,
  }),
  bone: Object.freeze({
    id: 'bone',
    bowFlexFactor: 1.55,
    recoilKick: 1.85,
    tremorAmp: 0.044,
    reloadSec: 0.34,
    crouchDepth: 0.14,
    cloakShock: 1.65,
    headLagScale: 1.35,
  }),
  disruptor: Object.freeze({
    id: 'disruptor',
    bowFlexFactor: 1.15,
    recoilKick: 1.25,
    tremorAmp: 0.02,
    reloadSec: 0.26,
    crouchDepth: 0.08,
    cloakShock: 1.25,
    headLagScale: 1.1,
  }),
});

export interface ArcherChoreographyInput {
  readonly aimAngleRad: number;
  readonly drawRatio: number;
  readonly isDrawing: boolean;
  readonly windForce: number;
  readonly isFocusActive: boolean;
  readonly isDefeated: boolean;
  readonly weaponProfile: ArcherWeaponProfileId;
  readonly stateOverride?: ArcherAnimStateId | null;
}

export interface ArcherPoseOutput {
  state: ArcherAnimStateId;
  stateTimeSec: number;
  weaponProfile: ArcherWeaponProfileId;
  reloadProgress: number;
  nockedArrowVisible: boolean;
  bowFlex: number;
  stringPluck: number;
  disruptorPulse: number;
  tremorValue: number;
  breathRatio: number;
  chestScaleY: number;
  hipOffsetX: number;
  hipOffsetY: number;
  torsoPitchRad: number;
  ponchoSwayRad: number;
  headPitchRad: number;
  hatPitchRad: number;
  hatTipFlexRad: number;
  hairSwayRad: number;
  quiverOffsetY: number;
  quiverRotRad: number;
  readonly cloakRotRads: Float32Array;
  drawHandBlendMode: 'nock' | 'follow_through' | 'reload_grab' | 'reload_nock' | 'rest';
  drawHandArcPhase: number;
  frontArmRecoilX: number;
  frontArmRecoilY: number;
  /** Smooth 0..1 blend from low-ready Idle (0) into active aiming/drawing (1). */
  aimRaiseBlend: number;
  /** Smooth 0..1 blend into single-knee gothic Defeat kneel (1). */
  kneelBlend: number;
}

export interface ArcherAnimationMachine {
  triggerRelease(): void;
  triggerHurt(): void;
  triggerDisruptor(): void;
  setDefeat(defeated: boolean): void;
  reset(): void;
  step(input: ArcherChoreographyInput, dt: number): ArcherPoseOutput;
  getOutput(): ArcherPoseOutput;
}

const RELEASE_DURATION_SEC = 0.18;
const HURT_DURATION_SEC = 0.38;
const DISRUPTOR_DURATION_SEC = 0.34;
const BREATH_PERIOD_SEC = 3.6;

/**
 * Asymmetric "tired executioner" breathing curve:
 * slightly brisker inhale (`0..0.38`), slower heavier exhale drop (`0.38..1.0`).
 */
export function sampleAsymmetricBreath(phase01: number): number {
  const p = ((phase01 % 1) + 1) % 1;
  if (p < 0.38) {
    const t = p / 0.38;
    return Math.pow(Math.sin(t * Math.PI * 0.5), 0.85);
  }
  const t = (p - 0.38) / 0.62;
  return Math.pow(Math.cos(t * Math.PI * 0.5), 1.45);
}

export function createArcherAnimationMachine(): ArcherAnimationMachine {
  let state: ArcherAnimStateId = 'idle';
  let stateTimeSec = 0;
  let totalTimeSec = 0;
  let activeWeapon: ArcherWeaponProfileId = 'hunter';
  let defeatedFlag = false;
  let pendingRelease = false;
  let pendingHurt = false;
  let pendingDisruptor = false;
  let reloadDurationSec = ARCHER_WEAPON_PROFILES.hunter.reloadSec;
  let prevTorsoPitch = 0;
  let disruptorPulse = 0;

  // Pre-allocated second-order springs (zero GC in step loop)
  const cloakPhysics = createFourBoneCloakPhysics();
  const ponchoSpring = new SecondOrderDynamics(2.1, 0.45, 0.1, 0);
  const hipXSpring = new SecondOrderDynamics(3.6, 0.85, 0.0, 0);
  const hipYSpring = new SecondOrderDynamics(3.8, 0.82, 0.0, 0);
  const torsoPitchSpring = new SecondOrderDynamics(4.2, 0.72, 0.25, 0);
  // Head tracks 30-35% of aim angle smoothly; hat lags ~75-85ms tightly without detaching!
  const headSpring = new SecondOrderDynamics(5.0, 0.78, 0.1, 0);
  const hatLagSpring = new SecondOrderDynamics(4.2, 0.78, -0.04, 0);
  const hatTipSpring = new SecondOrderDynamics(3.6, 0.38, 0.22, 0);
  const hairSpring = new SecondOrderDynamics(2.6, 0.42, 0.0, 0);
  const quiverYSpring = new SecondOrderDynamics(4.8, 0.48, 0.42, 0);
  const quiverRotSpring = new SecondOrderDynamics(3.8, 0.44, 0.25, 0);
  // Underdamped bowstring pluck (zeta = 0.14 => bold realistic twang!)
  const stringPluckSpring = new SecondOrderDynamics(10.0, 0.14, 0.0, 0);
  const frontRecoilXSpring = new SecondOrderDynamics(5.4, 0.6, 0.45, 0);
  const frontRecoilYSpring = new SecondOrderDynamics(5.0, 0.62, 0.35, 0);
  const aimRaiseSpring = new SecondOrderDynamics(5.2, 0.88, 0.0, 0);
  const kneelSpring = new SecondOrderDynamics(3.4, 0.9, 0.0, 0);

  const output: ArcherPoseOutput = {
    state: 'idle',
    stateTimeSec: 0,
    weaponProfile: 'hunter',
    reloadProgress: 0,
    nockedArrowVisible: true,
    bowFlex: 0,
    stringPluck: 0,
    disruptorPulse: 0,
    tremorValue: 0,
    breathRatio: 0,
    chestScaleY: 1,
    hipOffsetX: 0,
    hipOffsetY: 0,
    torsoPitchRad: 0,
    ponchoSwayRad: 0,
    headPitchRad: 0,
    hatPitchRad: 0,
    hatTipFlexRad: 0,
    hairSwayRad: 0,
    quiverOffsetY: 0,
    quiverRotRad: 0,
    cloakRotRads: new Float32Array(4),
    drawHandBlendMode: 'rest',
    drawHandArcPhase: 0,
    frontArmRecoilX: 0,
    frontArmRecoilY: 0,
    aimRaiseBlend: 0,
    kneelBlend: 0,
  };

  const enterState = (next: ArcherAnimStateId, wp: ArcherWeaponWeightProfile): void => {
    state = next;
    stateTimeSec = 0;
    if (next === 'release') {
      stringPluckSpring.reset(0.42 * Math.min(1.4, wp.bowFlexFactor));
      stringPluckSpring.impulse(-6.8 * wp.recoilKick);
      cloakPhysics.impulse(-4.2 * wp.cloakShock);
      hatLagSpring.impulse(-1.4 * wp.headLagScale);
      hatTipSpring.impulse(-4.5 * wp.cloakShock);
      hairSpring.impulse(-3.4 * wp.cloakShock);
      quiverYSpring.impulse(1.15 * wp.recoilKick);
      quiverRotSpring.impulse(-2.0 * wp.recoilKick);
      frontRecoilXSpring.impulse(-1.75 * wp.recoilKick);
      frontRecoilYSpring.impulse(-1.15 * wp.recoilKick);
      torsoPitchSpring.impulse(3.8 * wp.recoilKick);
    } else if (next === 'reload') {
      reloadDurationSec = wp.reloadSec;
      quiverYSpring.impulse(0.75);
      quiverRotSpring.impulse(1.1);
    } else if (next === 'hurt') {
      cloakPhysics.impulse(-5.4);
      hatLagSpring.impulse(-2.0);
      hatTipSpring.impulse(-5.2);
      hairSpring.impulse(-4.2);
      torsoPitchSpring.impulse(5.8);
    } else if (next === 'disruptor') {
      disruptorPulse = 1.0;
      stringPluckSpring.reset(0.28);
      stringPluckSpring.impulse(-8.5);
      cloakPhysics.impulse(-3.6);
      frontRecoilXSpring.impulse(-1.95);
      frontRecoilYSpring.impulse(0.85);
    }
  };

  const triggerRelease = (): void => {
    pendingRelease = true;
  };

  const triggerHurt = (): void => {
    pendingHurt = true;
  };

  const triggerDisruptor = (): void => {
    pendingDisruptor = true;
  };

  const setDefeat = (defeated: boolean): void => {
    defeatedFlag = defeated;
  };

  const reset = (): void => {
    state = 'idle';
    stateTimeSec = 0;
    totalTimeSec = 0;
    defeatedFlag = false;
    pendingRelease = false;
    pendingHurt = false;
    pendingDisruptor = false;
    disruptorPulse = 0;
    prevTorsoPitch = 0;
    cloakPhysics.reset(0);
    ponchoSpring.reset(0);
    hipXSpring.reset(0);
    hipYSpring.reset(0);
    torsoPitchSpring.reset(0);
    headSpring.reset(0);
    hatLagSpring.reset(0);
    hatTipSpring.reset(0);
    hairSpring.reset(0);
    quiverYSpring.reset(0);
    quiverRotSpring.reset(0);
    stringPluckSpring.reset(0);
    frontRecoilXSpring.reset(0);
    frontRecoilYSpring.reset(0);
    aimRaiseSpring.reset(0);
    kneelSpring.reset(0);
    output.cloakRotRads.fill(0);
  };

  const step = (input: ArcherChoreographyInput, dt: number): ArcherPoseOutput => {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0;
    totalTimeSec += safeDt;
    stateTimeSec += safeDt;

    activeWeapon = input.weaponProfile;
    const wp = ARCHER_WEAPON_PROFILES[activeWeapon];
    const safeDraw = Number.isFinite(input.drawRatio)
      ? Math.max(0, Math.min(1, input.drawRatio))
      : 0;
    const safeAim = Number.isFinite(input.aimAngleRad) ? input.aimAngleRad : 0;
    const safeWind = Number.isFinite(input.windForce) ? input.windForce : 0;

    // 1. Deterministic state transitions
    if (input.stateOverride) {
      if (input.stateOverride !== state || pendingRelease || pendingHurt || pendingDisruptor) {
        pendingRelease = false;
        pendingHurt = false;
        pendingDisruptor = false;
        enterState(input.stateOverride, wp);
      }
    } else if (defeatedFlag || input.isDefeated) {
      if (state !== 'defeat') enterState('defeat', wp);
      pendingRelease = false;
      pendingHurt = false;
      pendingDisruptor = false;
    } else if (pendingHurt) {
      pendingHurt = false;
      enterState('hurt', wp);
    } else if (pendingDisruptor) {
      pendingDisruptor = false;
      enterState('disruptor', wp);
    } else if (pendingRelease) {
      pendingRelease = false;
      enterState('release', wp);
    } else if (state === 'release') {
      // Early draw interrupts follow-through only after initial kick settles; otherwise auto-enter reload
      if (stateTimeSec >= RELEASE_DURATION_SEC) {
        enterState(input.isDrawing && safeDraw > 0.05 ? 'draw' : 'reload', wp);
      }
    } else if (state === 'reload') {
      // Player drawing early seamlessly interrupts reload straight into draw!
      if (input.isDrawing && safeDraw > 0.05) {
        enterState('draw', wp);
      } else if (stateTimeSec >= reloadDurationSec) {
        enterState(input.isFocusActive ? 'focus' : 'idle', wp);
      }
    } else if (state === 'hurt') {
      if (stateTimeSec >= HURT_DURATION_SEC) {
        enterState(input.isDrawing && safeDraw > 0.05 ? 'draw' : 'idle', wp);
      }
    } else if (state === 'disruptor') {
      if (stateTimeSec >= DISRUPTOR_DURATION_SEC) {
        enterState(input.isDrawing && safeDraw > 0.05 ? 'draw' : 'idle', wp);
      }
    } else if (input.isFocusActive) {
      if (state !== 'focus') enterState('focus', wp);
    } else if (input.isDrawing || safeDraw > 0.04) {
      if (state !== 'draw') enterState('draw', wp);
    } else if (state !== 'idle') {
      enterState('idle', wp);
    }

    // 2. Compute per-state targets
    const focusFreeze = state === 'focus' || input.isFocusActive;
    const rawBreath = sampleAsymmetricBreath(totalTimeSec / BREATH_PERIOD_SEC);
    const breath = focusFreeze || state === 'defeat' ? 0 : rawBreath;

    // High-draw organic muscle tremor (drawRatio > 0.85), completely suppressed in Focus!
    let tremor = 0;
    if (
      !focusFreeze &&
      (state === 'draw' || input.stateOverride === 'draw') &&
      safeDraw > 0.85
    ) {
      const intensity = (safeDraw - 0.85) / 0.15;
      const wave =
        Math.sin(totalTimeSec * 31.4) * 0.62 +
        Math.sin(totalTimeSec * 47.1) * 0.38;
      tremor = wave * wp.tremorAmp * intensity;
    }

    let targetHipX = -0.015 + Math.sin(totalTimeSec * 0.9) * 0.014;
    let targetHipY = -0.01 + breath * 0.032;
    // Slight tired slouch in Idle matching master reference silhouette
    let targetTorsoPitch = -0.045 + breath * 0.036;
    let targetHeadPitch = Math.max(-0.34, Math.min(0.4, safeAim * 0.32));
    let targetFrontX = 0;
    let targetFrontY = 0;
    let targetAimRaise = 0;
    let targetKneel = 0;
    let bowFlex = safeDraw * wp.bowFlexFactor;
    let nockedVisible = true;
    let reloadProgress = 0;
    let handMode: ArcherPoseOutput['drawHandBlendMode'] = 'rest';
    let handArcPhase = 0;

    switch (state) {
      case 'idle': {
        bowFlex = 0;
        targetAimRaise = 0;
        targetHeadPitch = -0.08 + Math.max(-0.18, Math.min(0.22, safeAim * 0.22));
        targetFrontY = -0.02 + breath * 0.015;
        handMode = 'rest';
        break;
      }
      case 'draw': {
        const effectiveDraw =
          input.stateOverride === 'draw' && safeDraw <= 0.05 ? 0.85 : safeDraw;
        bowFlex = effectiveDraw * wp.bowFlexFactor;
        targetAimRaise = 1;
        targetHipX = -0.085 * effectiveDraw * (0.72 + wp.crouchDepth * 1.8);
        targetHipY = -wp.crouchDepth * (0.55 + effectiveDraw * 0.75);
        targetTorsoPitch = 0.11 * effectiveDraw * wp.headLagScale;
        targetHeadPitch =
          Math.max(-0.36, Math.min(0.42, safeAim * 0.35)) - 0.06 * effectiveDraw;
        handMode = 'nock';
        break;
      }
      case 'release': {
        const t = Math.min(1, stateTimeSec / RELEASE_DURATION_SEC);
        const kick = Math.sin(t * Math.PI);
        bowFlex = 0;
        nockedVisible = false;
        targetAimRaise = 1;
        targetHipX = -0.125 * wp.recoilKick * (1 - t * 0.55);
        targetHipY = -wp.crouchDepth * 0.95 * kick;
        targetTorsoPitch = 0.24 * wp.recoilKick * (1 - t * 0.4);
        targetFrontX = -0.09 * wp.recoilKick * kick;
        targetFrontY = -0.08 * wp.recoilKick * kick;
        handMode = 'follow_through';
        handArcPhase = t;
        break;
      }
      case 'reload': {
        reloadProgress = Math.max(0, Math.min(1, stateTimeSec / Math.max(0.05, reloadDurationSec)));
        bowFlex = 0;
        nockedVisible = reloadProgress >= 0.48;
        targetAimRaise = 0.35;
        targetHipX = -0.04 * (1 - reloadProgress);
        targetHipY = -0.045 * Math.sin(reloadProgress * Math.PI);
        targetTorsoPitch = 0.055 * Math.sin(reloadProgress * Math.PI);
        handMode = reloadProgress < 0.5 ? 'reload_grab' : 'reload_nock';
        handArcPhase = reloadProgress < 0.5 ? reloadProgress * 2 : (reloadProgress - 0.5) * 2;
        break;
      }
      case 'focus': {
        const effectiveDraw = Math.max(0.45, safeDraw);
        bowFlex = effectiveDraw * wp.bowFlexFactor;
        targetAimRaise = 1;
        targetHipX = -0.065;
        targetHipY = -0.11 - wp.crouchDepth * 0.3;
        targetTorsoPitch = 0.085;
        targetHeadPitch = Math.max(-0.34, Math.min(0.4, safeAim * 0.35)) - 0.09;
        handMode = 'nock';
        break;
      }
      case 'hurt': {
        const t = Math.min(1, stateTimeSec / HURT_DURATION_SEC);
        const snap = Math.sin(t * Math.PI) * (1 - t * 0.28);
        bowFlex = 0;
        targetAimRaise = 0.2;
        targetHipX = -0.16 * snap;
        targetHipY = -0.09 * snap;
        targetTorsoPitch = 0.36 * snap;
        targetHeadPitch = -0.26 * snap;
        targetFrontX = -0.12 * snap;
        targetFrontY = -0.14 * snap;
        handMode = 'rest';
        break;
      }
      case 'disruptor': {
        const t = Math.min(1, stateTimeSec / DISRUPTOR_DURATION_SEC);
        const pulse = Math.max(0, 1 - t);
        disruptorPulse = pulse;
        bowFlex = 0.42 * Math.sin(t * Math.PI * 2) * pulse;
        targetAimRaise = 1;
        targetHipX = 0.05 * pulse;
        targetHipY = -0.065 * pulse;
        targetTorsoPitch = -0.09 * pulse;
        targetFrontX = 0.06 * Math.sin(t * Math.PI * 3) * pulse;
        targetFrontY = 0.04 * Math.sin(t * Math.PI * 2) * pulse;
        handMode = 'nock';
        break;
      }
      case 'defeat': {
        bowFlex = 0;
        nockedVisible = false;
        targetAimRaise = 0;
        targetKneel = 1;
        // True single-knee kneel slump toward the cliff stone
        targetHipX = -0.06;
        targetHipY = -0.5;
        targetTorsoPitch = -0.42;
        targetHeadPitch = -0.34;
        targetFrontX = -0.06;
        targetFrontY = -0.14;
        handMode = 'rest';
        break;
      }
    }

    if (state !== 'disruptor' && disruptorPulse > 0) {
      disruptorPulse = Math.max(0, disruptorPulse - safeDt * 3.8);
    }

    // 3. Step all zero-GC second-order springs
    const hipX = hipXSpring.step(targetHipX, safeDt);
    const hipY = hipYSpring.step(targetHipY, safeDt);
    const torsoPitch = torsoPitchSpring.step(targetTorsoPitch + tremor * 0.45, safeDt);
    const torsoVel = safeDt > 1e-5 ? (torsoPitch - prevTorsoPitch) / safeDt : 0;
    prevTorsoPitch = torsoPitch;

    const headPitch = headSpring.step(targetHeadPitch + tremor * 0.35, safeDt);
    const hatTarget =
      state === 'defeat'
        ? headPitch - 0.14
        : state === 'draw' || focusFreeze
          ? headPitch - 0.08
          : headPitch;
    // Clamp hat relative tilt tightly to head so hat lags cleanly without detaching
    const rawHatPitch = hatLagSpring.step(hatTarget, safeDt);
    const hatDelta = Math.max(-0.16, Math.min(0.16, rawHatPitch - headPitch));
    const hatPitch = headPitch + hatDelta;
    const hatTipFlex = hatTipSpring.step(
      safeWind * 0.18 - torsoVel * 0.06 + Math.sin(totalTimeSec * 2.4) * 0.035,
      safeDt,
    );
    const hairSway = hairSpring.step(
      safeWind * 0.15 - torsoVel * 0.06 + Math.sin(totalTimeSec * 2.8 - 0.6) * 0.04,
      safeDt,
    );
    const ponchoSway = ponchoSpring.step(
      safeWind * 0.06 + breath * 0.025 - torsoVel * 0.03,
      safeDt,
    );
    const quiverY = quiverYSpring.step(breath * 0.014, safeDt);
    const quiverRot = quiverRotSpring.step(safeWind * 0.04 - torsoVel * 0.025, safeDt);
    const stringPluck = stringPluckSpring.step(0, safeDt);
    const frontX = frontRecoilXSpring.step(targetFrontX, safeDt);
    const frontY = frontRecoilYSpring.step(targetFrontY, safeDt);
    const aimRaise = Math.max(0, Math.min(1, aimRaiseSpring.step(targetAimRaise, safeDt)));
    const kneel = Math.max(0, Math.min(1, kneelSpring.step(targetKneel, safeDt)));

    cloakPhysics.step(
      -torsoPitch * 0.45,
      safeWind,
      torsoVel,
      safeDt,
      output.cloakRotRads,
    );

    output.state = state;
    output.stateTimeSec = stateTimeSec;
    output.weaponProfile = activeWeapon;
    output.reloadProgress = reloadProgress;
    output.nockedArrowVisible = nockedVisible;
    output.bowFlex = bowFlex;
    output.stringPluck = stringPluck;
    output.disruptorPulse = disruptorPulse;
    output.tremorValue = tremor;
    output.breathRatio = breath;
    output.chestScaleY = 1.0 + breath * 0.028;
    output.hipOffsetX = hipX;
    output.hipOffsetY = hipY;
    output.torsoPitchRad = torsoPitch;
    output.ponchoSwayRad = ponchoSway;
    output.headPitchRad = headPitch;
    output.hatPitchRad = hatPitch;
    output.hatTipFlexRad = hatTipFlex;
    output.hairSwayRad = hairSway;
    output.quiverOffsetY = quiverY;
    output.quiverRotRad = quiverRot;
    output.drawHandBlendMode = handMode;
    output.drawHandArcPhase = handArcPhase;
    output.frontArmRecoilX = frontX;
    output.frontArmRecoilY = frontY;
    output.aimRaiseBlend = aimRaise;
    output.kneelBlend = kneel;
    return output;
  };

  return {
    triggerRelease,
    triggerHurt,
    triggerDisruptor,
    setDefeat,
    reset,
    step,
    getOutput: () => output,
  };
}
