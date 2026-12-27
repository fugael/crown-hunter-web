import type {
  CrowId,
  EncounterProfile,
} from '../schemas/gameDataSchemas';

export const DEFAULT_MAX_REMAINING_TO_ADVANCE_WAVE = 1;

const BOUNDARY_EPSILON = 1e-9;

export interface WaveSpawnCommand {
  readonly crowId: CrowId;
  readonly waveIndex: number;
  readonly spawnIndex: number;
  readonly nonHostile: boolean;
  readonly parryShowcase: boolean;
}

export interface WaveManagerState {
  readonly nodeId: number;
  readonly currentWaveIndex: number;
  readonly totalWaves: number;
  readonly elapsedSec: number;
  readonly pendingSpawnsCount: number;
  readonly allWavesSpawned: boolean;
  readonly isVictory: boolean;
}

export interface WaveEncounterManagerOptions {
  /**
   * Maximum number of active crows allowed before the next wave begins
   * counting down its breather delay. Defaults to 1 so waves never pile up.
   */
  maxRemainingToAdvanceWave?: number;
}

export interface WaveEncounterManager {
  getState(activeCrowCount: number): WaveManagerState;
  step(dt: number, activeCrowCount: number): readonly WaveSpawnCommand[];
  reset(): void;
}

interface WaveSpawnEntry {
  readonly spawnIndex: number;
  readonly crowId: CrowId;
  readonly offsetSec: number;
}

interface CompiledWave {
  readonly waveIndex: number;
  readonly delaySec: number;
  readonly nonHostile: boolean;
  readonly parryShowcase: boolean;
  readonly entries: readonly WaveSpawnEntry[];
}

function assertPositiveFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number, got ${value}.`);
  }
  return value;
}

function compileWaves(encounter: Readonly<EncounterProfile>): CompiledWave[] {
  const waves: CompiledWave[] = [];

  for (let w = 0; w < encounter.waves.length; w++) {
    const wave = encounter.waves[w];
    if (!wave) continue;

    const entries: WaveSpawnEntry[] = [];
    let cursorSec = 0;
    let spawnIndex = 0;

    for (const group of wave.spawns) {
      for (let i = 0; i < group.count; i++) {
        entries.push({
          spawnIndex,
          crowId: group.crowId,
          offsetSec: cursorSec,
        });
        spawnIndex += 1;
        if (i < group.count - 1 || group.intervalSec > 0) {
          cursorSec += group.intervalSec;
        }
      }
    }

    waves.push({
      waveIndex: w,
      delaySec: wave.delaySec,
      nonHostile: wave.nonHostile === true,
      parryShowcase: wave.parryShowcase === true,
      entries,
    });
  }

  return waves;
}

export function createWaveEncounterManager(
  encounter: Readonly<EncounterProfile>,
  options: WaveEncounterManagerOptions = {},
): WaveEncounterManager {
  const maxRemainingToAdvanceWave =
    options.maxRemainingToAdvanceWave ?? DEFAULT_MAX_REMAINING_TO_ADVANCE_WAVE;
  if (
    !Number.isInteger(maxRemainingToAdvanceWave) ||
    maxRemainingToAdvanceWave < 0
  ) {
    throw new Error(
      `maxRemainingToAdvanceWave must be an integer >= 0, got ${maxRemainingToAdvanceWave}.`,
    );
  }

  const waves = compileWaves(encounter);
  const totalWaves = waves.length;
  const totalSpawnCount = waves.reduce((sum, w) => sum + w.entries.length, 0);

  let elapsedSec = 0;
  let spawnedTotal = 0;
  let activeWaveIndex = 0;
  let nextEntryIndex = 0;
  let waitingForGate = false;
  let allWavesDispatched = false;
  let delayRemainingSec = waves[0]?.delaySec ?? 0;
  let waveElapsedSec = 0;

  const getState = (activeCrowCount: number): WaveManagerState => {
    const pendingSpawnsCount = Math.max(0, totalSpawnCount - spawnedTotal);
    const allWavesSpawned = pendingSpawnsCount === 0;
    const clampedWaveIdx =
      totalWaves === 0 ? 0 : Math.min(activeWaveIndex, totalWaves - 1);

    return {
      nodeId: encounter.nodeId,
      currentWaveIndex: clampedWaveIdx,
      totalWaves,
      elapsedSec,
      pendingSpawnsCount,
      allWavesSpawned,
      isVictory: allWavesSpawned && activeCrowCount === 0,
    };
  };

  const step = (
    dt: number,
    activeCrowCount: number,
  ): readonly WaveSpawnCommand[] => {
    const stepDt = assertPositiveFinite(dt, 'dt');
    elapsedSec += stepDt;

    if (allWavesDispatched || activeWaveIndex >= totalWaves) {
      return [];
    }

    const spawned: WaveSpawnCommand[] = [];
    let remainingDt = stepDt;

    // 1. If waiting on wave gate, keep currentWaveIndex on the active wave until
    //    activeCrowCount <= maxRemainingToAdvanceWave, then advance to the next wave.
    if (waitingForGate) {
      if (activeCrowCount > maxRemainingToAdvanceWave) {
        return [];
      }
      waitingForGate = false;
      activeWaveIndex += 1;
    }

    // 2. Count down wave breather delay before spawning starts
    if (delayRemainingSec > BOUNDARY_EPSILON) {
      if (remainingDt + BOUNDARY_EPSILON < delayRemainingSec) {
        delayRemainingSec = Math.max(0, delayRemainingSec - remainingDt);
        return [];
      }
      remainingDt = Math.max(0, remainingDt - delayRemainingSec);
      delayRemainingSec = 0;
    }

    // 3. Emit entries due in the active wave
    const wave = waves[activeWaveIndex];
    if (!wave) return [];

    waveElapsedSec += remainingDt;

    while (nextEntryIndex < wave.entries.length) {
      const entry = wave.entries[nextEntryIndex];
      if (!entry || entry.offsetSec > waveElapsedSec + BOUNDARY_EPSILON) {
        break;
      }
      spawned.push({
        crowId: entry.crowId,
        waveIndex: wave.waveIndex,
        spawnIndex: entry.spawnIndex,
        nonHostile: wave.nonHostile,
        parryShowcase: wave.parryShowcase,
      });
      nextEntryIndex += 1;
      spawnedTotal += 1;
    }

    // 4. If current wave finished spawning, keep activeWaveIndex on this wave
    //    while the gate is armed for the next wave (only advance when gate opens).
    if (nextEntryIndex >= wave.entries.length) {
      nextEntryIndex = 0;
      waveElapsedSec = 0;
      if (activeWaveIndex + 1 < totalWaves) {
        waitingForGate = true;
        delayRemainingSec = waves[activeWaveIndex + 1]?.delaySec ?? 0;
      } else {
        allWavesDispatched = true;
      }
    }

    return spawned;
  };

  const reset = (): void => {
    elapsedSec = 0;
    spawnedTotal = 0;
    activeWaveIndex = 0;
    nextEntryIndex = 0;
    waitingForGate = false;
    allWavesDispatched = false;
    delayRemainingSec = waves[0]?.delaySec ?? 0;
    waveElapsedSec = 0;
  };

  return {
    getState,
    step,
    reset,
  };
}
