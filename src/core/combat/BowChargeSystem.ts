export const MIN_RELEASE_DRAW_RATIO = 0.25;
export const SWEET_SPOT_ENTRY_RATIO = 0.92;
export const SWEET_SPOT_WINDOW_SEC = 0.55;
export const SWEET_SPOT_COYOTE_SEC = 0.06;
export const SWEET_SPOT_SPEED_MULTIPLIER = 1.12;
export const SWEET_SPOT_CRIT_BONUS = 0.15;
export const OVERDRAW_THRESHOLD_SEC = 3.4;
export const OVERDRAW_SPREAD_DEG_PER_SEC = 3.5;
export const OVERDRAW_MAX_SPREAD_DEG = 14.0;
export const WEAK_RELEASE_SPEED_MULTIPLIER = 0.25;
export const WEAK_RELEASE_DAMAGE_MULTIPLIER = 0.25;

const BOUNDARY_EPSILON = 1e-9;

export type BowChargePhase =
  | 'idle'
  | 'drawing'
  | 'sweet_spot'
  | 'full_hold'
  | 'overdraw';

export type BowReleaseQuality = 'weak' | 'normal' | 'sweet_spot' | 'overdraw';

export interface BowChargeState {
  readonly phase: BowChargePhase;
  readonly isDrawing: boolean;
  readonly fullDrawTimeSec: number;
  readonly drawElapsedSec: number;
  readonly drawRatio: number;
  readonly sweetSpotActive: boolean;
  readonly sweetSpotRemainingSec: number;
  readonly fullHoldElapsedSec: number;
  readonly overdrawElapsedSec: number;
  readonly overdrawSpreadDeg: number;
  readonly tremorAngleRad: number;
  readonly drawFrameIndex: 0 | 1 | 2 | 3;
}

export interface BowReleaseResult {
  readonly quality: BowReleaseQuality;
  readonly drawRatio: number;
  readonly isWeakDrop: boolean;
  readonly speedMultiplier: number;
  readonly damageMultiplier: number;
  readonly bonusCritChance: number;
  readonly aimDeviationRad: number;
  readonly overdrawElapsedSec: number;
}

export interface BowChargeSystem {
  getState(): BowChargeState;
  beginDraw(fullDrawTimeSec: number): void;
  step(dt: number): BowChargeState;
  release(): BowReleaseResult | null;
  cancelDraw(): void;
}

function assertPositiveFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number, got ${value}.`);
  }
  return value;
}

function computeDrawFrameIndex(
  isDrawing: boolean,
  drawRatio: number,
): 0 | 1 | 2 | 3 {
  if (!isDrawing || drawRatio < MIN_RELEASE_DRAW_RATIO) return 0;
  if (drawRatio < 0.6) return 1;
  if (drawRatio < SWEET_SPOT_ENTRY_RATIO) return 2;
  return 3;
}

function computeTremorAngleRad(
  overdrawElapsedSec: number,
  overdrawSpreadDeg: number,
): number {
  if (overdrawElapsedSec <= 0 || overdrawSpreadDeg <= 0) return 0;
  const wave =
    Math.sin(overdrawElapsedSec * 17) * 0.65 +
    Math.sin(overdrawElapsedSec * 29) * 0.35;
  return wave * ((overdrawSpreadDeg * Math.PI) / 180);
}

export function createBowChargeSystem(): BowChargeSystem {
  let isDrawing = false;
  let fullDrawTimeSec = 0;
  let drawElapsedSec = 0;
  let drawRatio = 0;
  let sweetSpotTriggered = false;
  let sweetSpotRemainingSec = 0;
  let sweetSpotExpiredElapsedSec = 0;
  let sweetSpotActive = false;
  let fullHoldElapsedSec = 0;
  let overdrawElapsedSec = 0;
  let overdrawSpreadDeg = 0;
  let tremorAngleRad = 0;
  let phase: BowChargePhase = 'idle';

  const resetInternal = (): void => {
    isDrawing = false;
    fullDrawTimeSec = 0;
    drawElapsedSec = 0;
    drawRatio = 0;
    sweetSpotTriggered = false;
    sweetSpotRemainingSec = 0;
    sweetSpotExpiredElapsedSec = 0;
    sweetSpotActive = false;
    fullHoldElapsedSec = 0;
    overdrawElapsedSec = 0;
    overdrawSpreadDeg = 0;
    tremorAngleRad = 0;
    phase = 'idle';
  };

  const getState = (): BowChargeState => ({
    phase,
    isDrawing,
    fullDrawTimeSec,
    drawElapsedSec,
    drawRatio,
    sweetSpotActive,
    sweetSpotRemainingSec,
    fullHoldElapsedSec,
    overdrawElapsedSec,
    overdrawSpreadDeg,
    tremorAngleRad,
    drawFrameIndex: computeDrawFrameIndex(isDrawing, drawRatio),
  });

  const beginDraw = (nextFullDrawTimeSec: number): void => {
    const validated = assertPositiveFinite(
      nextFullDrawTimeSec,
      'fullDrawTimeSec',
    );
    resetInternal();
    isDrawing = true;
    fullDrawTimeSec = validated;
    phase = 'drawing';
  };

  const step = (dt: number): BowChargeState => {
    const stepDt = assertPositiveFinite(dt, 'dt');
    if (!isDrawing) {
      return getState();
    }

    drawElapsedSec += stepDt;
    drawRatio = Math.min(1, drawElapsedSec / fullDrawTimeSec);

    if (!sweetSpotTriggered && drawRatio >= SWEET_SPOT_ENTRY_RATIO) {
      sweetSpotTriggered = true;
      sweetSpotRemainingSec = SWEET_SPOT_WINDOW_SEC;
      sweetSpotExpiredElapsedSec = 0;
    } else if (sweetSpotTriggered) {
      const prevRemaining = sweetSpotRemainingSec;
      sweetSpotRemainingSec = Math.max(0, sweetSpotRemainingSec - stepDt);
      if (prevRemaining <= BOUNDARY_EPSILON) {
        sweetSpotExpiredElapsedSec += stepDt;
      } else if (sweetSpotRemainingSec <= BOUNDARY_EPSILON) {
        sweetSpotExpiredElapsedSec += Math.max(0, stepDt - prevRemaining);
      }
    }

    sweetSpotActive =
      sweetSpotTriggered && sweetSpotRemainingSec > BOUNDARY_EPSILON;
    if (!sweetSpotActive) {
      sweetSpotRemainingSec = 0;
    }

    if (drawElapsedSec > fullDrawTimeSec) {
      fullHoldElapsedSec = drawElapsedSec - fullDrawTimeSec;
    } else {
      fullHoldElapsedSec = 0;
    }

    const rawOverdraw = fullHoldElapsedSec - OVERDRAW_THRESHOLD_SEC;
    overdrawElapsedSec = rawOverdraw > BOUNDARY_EPSILON ? rawOverdraw : 0;
    overdrawSpreadDeg = Math.min(
      overdrawElapsedSec * OVERDRAW_SPREAD_DEG_PER_SEC,
      OVERDRAW_MAX_SPREAD_DEG,
    );
    tremorAngleRad = computeTremorAngleRad(
      overdrawElapsedSec,
      overdrawSpreadDeg,
    );

    if (overdrawElapsedSec > 0) {
      phase = 'overdraw';
    } else if (sweetSpotActive) {
      phase = 'sweet_spot';
    } else if (drawRatio >= 1) {
      phase = 'full_hold';
    } else {
      phase = 'drawing';
    }

    return getState();
  };

  const release = (): BowReleaseResult | null => {
    if (!isDrawing) {
      return null;
    }

    let result: BowReleaseResult;

    const inSweetSpotCoyote =
      sweetSpotTriggered &&
      sweetSpotExpiredElapsedSec <= SWEET_SPOT_COYOTE_SEC + BOUNDARY_EPSILON;

    if (drawRatio < MIN_RELEASE_DRAW_RATIO) {
      result = {
        quality: 'weak',
        drawRatio,
        isWeakDrop: true,
        speedMultiplier: WEAK_RELEASE_SPEED_MULTIPLIER,
        damageMultiplier: WEAK_RELEASE_DAMAGE_MULTIPLIER,
        bonusCritChance: 0,
        aimDeviationRad: 0,
        overdrawElapsedSec: 0,
      };
    } else if (overdrawElapsedSec > 0) {
      result = {
        quality: 'overdraw',
        drawRatio,
        isWeakDrop: false,
        speedMultiplier: 1.0,
        damageMultiplier: 1.0,
        bonusCritChance: 0,
        aimDeviationRad: tremorAngleRad,
        overdrawElapsedSec,
      };
    } else if (sweetSpotActive || inSweetSpotCoyote) {
      result = {
        quality: 'sweet_spot',
        drawRatio,
        isWeakDrop: false,
        speedMultiplier: SWEET_SPOT_SPEED_MULTIPLIER,
        damageMultiplier: 1.0,
        bonusCritChance: SWEET_SPOT_CRIT_BONUS,
        aimDeviationRad: 0,
        overdrawElapsedSec: 0,
      };
    } else {
      const t = Math.max(0, Math.min(1, (drawRatio - 0.25) / 0.75));
      result = {
        quality: 'normal',
        drawRatio,
        isWeakDrop: false,
        speedMultiplier: 0.45 + 0.55 * t,
        damageMultiplier: 0.5 + 0.5 * t,
        bonusCritChance: 0,
        aimDeviationRad: 0,
        overdrawElapsedSec: 0,
      };
    }

    resetInternal();
    return result;
  };

  const cancelDraw = (): void => {
    resetInternal();
  };

  return {
    getState,
    beginDraw,
    step,
    release,
    cancelDraw,
  };
}
