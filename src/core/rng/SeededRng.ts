export interface SeededRng {
  next(): number;
  nextRange(min: number, max: number): number;
  nextInt(minInclusive: number, maxInclusive: number): number;
  chance(probability: number): boolean;
  pick<T>(items: readonly T[]): T;
  getState(): number;
  clone(): SeededRng;
}

function createMulberry32(initialState: number): SeededRng {
  let state = initialState >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const nextRange = (min: number, max: number): number => {
    if (min > max) {
      throw new Error(`Invalid range: min (${min}) > max (${max}).`);
    }
    return min + next() * (max - min);
  };

  const nextInt = (minInclusive: number, maxInclusive: number): number => {
    if (!Number.isInteger(minInclusive) || !Number.isInteger(maxInclusive)) {
      throw new Error(
        `nextInt bounds must be integers: (${minInclusive}, ${maxInclusive}).`,
      );
    }
    if (minInclusive > maxInclusive) {
      throw new Error(
        `Invalid integer range: min (${minInclusive}) > max (${maxInclusive}).`,
      );
    }
    const span = maxInclusive - minInclusive + 1;
    return minInclusive + Math.floor(next() * span);
  };

  const chance = (probability: number): boolean => {
    if (probability <= 0) return false;
    if (probability >= 1) return true;
    return next() < probability;
  };

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new Error('Cannot pick from an empty array.');
    }
    const index = Math.floor(next() * items.length);
    return items[index] as T;
  };

  const getState = (): number => state >>> 0;

  const clone = (): SeededRng => createMulberry32(state);

  return {
    next,
    nextRange,
    nextInt,
    chance,
    pick,
    getState,
    clone,
  };
}

export function createSeededRng(seed: number): SeededRng {
  return createMulberry32(seed >>> 0);
}

export function createSeededRngFromState(state: number): SeededRng {
  return createMulberry32(state >>> 0);
}
