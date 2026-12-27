export const FOCUS_SLOW_MO_SCALE = 0.22;
export const DEFAULT_FOCUS_MAX_DURATION_SEC = 3.0;
export const DEFAULT_FOCUS_RECHARGE_PER_SEC = 0.45;
export const FOCUS_MIN_ACTIVATION_RATIO = 0.25;
export const PARRY_WINDOW_SEC = 0.28;
export const PARRY_HIT_STOP_SEC = 0.055;
export const PARRY_NEGATIVE_FLASH_FRAMES = 2;
export const PARRY_DISRUPTOR_COOLDOWN_REDUCTION_SEC = 2.0;
export const PARRY_ARROW_REFUND_COUNT = 2;
export const PARRY_DAMAGE_MULTIPLIER = 1.5;
export const LAST_BREATH_FOCUS_BONUS_MULTIPLIER = 1.2;

const BOUNDARY_EPSILON = 1e-9;

export interface ParryThreat {
  threatId: number;
  timeToImpactSec: number;
}

export interface ParryTriggerResult {
  readonly triggered: boolean;
  readonly threatId: number | null;
  readonly isParryShot: boolean;
  readonly damageMultiplier: number;
  readonly hitStopSec: number;
  readonly negativeFlashFrames: number;
  readonly disruptorCooldownReductionSec: number;
  readonly arrowRefundCount: number;
}

export interface FocusAndParryState {
  readonly focusActive: boolean;
  readonly focusRemainingSec: number;
  readonly focusMaxSec: number;
  readonly focusRatio: number;
  readonly recommendedTimeScale: number;
  readonly hitStopRemainingSec: number;
  readonly negativeFlashFramesRemaining: number;
  readonly lastBreathBonusActive: boolean;
}

export interface ParryAndFocusOptions {
  baseFocusMaxSec?: number;
  rechargePerSec?: number;
  parryWindowSec?: number;
}

export interface ParryAndFocusSystem {
  getState(): FocusAndParryState;
  setLastBreathBonus(active: boolean): void;
  beginFocus(): boolean;
  endFocus(): void;
  evaluateParryShot(threats: readonly ParryThreat[]): ParryTriggerResult;
  triggerMicroHitStop(durationSec: number): void;
  refundFocus(seconds: number): number;
  refillFocusFull(): void;
  step(rawDt: number): FocusAndParryState;
  stepRealTime(rawDt: number): FocusAndParryState;
  reset(): void;
}

function assertPositiveFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number, got ${value}.`);
  }
  return value;
}

function assertNonNegativeFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(
      `${name} must be a non-negative finite number, got ${value}.`,
    );
  }
  return value;
}

const NO_PARRY_RESULT: Readonly<ParryTriggerResult> = Object.freeze({
  triggered: false,
  threatId: null,
  isParryShot: false,
  damageMultiplier: 1,
  hitStopSec: 0,
  negativeFlashFrames: 0,
  disruptorCooldownReductionSec: 0,
  arrowRefundCount: 0,
});

export function createParryAndFocusSystem(
  options: ParryAndFocusOptions = {},
): ParryAndFocusSystem {
  const baseFocusMaxSec = assertPositiveFinite(
    options.baseFocusMaxSec ?? DEFAULT_FOCUS_MAX_DURATION_SEC,
    'baseFocusMaxSec',
  );
  const rechargePerSec = assertNonNegativeFinite(
    options.rechargePerSec ?? DEFAULT_FOCUS_RECHARGE_PER_SEC,
    'rechargePerSec',
  );
  const parryWindowSec = assertPositiveFinite(
    options.parryWindowSec ?? PARRY_WINDOW_SEC,
    'parryWindowSec',
  );

  let lastBreathBonusActive = false;
  let focusMaxSec = baseFocusMaxSec;
  let focusRemainingSec = focusMaxSec;
  let focusActive = false;
  let hitStopRemainingSec = 0;
  let negativeFlashFramesRemaining = 0;

  const getState = (): FocusAndParryState => {
    const cleanHitStop =
      hitStopRemainingSec <= BOUNDARY_EPSILON ? 0 : hitStopRemainingSec;
    const cleanFocus =
      focusRemainingSec <= BOUNDARY_EPSILON ? 0 : focusRemainingSec;
    const focusRatio = Math.max(0, Math.min(1, cleanFocus / focusMaxSec));
    const recommendedTimeScale =
      cleanHitStop > 0 ? 0 : focusActive ? FOCUS_SLOW_MO_SCALE : 1.0;

    return {
      focusActive,
      focusRemainingSec: cleanFocus,
      focusMaxSec,
      focusRatio,
      recommendedTimeScale,
      hitStopRemainingSec: cleanHitStop,
      negativeFlashFramesRemaining,
      lastBreathBonusActive,
    };
  };

  const setLastBreathBonus = (active: boolean): void => {
    lastBreathBonusActive = active;
    focusMaxSec = active
      ? baseFocusMaxSec * LAST_BREATH_FOCUS_BONUS_MULTIPLIER
      : baseFocusMaxSec;
    if (focusRemainingSec > focusMaxSec) {
      focusRemainingSec = focusMaxSec;
    }
  };

  const beginFocus = (): boolean => {
    if (focusActive) return true;
    const ratio = focusRemainingSec / focusMaxSec;
    if (ratio >= FOCUS_MIN_ACTIVATION_RATIO - BOUNDARY_EPSILON) {
      focusActive = true;
      return true;
    }
    return false;
  };

  const endFocus = (): void => {
    focusActive = false;
  };

  const evaluateParryShot = (
    threats: readonly ParryThreat[],
  ): ParryTriggerResult => {
    let best: ParryThreat | null = null;

    for (const threat of threats) {
      if (!Number.isFinite(threat.timeToImpactSec)) continue;
      if (
        threat.timeToImpactSec > 0 &&
        threat.timeToImpactSec <= parryWindowSec + BOUNDARY_EPSILON
      ) {
        if (
          !best ||
          threat.timeToImpactSec < best.timeToImpactSec ||
          (threat.timeToImpactSec === best.timeToImpactSec &&
            threat.threatId < best.threatId)
        ) {
          best = threat;
        }
      }
    }

    if (!best) {
      return NO_PARRY_RESULT;
    }

    hitStopRemainingSec = PARRY_HIT_STOP_SEC;
    negativeFlashFramesRemaining = PARRY_NEGATIVE_FLASH_FRAMES;

    return {
      triggered: true,
      threatId: best.threatId,
      isParryShot: true,
      damageMultiplier: PARRY_DAMAGE_MULTIPLIER,
      hitStopSec: PARRY_HIT_STOP_SEC,
      negativeFlashFrames: PARRY_NEGATIVE_FLASH_FRAMES,
      disruptorCooldownReductionSec: PARRY_DISRUPTOR_COOLDOWN_REDUCTION_SEC,
      arrowRefundCount: PARRY_ARROW_REFUND_COUNT,
    };
  };

  const step = (rawDt: number): FocusAndParryState => {
    const dt = assertPositiveFinite(rawDt, 'rawDt');

    if (hitStopRemainingSec > 0) {
      hitStopRemainingSec = Math.max(0, hitStopRemainingSec - dt);
      if (hitStopRemainingSec <= BOUNDARY_EPSILON) {
        hitStopRemainingSec = 0;
      }
    }

    if (negativeFlashFramesRemaining > 0) {
      negativeFlashFramesRemaining = Math.max(
        0,
        negativeFlashFramesRemaining - 1,
      );
    }

    if (hitStopRemainingSec <= 0) {
      if (focusActive) {
        focusRemainingSec = Math.max(0, focusRemainingSec - dt);
        if (focusRemainingSec <= BOUNDARY_EPSILON) {
          focusRemainingSec = 0;
          focusActive = false;
        }
      } else {
        focusRemainingSec = Math.min(
          focusMaxSec,
          focusRemainingSec + rechargePerSec * dt,
        );
      }
    }

    return getState();
  };

  const reset = (): void => {
    lastBreathBonusActive = false;
    focusMaxSec = baseFocusMaxSec;
    focusRemainingSec = focusMaxSec;
    focusActive = false;
    hitStopRemainingSec = 0;
    negativeFlashFramesRemaining = 0;
  };

  const triggerMicroHitStop = (durationSec: number): void => {
    const duration = assertNonNegativeFinite(durationSec, 'durationSec');
    if (duration > hitStopRemainingSec) {
      hitStopRemainingSec = duration;
    }
  };

  const refundFocus = (seconds: number): number => {
    const amount = assertNonNegativeFinite(seconds, 'seconds');
    focusRemainingSec = Math.min(focusMaxSec, focusRemainingSec + amount);
    return focusRemainingSec;
  };

  const refillFocusFull = (): void => {
    focusRemainingSec = focusMaxSec;
  };

  const stepRealTime = (rawDt: number): FocusAndParryState => step(rawDt);

  return {
    getState,
    setLastBreathBonus,
    beginFocus,
    endFocus,
    evaluateParryShot,
    triggerMicroHitStop,
    refundFocus,
    refillFocusFull,
    step,
    stepRealTime,
    reset,
  };
}
