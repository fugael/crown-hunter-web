import type {
  CrowId,
  EncounterProfile,
} from '../schemas/gameDataSchemas';

const BOUNDARY_EPSILON = 1e-9;

export interface WaveSpawnCommand {
  readonly crowId: CrowId;
  readonly waveIndex: number;
  readonly spawnIndex: number;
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

export interface WaveEncounterManager {
  getState(activeCrowCount: number): WaveManagerState;
  step(dt: number, activeCrowCount: number): readonly WaveSpawnCommand[];
  reset(): void;
}

interface ScheduledSpawn {
  readonly waveIndex: number;
  readonly spawnIndex: number;
  readonly crowId: CrowId;
  readonly spawnAtSec: number;
}

function assertPositiveFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number, got ${value}.`);
  }
  return value;
}

function buildSchedule(encounter: Readonly<EncounterProfile>): ScheduledSpawn[] {
  const schedule: ScheduledSpawn[] = [];
  let cursorSec = 0;

  for (let w = 0; w < encounter.waves.length; w++) {
    const wave = encounter.waves[w];
    if (!wave) continue;

    cursorSec += wave.delaySec;
    let spawnIndex = 0;

    for (const group of wave.spawns) {
      for (let i = 0; i < group.count; i++) {
        schedule.push({
          waveIndex: w,
          spawnIndex,
          crowId: group.crowId,
          spawnAtSec: cursorSec,
        });
        spawnIndex += 1;
        if (i < group.count - 1 || group.intervalSec > 0) {
          cursorSec += group.intervalSec;
        }
      }
    }
  }

  return schedule;
}

export function createWaveEncounterManager(
  encounter: Readonly<EncounterProfile>,
): WaveEncounterManager {
  const schedule = buildSchedule(encounter);
  const totalWaves = encounter.waves.length;

  let elapsedSec = 0;
  let nextIndex = 0;

  const getCurrentWaveIndex = (): number => {
    if (totalWaves === 0) return 0;
    const next = schedule[nextIndex];
    if (next) return next.waveIndex;
    return totalWaves - 1;
  };

  const getState = (activeCrowCount: number): WaveManagerState => {
    const pendingSpawnsCount = Math.max(0, schedule.length - nextIndex);
    const allWavesSpawned = pendingSpawnsCount === 0;
    return {
      nodeId: encounter.nodeId,
      currentWaveIndex: getCurrentWaveIndex(),
      totalWaves,
      elapsedSec,
      pendingSpawnsCount,
      allWavesSpawned,
      isVictory: allWavesSpawned && activeCrowCount === 0,
    };
  };

  const step = (
    dt: number,
    _activeCrowCount: number,
  ): readonly WaveSpawnCommand[] => {
    void _activeCrowCount;
    const stepDt = assertPositiveFinite(dt, 'dt');
    elapsedSec += stepDt;

    const spawned: WaveSpawnCommand[] = [];
    while (nextIndex < schedule.length) {
      const entry = schedule[nextIndex];
      if (!entry || entry.spawnAtSec > elapsedSec + BOUNDARY_EPSILON) {
        break;
      }
      spawned.push({
        crowId: entry.crowId,
        waveIndex: entry.waveIndex,
        spawnIndex: entry.spawnIndex,
      });
      nextIndex += 1;
    }

    return spawned;
  };

  const reset = (): void => {
    elapsedSec = 0;
    nextIndex = 0;
  };

  return {
    getState,
    step,
    reset,
  };
}
