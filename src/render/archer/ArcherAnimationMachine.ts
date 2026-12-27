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
  // Head tracks 30-35% of aim angle smoothly; hat lags ~75-90ms behind head!
  const headSpring = new SecondOrderDynamics(4.8, 0.78, 0.1, 0);
  const hatLagSpring = new SecondOrderDynamics(2.6, 0.68, -0.05, 0);
  const hatTipSpring = new SecondOrderDynamics(3.2, 0.36, 0.2, 0);
  const hairSpring = new SecondOrderDynamics(2.4, 0.42, 0.0, 0);
  const quiverYSpring = new SecondOrderDynamics(4.5, 0.52, 0.35, 0);
  const quiverRotSpring = new SecondOrderDynamics(3.6, 0.48, 0.2, 0);
  // Underdamped bowstring pluck (zeta = 0.16 => crisp realistic twang!)
  const stringPluckSpring = new SecondOrderDynamics(9.2, 0.16, 0.0, 0);
  const frontRecoilXSpring = new SecondOrderDynamics(5.4, 0.62, 0.4, 0);
  const frontRecoilYSpring = new SecondOrderDynamics(5.0, 0.64, 0.3, 0);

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
  };

  const enterState = (next: ArcherAnimStateId, wp: ArcherWeaponWeightProfile): void => {
    state = next;
    stateTimeSec = 0;
    if (next === 'release') {
      stringPluckSpring.reset(0.28 * Math.min(1.4, wp.bowFlexFactor));
      stringPluckSpring.impulse(-4.8 * wp.recoilKick);
      cloakPhysics.impulse(-2.6 * wp.cloakShock);
      hatLagSpring.impulse(-2.2 * wp.headLagScale);
      hatTipSpring.impulse(-3.4 * wp.cloakShock);
      hairSpring.impulse(-2.4 * wp.cloakShock);
      quiverYSpring.impulse(0.75 * wp.recoilKick);
      quiverRotSpring.impulse(-1.4 * wp.recoilKick);
      frontRecoilXSpring.impulse(-1.15 * wp.recoilKick);
      frontRecoilYSpring.impulse(-0.65 * wp.recoilKick);
      torsoPitchSpring.impulse(2.8 * wp.recoilKick);
    } else if (next === 'reload') {
      reloadDurationSec = wp.reloadSec;
      quiverYSpring.impulse(0.42);
      quiverRotSpring.impulse(0.65);
    } else if (next === 'hurt') {
      cloakPhysics.impulse(-3.4);
      hatLagSpring.impulse(-3.8);
      hatTipSpring.impulse(-4.2);
      hairSpring.impulse(-3.1);
      torsoPitchSpring.impulse(4.4);
    } else if (next === 'disruptor') {
      disruptorPulse = 1.0;
      stringPluckSpring.reset(0.18);
      stringPluckSpring.impulse(-6.2);
      cloakPhysics.impulse(-2.2);
      frontRecoilXSpring.impulse(-1.35);
      frontRecoilYSpring.impulse(0.55);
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

    let targetHipX = -0.02 + Math.sin(totalTimeSec * 0.9) * 0.014;
    let targetHipY = -0.015 + breath * 0.024;
    let targetTorsoPitch = 0.02 + breath * 0.032;
    let targetHeadPitch = Math.max(-0.32, Math.min(0.38, safeAim * 0.32));
    let targetFrontX = 0;
    let targetFrontY = 0;
    let bowFlex = safeDraw * wp.bowFlexFactor;
    let nockedVisible = true;
    let reloadProgress = 0;
    let handMode: ArcherPoseOutput['drawHandBlendMode'] = 'rest';
    let handArcPhase = 0;

    switch (state) {
      case 'idle': {
        bowFlex = 0;
        handMode = 'rest';
        break;
      }
      case 'draw': {
        const effectiveDraw = input.stateOverride === 'draw' && safeDraw <= 0.05 ? 0.78 : safeDraw;
        bowFlex = effectiveDraw * wp.bowFlexFactor;
        targetHipX = -0.075 * effectiveDraw * (0.7 + wp.crouchDepth * 2.2);
        targetHipY = -wp.crouchDepth * (0.55 + effectiveDraw * 0.65);
        targetTorsoPitch = 0.11 * effectiveDraw * wp.headLagScale;
        targetHeadPitch = Math.max(-0.35, Math.min(0.42, safeAim * 0.34)) - 0.06 * effectiveDraw;
        handMode = 'nock';
        break;
      }
      case 'release': {
        const t = Math.min(1, stateTimeSec / RELEASE_DURATION_SEC);
        const kick = Math.sin(t * Math.PI);
        bowFlex = 0;
        nockedVisible = false;
        targetHipX = -0.095 * wp.recoilKick * (1 - t * 0.6);
        targetHipY = -wp.crouchDepth * 0.85 * kick;
        targetTorsoPitch = 0.2 * wp.recoilKick * (1 - t * 0.45);
        targetFrontX = -0.07 * wp.recoilKick * kick;
        targetFrontY = -0.08 * wp.recoilKick * kick;
        handMode = 'follow_through';
        handArcPhase = t;
        break;
      }
      case 'reload': {
        reloadProgress = Math.max(0, Math.min(1, stateTimeSec / Math.max(0.05, reloadDurationSec)));
        bowFlex = 0;
        nockedVisible = reloadProgress >= 0.45;
        targetHipX = -0.03 * (1 - reloadProgress);
        targetHipY = -0.025 * Math.sin(reloadProgress * Math.PI);
        targetTorsoPitch = 0.05 * Math.sin(reloadProgress * Math.PI);
        handMode = reloadProgress < 0.5 ? 'reload_grab' : 'reload_nock';
        handArcPhase = reloadProgress < 0.5 ? reloadProgress * 2 : (reloadProgress - 0.5) * 2;
        break;
      }
      case 'focus': {
        const effectiveDraw = Math.max(0.35, safeDraw);
        bowFlex = effectiveDraw * wp.bowFlexFactor;
        targetHipX = -0.055;
        targetHipY = -0.085 - wp.crouchDepth * 0.3;
        targetTorsoPitch = 0.065;
        targetHeadPitch = Math.max(-0.34, Math.min(0.4, safeAim * 0.35)) - 0.08;
        handMode = 'nock';
        break;
      }
      case 'hurt': {
        const t = Math.min(1, stateTimeSec / HURT_DURATION_SEC);
        const snap = Math.sin(t * Math.PI) * (1 - t * 0.3);
        bowFlex = 0;
        targetHipX = -0.15 * snap;
        targetHipY = -0.08 * snap;
        targetTorsoPitch = 0.34 * snap;
        targetHeadPitch = -0.28 * snap;
        targetFrontX = -0.11 * snap;
        targetFrontY = -0.14 * snap;
        handMode = 'rest';
        break;
      }
      case 'disruptor': {
        const t = Math.min(1, stateTimeSec / DISRUPTOR_DURATION_SEC);
        const pulse = Math.max(0, 1 - t);
        disruptorPulse = pulse;
        bowFlex = 0.28 * Math.sin(t * Math.PI * 2) * pulse;
        targetHipX = -0.06 * pulse;
        targetHipY = -0.045 * pulse;
        targetTorsoPitch = 0.1 * pulse;
        targetFrontX = -0.065 * Math.sin(t * Math.PI * 3) * pulse;
        targetFrontY = 0.04 * Math.sin(t * Math.PI * 2) * pulse;
        handMode = 'nock';
        break;
      }
      case 'defeat': {
        bowFlex = 0;
        nockedVisible = false;
        targetHipX = -0.06;
        targetHipY = -0.26;
        targetTorsoPitch = -0.34;
        targetHeadPitch = -0.44;
        targetFrontX = -0.12;
        targetFrontY = -0.26;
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
        ? headPitch - 0.18
        : state === 'draw' || focusFreeze
          ? headPitch - 0.07
          : headPitch;
    const hatPitch = hatLagSpring.step(hatTarget, safeDt);
    const hatTipFlex = hatTipSpring.step(
      safeWind * 0.12 - torsoVel * 0.045 + Math.sin(totalTimeSec * 2.1) * 0.025,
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
