import type { BowId } from '../schemas/gameDataSchemas';

export const FLOCK_MEMORY_WINDOW_SIZE = 30;
export const FLOCK_ADAPTATION_MIN_SAMPLES = 8;
export const HEADSHOT_RATIO_ADAPT_THRESHOLD = 0.45;
export const BONE_BOW_RATIO_ADAPT_THRESHOLD = 0.6;
export const HIGH_ALTITUDE_RATIO_THRESHOLD = 0.65;
export const MAX_FEINT_BONUS = 0.35;
export const MAX_SPEED_ADAPT_BONUS = 0.15;

export type AimAltitudeBand = 'low' | 'mid' | 'high';

export interface ShotMemoryRecord {
  bowId: BowId;
  hit: boolean;
  wasHeadshot: boolean;
  aimAltitudeBand: AimAltitudeBand;
}

export interface FlockAdaptationProfile {
  readonly sampleCount: number;
  readonly adaptationActive: boolean;
  readonly headshotRate: number;
  readonly boneBowRate: number;
  readonly highAltitudeRate: number;
  readonly extraFeintChance: number;
  readonly diveSpeedBonusMultiplier: number;
  readonly preferredAltitudeShift: -1 | 0 | 1;
}

export interface FlockMemorySystem {
  recordShot(record: ShotMemoryRecord): FlockAdaptationProfile;
  getAdaptationProfile(): FlockAdaptationProfile;
  getRecords(): readonly ShotMemoryRecord[];
  reset(): void;
}

export function createFlockMemorySystem(
  windowSize: number = FLOCK_MEMORY_WINDOW_SIZE,
): FlockMemorySystem {
  if (!Number.isInteger(windowSize) || windowSize < 1) {
    throw new Error(
      `windowSize must be an integer >= 1, got ${windowSize}.`,
    );
  }

  const records: ShotMemoryRecord[] = [];

  const getAdaptationProfile = (): FlockAdaptationProfile => {
    const sampleCount = records.length;
    if (sampleCount === 0) {
      return {
        sampleCount: 0,
        adaptationActive: false,
        headshotRate: 0,
        boneBowRate: 0,
        highAltitudeRate: 0,
        extraFeintChance: 0,
        diveSpeedBonusMultiplier: 1.0,
        preferredAltitudeShift: 0,
      };
    }

    let headshots = 0;
    let boneShots = 0;
    let highShots = 0;
    let lowShots = 0;

    for (const r of records) {
      if (r.wasHeadshot) headshots += 1;
      if (r.bowId === 'bone') boneShots += 1;
      if (r.aimAltitudeBand === 'high') highShots += 1;
      if (r.aimAltitudeBand === 'low') lowShots += 1;
    }

    const headshotRate = headshots / sampleCount;
    const boneBowRate = boneShots / sampleCount;
    const highAltitudeRate = highShots / sampleCount;
    const lowAltitudeRate = lowShots / sampleCount;

    if (sampleCount < FLOCK_ADAPTATION_MIN_SAMPLES) {
      return {
        sampleCount,
        adaptationActive: false,
        headshotRate,
        boneBowRate,
        highAltitudeRate,
        extraFeintChance: 0,
        diveSpeedBonusMultiplier: 1.0,
        preferredAltitudeShift: 0,
      };
    }

    let extraFeintChance = 0;
    let diveSpeedBonusMultiplier = 1.0;

    if (headshotRate >= HEADSHOT_RATIO_ADAPT_THRESHOLD) {
      extraFeintChance += 0.2;
    }
    if (boneBowRate >= BONE_BOW_RATIO_ADAPT_THRESHOLD) {
      extraFeintChance += 0.15;
      diveSpeedBonusMultiplier = 1.0 + MAX_SPEED_ADAPT_BONUS;
    }

    extraFeintChance = Math.min(MAX_FEINT_BONUS, extraFeintChance);

    let preferredAltitudeShift: -1 | 0 | 1 = 0;
    if (highAltitudeRate >= HIGH_ALTITUDE_RATIO_THRESHOLD) {
      preferredAltitudeShift = -1;
    } else if (lowAltitudeRate >= HIGH_ALTITUDE_RATIO_THRESHOLD) {
      preferredAltitudeShift = 1;
    }

    return {
      sampleCount,
      adaptationActive: true,
      headshotRate,
      boneBowRate,
      highAltitudeRate,
      extraFeintChance,
      diveSpeedBonusMultiplier,
      preferredAltitudeShift,
    };
  };

  const recordShot = (record: ShotMemoryRecord): FlockAdaptationProfile => {
    records.push({ ...record });
    while (records.length > windowSize) {
      records.shift();
    }
    return getAdaptationProfile();
  };

  const getRecords = (): readonly ShotMemoryRecord[] =>
    records.map((r) => ({ ...r }));

  const reset = (): void => {
    records.length = 0;
  };

  return {
    recordShot,
    getAdaptationProfile,
    getRecords,
    reset,
  };
}
