import type { ArrowMaterial } from './QuiverSystem';

export const DEFAULT_SLOW_PER_ARROW = 0.1;
export const MAX_EMBEDDED_SLOW_RATIO = 0.4;
export const ALTITUDE_SAG_PER_ARROW_M = 0.22;
export const MAX_ALTITUDE_SAG_M = 0.88;
export const EMBEDDED_ANGLE_SEPARATION_RAD = 0.14;

export interface EmbeddedArrowRecord {
  readonly arrowId: number;
  readonly material: ArrowMaterial;
  readonly localOffsetX: number;
  readonly localOffsetY: number;
  readonly impactAngleRad: number;
  readonly visualAngleRad: number;
  readonly embeddedAtSec: number;
}

export interface EmbeddedWeightModifiers {
  readonly arrowCount: number;
  readonly slowRatio: number;
  readonly speedMultiplier: number;
  readonly diveAltitudeSagM: number;
}

export interface EmbedArrowInput {
  targetId: number;
  arrowId: number;
  material: ArrowMaterial;
  localOffsetX: number;
  localOffsetY: number;
  impactAngleRad: number;
  embeddedAtSec: number;
}

export interface EmbeddedArrowOptions {
  slowPerArrow?: number;
  maxSlowRatio?: number;
  altitudeSagPerArrowM?: number;
  maxAltitudeSagM?: number;
}

export interface EmbeddedArrowSystem {
  embedArrow(input: EmbedArrowInput): EmbeddedArrowRecord;
  getArrows(targetId: number): readonly EmbeddedArrowRecord[];
  getCount(targetId: number): number;
  getWeightModifiers(targetId: number): EmbeddedWeightModifiers;
  extractOldestArrow(
    targetId: number,
    currentTimeSec: number,
    minAgeSec: number,
  ): EmbeddedArrowRecord | null;
  consumeAllArrows(targetId: number): readonly EmbeddedArrowRecord[];
  setSlowPerArrow(slowPerArrow: number): void;
  clearTarget(targetId: number): void;
  reset(): void;
}

function assertFinite(value: number, name: string): number {
  if (!Number.isFinite(value)) {
    throw new Error(`${name} must be a finite number, got ${value}.`);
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

function shortestAngularDistanceRad(a: number, b: number): number {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
}

function resolveVisualAngleRad(
  baseAngle: number,
  existing: readonly EmbeddedArrowRecord[],
): number {
  const hasConflict = (candidate: number): boolean => {
    for (const record of existing) {
      if (
        shortestAngularDistanceRad(candidate, record.visualAngleRad) <
        EMBEDDED_ANGLE_SEPARATION_RAD - 1e-9
      ) {
        return true;
      }
    }
    return false;
  };

  if (!hasConflict(baseAngle)) {
    return baseAngle;
  }

  for (let step = 1; step <= 64; step++) {
    const plus = baseAngle + step * EMBEDDED_ANGLE_SEPARATION_RAD;
    if (!hasConflict(plus)) return plus;

    const minus = baseAngle - step * EMBEDDED_ANGLE_SEPARATION_RAD;
    if (!hasConflict(minus)) return minus;
  }

  return baseAngle;
}

export function createEmbeddedArrowSystem(
  options: EmbeddedArrowOptions = {},
): EmbeddedArrowSystem {
  let slowPerArrow = assertNonNegativeFinite(
    options.slowPerArrow ?? DEFAULT_SLOW_PER_ARROW,
    'slowPerArrow',
  );
  const maxSlowRatio = assertNonNegativeFinite(
    options.maxSlowRatio ?? MAX_EMBEDDED_SLOW_RATIO,
    'maxSlowRatio',
  );
  if (maxSlowRatio > 0.9) {
    throw new Error(`maxSlowRatio must be in [0, 0.9], got ${maxSlowRatio}.`);
  }
  const altitudeSagPerArrowM = assertNonNegativeFinite(
    options.altitudeSagPerArrowM ?? ALTITUDE_SAG_PER_ARROW_M,
    'altitudeSagPerArrowM',
  );
  const maxAltitudeSagM = assertNonNegativeFinite(
    options.maxAltitudeSagM ?? MAX_ALTITUDE_SAG_M,
    'maxAltitudeSagM',
  );

  const byTarget = new Map<number, EmbeddedArrowRecord[]>();

  const embedArrow = (input: EmbedArrowInput): EmbeddedArrowRecord => {
    assertFinite(input.localOffsetX, 'localOffsetX');
    assertFinite(input.localOffsetY, 'localOffsetY');
    assertFinite(input.impactAngleRad, 'impactAngleRad');
    assertNonNegativeFinite(input.embeddedAtSec, 'embeddedAtSec');

    let list = byTarget.get(input.targetId);
    if (!list) {
      list = [];
      byTarget.set(input.targetId, list);
    }

    const visualAngleRad = resolveVisualAngleRad(input.impactAngleRad, list);
    const record: EmbeddedArrowRecord = Object.freeze({
      arrowId: input.arrowId,
      material: input.material,
      localOffsetX: input.localOffsetX,
      localOffsetY: input.localOffsetY,
      impactAngleRad: input.impactAngleRad,
      visualAngleRad,
      embeddedAtSec: input.embeddedAtSec,
    });

    list.push(record);
    return record;
  };

  const getArrows = (targetId: number): readonly EmbeddedArrowRecord[] => {
    const list = byTarget.get(targetId);
    return list ? [...list] : [];
  };

  const getCount = (targetId: number): number =>
    byTarget.get(targetId)?.length ?? 0;

  const getWeightModifiers = (targetId: number): EmbeddedWeightModifiers => {
    const arrowCount = getCount(targetId);
    const slowRatio = Math.min(maxSlowRatio, arrowCount * slowPerArrow);
    const diveAltitudeSagM = Math.min(
      maxAltitudeSagM,
      arrowCount * altitudeSagPerArrowM,
    );
    return {
      arrowCount,
      slowRatio,
      speedMultiplier: 1 - slowRatio,
      diveAltitudeSagM,
    };
  };

  const extractOldestArrow = (
    targetId: number,
    currentTimeSec: number,
    minAgeSec: number,
  ): EmbeddedArrowRecord | null => {
    assertFinite(currentTimeSec, 'currentTimeSec');
    assertNonNegativeFinite(minAgeSec, 'minAgeSec');

    const list = byTarget.get(targetId);
    if (!list || list.length === 0) return null;

    const oldest = list[0];
    if (!oldest) return null;
    if (currentTimeSec - oldest.embeddedAtSec < minAgeSec - 1e-9) {
      return null;
    }

    list.shift();
    if (list.length === 0) {
      byTarget.delete(targetId);
    }
    return oldest;
  };

  const consumeAllArrows = (
    targetId: number,
  ): readonly EmbeddedArrowRecord[] => {
    const list = byTarget.get(targetId);
    if (!list || list.length === 0) return [];
    byTarget.delete(targetId);
    return [...list];
  };

  const setSlowPerArrow = (nextSlowPerArrow: number): void => {
    slowPerArrow = assertNonNegativeFinite(nextSlowPerArrow, 'slowPerArrow');
  };

  const clearTarget = (targetId: number): void => {
    byTarget.delete(targetId);
  };

  const reset = (): void => {
    byTarget.clear();
  };

  return {
    embedArrow,
    getArrows,
    getCount,
    getWeightModifiers,
    extractOldestArrow,
    consumeAllArrows,
    setSlowPerArrow,
    clearTarget,
    reset,
  };
}
