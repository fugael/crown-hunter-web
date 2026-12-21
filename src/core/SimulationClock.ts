export const DEFAULT_FIXED_DT = 1 / 60;
export const DEFAULT_MAX_FRAME_DELTA = 0.25;
export const DEFAULT_MAX_STEPS_PER_FRAME = 5;

const STEP_EPSILON = 1e-12;

export interface SimulationClockOptions {
  fixedDt?: number;
  maxFrameDelta?: number;
  maxStepsPerFrame?: number;
  initialTimeScale?: number;
}

export interface ClockAdvanceResult {
  stepsExecuted: number;
  alpha: number;
  elapsedSimTime: number;
  tickCount: number;
  clampedDeltaSec: number;
  droppedAccumulator: boolean;
}

export interface SimulationClock {
  readonly fixedDt: number;
  getTickCount(): number;
  getElapsedSimTime(): number;
  getAccumulator(): number;
  getAlpha(): number;
  getTimeScale(): number;
  setTimeScale(scale: number): void;
  advance(
    rawDeltaSec: number,
    onStep: (fixedDt: number, tick: number) => void,
  ): ClockAdvanceResult;
  reset(): void;
}

function validatePositiveFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number, got ${value}.`);
  }
  return value;
}

function validateNonNegativeFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(
      `${name} must be a non-negative finite number, got ${value}.`,
    );
  }
  return value;
}

export function createSimulationClock(
  options: SimulationClockOptions = {},
): SimulationClock {
  const fixedDt = validatePositiveFinite(
    options.fixedDt ?? DEFAULT_FIXED_DT,
    'fixedDt',
  );
  const maxFrameDelta = validatePositiveFinite(
    options.maxFrameDelta ?? DEFAULT_MAX_FRAME_DELTA,
    'maxFrameDelta',
  );
  const maxStepsPerFrame = options.maxStepsPerFrame ?? DEFAULT_MAX_STEPS_PER_FRAME;
  if (!Number.isInteger(maxStepsPerFrame) || maxStepsPerFrame < 1) {
    throw new Error(
      `maxStepsPerFrame must be an integer >= 1, got ${maxStepsPerFrame}.`,
    );
  }
  const initialTimeScale = validateNonNegativeFinite(
    options.initialTimeScale ?? 1,
    'initialTimeScale',
  );

  let tickCount = 0;
  let accumulator = 0;
  let timeScale = initialTimeScale;

  const getElapsedSimTime = (): number => tickCount * fixedDt;

  const getAlpha = (): number => {
    const ratio = accumulator / fixedDt;
    if (ratio <= 0) return 0;
    if (ratio >= 1) return 1 - Number.EPSILON;
    return ratio;
  };

  const setTimeScale = (scale: number): void => {
    timeScale = validateNonNegativeFinite(scale, 'timeScale');
  };

  const advance = (
    rawDeltaSec: number,
    onStep: (stepDt: number, tick: number) => void,
  ): ClockAdvanceResult => {
    if (!Number.isFinite(rawDeltaSec)) {
      throw new Error(
        `rawDeltaSec must be a finite number, got ${rawDeltaSec}.`,
      );
    }

    if (rawDeltaSec <= 0) {
      return {
        stepsExecuted: 0,
        alpha: getAlpha(),
        elapsedSimTime: getElapsedSimTime(),
        tickCount,
        clampedDeltaSec: 0,
        droppedAccumulator: false,
      };
    }

    const clampedDeltaSec = Math.min(rawDeltaSec, maxFrameDelta) * timeScale;
    accumulator += clampedDeltaSec;

    let stepsExecuted = 0;
    while (
      accumulator >= fixedDt - STEP_EPSILON &&
      stepsExecuted < maxStepsPerFrame
    ) {
      accumulator = Math.max(0, accumulator - fixedDt);
      tickCount += 1;
      stepsExecuted += 1;
      onStep(fixedDt, tickCount);
    }

    let droppedAccumulator = false;
    if (accumulator >= fixedDt - STEP_EPSILON) {
      accumulator = accumulator % fixedDt;
      if (accumulator >= fixedDt - STEP_EPSILON) {
        accumulator = 0;
      }
      droppedAccumulator = true;
    }

    return {
      stepsExecuted,
      alpha: getAlpha(),
      elapsedSimTime: getElapsedSimTime(),
      tickCount,
      clampedDeltaSec,
      droppedAccumulator,
    };
  };

  const reset = (): void => {
    tickCount = 0;
    accumulator = 0;
    timeScale = initialTimeScale;
  };

  return {
    fixedDt,
    getTickCount: () => tickCount,
    getElapsedSimTime,
    getAccumulator: () => accumulator,
    getAlpha,
    getTimeScale: () => timeScale,
    setTimeScale,
    advance,
    reset,
  };
}
