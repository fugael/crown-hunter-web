import type { SeededRng } from '../rng/SeededRng';

export const DEFAULT_MAX_STEEL_ARROWS = 5;
export const DEFAULT_TWIG_CRAFT_DURATION_SEC = 0.4;
export const TWIG_DAMAGE_MULTIPLIER = 0.5;
export const TWIG_WIND_SENSITIVITY_MULTIPLIER = 1.8;
export const TWIG_WOBBLE_MAX_DEG = 2.0;
export const NORMAL_KILL_ARROW_REFUND = 1;
export const PIN_SHATTER_MAX_ARROW_REFUND = 2;
export const PARRY_ARROW_REFUND = 2;

const BOUNDARY_EPSILON = 1e-9;

export type ArrowMaterial = 'steel' | 'twig';

export interface QuiverOptions {
  maxSteelArrows?: number;
  initialSteelArrows?: number;
  twigCraftDurationSec?: number;
}

export interface QuiverState {
  readonly steelArrows: number;
  readonly maxSteelArrows: number;
  readonly twigReady: boolean;
  readonly isCraftingTwig: boolean;
  readonly twigCraftRemainingSec: number;
  readonly twigCraftDurationSec: number;
  readonly nextShotMaterial: ArrowMaterial | null;
}

export interface ArrowShotSpec {
  readonly material: ArrowMaterial;
  readonly damageMultiplier: number;
  readonly windSensitivityMultiplier: number;
  readonly wobbleMaxDeg: number;
  readonly canPierceArmor: boolean;
  readonly steelSpent: number;
  readonly fullCostPaid: boolean;
}

export interface QuiverSystem {
  getState(): QuiverState;
  canShootNow(): boolean;
  step(dt: number): QuiverState;
  consumeArrowForShot(
    ammoCost?: number,
    forceTwig?: boolean,
  ): ArrowShotSpec | null;
  stealSteelArrow(count?: number): number;
  refundArrows(amount: number): number;
  onNormalKill(): number;
  onPinShatterKill(shatteredEmbeddedCount: number): number;
  onParryHit(): number;
  setCapacity(maxSteelArrows: number, twigCraftDurationSec?: number): void;
  reset(): void;
}

const STEEL_SHOT_SPEC: Readonly<ArrowShotSpec> = Object.freeze({
  material: 'steel',
  damageMultiplier: 1,
  windSensitivityMultiplier: 1,
  wobbleMaxDeg: 0,
  canPierceArmor: true,
  steelSpent: 1,
  fullCostPaid: true,
});

const TWIG_SHOT_SPEC: Readonly<ArrowShotSpec> = Object.freeze({
  material: 'twig',
  damageMultiplier: TWIG_DAMAGE_MULTIPLIER,
  windSensitivityMultiplier: TWIG_WIND_SENSITIVITY_MULTIPLIER,
  wobbleMaxDeg: TWIG_WOBBLE_MAX_DEG,
  canPierceArmor: false,
  steelSpent: 0,
  fullCostPaid: false,
});

function assertPositiveInt(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be an integer >= 1, got ${value}.`);
  }
  return value;
}

function assertNonNegativeInt(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${name} must be an integer >= 0, got ${value}.`);
  }
  return value;
}

function assertPositiveFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number, got ${value}.`);
  }
  return value;
}

export function sampleTwigWobbleRad(
  rng: SeededRng,
  wobbleMaxDeg: number = TWIG_WOBBLE_MAX_DEG,
): number {
  if (!Number.isFinite(wobbleMaxDeg) || wobbleMaxDeg < 0) {
    throw new Error(
      `wobbleMaxDeg must be a non-negative finite number, got ${wobbleMaxDeg}.`,
    );
  }
  return (rng.nextRange(-wobbleMaxDeg, wobbleMaxDeg) * Math.PI) / 180;
}

export function createQuiverSystem(options: QuiverOptions = {}): QuiverSystem {
  let maxSteelArrows = assertPositiveInt(
    options.maxSteelArrows ?? DEFAULT_MAX_STEEL_ARROWS,
    'maxSteelArrows',
  );
  const initialSteel = assertNonNegativeInt(
    options.initialSteelArrows ?? maxSteelArrows,
    'initialSteelArrows',
  );
  if (initialSteel > maxSteelArrows) {
    throw new Error(
      `initialSteelArrows (${initialSteel}) cannot exceed maxSteelArrows (${maxSteelArrows}).`,
    );
  }
  let twigCraftDurationSec = assertPositiveFinite(
    options.twigCraftDurationSec ?? DEFAULT_TWIG_CRAFT_DURATION_SEC,
    'twigCraftDurationSec',
  );

  let steelArrows = initialSteel;
  let twigReady = false;
  let isCraftingTwig = steelArrows === 0;
  let twigCraftRemainingSec = steelArrows === 0 ? twigCraftDurationSec : 0;

  const getNextShotMaterial = (): ArrowMaterial | null => {
    if (steelArrows > 0) return 'steel';
    if (twigReady) return 'twig';
    return null;
  };

  const getState = (): QuiverState => ({
    steelArrows,
    maxSteelArrows,
    twigReady,
    isCraftingTwig,
    twigCraftRemainingSec,
    twigCraftDurationSec,
    nextShotMaterial: getNextShotMaterial(),
  });

  const canShootNow = (): boolean => steelArrows > 0 || twigReady;

  const startTwigCrafting = (): void => {
    twigReady = false;
    isCraftingTwig = true;
    twigCraftRemainingSec = twigCraftDurationSec;
  };

  const step = (dt: number): QuiverState => {
    const stepDt = assertPositiveFinite(dt, 'dt');
    if (steelArrows === 0 && !twigReady && isCraftingTwig) {
      twigCraftRemainingSec = Math.max(0, twigCraftRemainingSec - stepDt);
      if (twigCraftRemainingSec <= BOUNDARY_EPSILON) {
        twigCraftRemainingSec = 0;
        isCraftingTwig = false;
        twigReady = true;
      }
    }
    return getState();
  };

  const consumeArrowForShot = (
    ammoCost: number = 1,
    forceTwig: boolean = false,
  ): ArrowShotSpec | null => {
    if (forceTwig) {
      if (twigReady) {
        startTwigCrafting();
        return TWIG_SHOT_SPEC;
      }
      // If a steel arrow arrived mid-draw while twig was not ready, consume twig only if ready;
      // otherwise allow standard steel fallback only when caller didn't start with twig ready.
      if (steelArrows === 0) return null;
      return TWIG_SHOT_SPEC;
    }
    const cost = Math.max(
      1,
      Math.floor(Number.isFinite(ammoCost) ? ammoCost : 1),
    );
    if (steelArrows > 0) {
      const steelSpent = Math.min(steelArrows, cost);
      const fullCostPaid = steelArrows >= cost;
      steelArrows -= steelSpent;
      if (steelArrows === 0 && !twigReady) {
        startTwigCrafting();
      }
      if (steelSpent === 1 && fullCostPaid) {
        return STEEL_SHOT_SPEC;
      }
      return Object.freeze({
        material: 'steel',
        damageMultiplier: 1,
        windSensitivityMultiplier: 1,
        wobbleMaxDeg: 0,
        canPierceArmor: true,
        steelSpent,
        fullCostPaid,
      });
    }

    if (twigReady) {
      startTwigCrafting();
      return TWIG_SHOT_SPEC;
    }

    return null;
  };

  const stealSteelArrow = (count: number = 1): number => {
    const requested = assertNonNegativeInt(count, 'count');
    if (requested === 0 || steelArrows === 0) return 0;

    const stolen = Math.min(steelArrows, requested);
    steelArrows -= stolen;
    if (steelArrows === 0 && !twigReady && !isCraftingTwig) {
      startTwigCrafting();
    }
    return stolen;
  };

  const refundArrows = (amount: number): number => {
    const validAmount = assertNonNegativeInt(amount, 'amount');
    if (validAmount === 0) return 0;

    const before = steelArrows;
    steelArrows = Math.min(maxSteelArrows, steelArrows + validAmount);
    const added = steelArrows - before;

    if (steelArrows > 0) {
      isCraftingTwig = false;
      twigCraftRemainingSec = 0;
      twigReady = false;
    }

    return added;
  };

  const onNormalKill = (): number => refundArrows(NORMAL_KILL_ARROW_REFUND);

  const onPinShatterKill = (shatteredEmbeddedCount: number): number => {
    const capped = Math.min(
      PIN_SHATTER_MAX_ARROW_REFUND,
      Math.max(0, Math.floor(shatteredEmbeddedCount)),
    );
    return refundArrows(capped);
  };

  const onParryHit = (): number => refundArrows(PARRY_ARROW_REFUND);

  const setCapacity = (
    nextMaxSteelArrows: number,
    nextTwigCraftDurationSec?: number,
  ): void => {
    maxSteelArrows = assertPositiveInt(nextMaxSteelArrows, 'maxSteelArrows');
    if (nextTwigCraftDurationSec !== undefined) {
      twigCraftDurationSec = assertPositiveFinite(
        nextTwigCraftDurationSec,
        'twigCraftDurationSec',
      );
    }
    if (steelArrows > maxSteelArrows) {
      steelArrows = maxSteelArrows;
    }
    if (isCraftingTwig && twigCraftRemainingSec > twigCraftDurationSec) {
      twigCraftRemainingSec = twigCraftDurationSec;
    }
  };

  const reset = (): void => {
    steelArrows = maxSteelArrows;
    twigReady = false;
    isCraftingTwig = false;
    twigCraftRemainingSec = 0;
  };

  return {
    getState,
    canShootNow,
    step,
    consumeArrowForShot,
    stealSteelArrow,
    refundArrows,
    onNormalKill,
    onPinShatterKill,
    onParryHit,
    setCapacity,
    reset,
  };
}
