import { describe, expect, it } from 'vitest';
import encountersRaw from '../../src/data/encounters.json';
import { createWaveEncounterManager } from '../../src/core/campaign/WaveEncounterManager';
import { parseEncountersConfig } from '../../src/core/schemas/gameDataSchemas';

describe('WaveEncounterManager & encounters.json', () => {
  const config = parseEncountersConfig(encountersRaw);

  it('loads real src/data/encounters.json (Act I Nodes 1-4) with fair token pacing', () => {
    expect(config.version).toBe(1);
    expect(config.encounters.map((e) => e.nodeId)).toEqual([1, 2, 3, 4]);
    // Node 1 is the single-dive learning node (maxActiveTokens === 1)
    expect(config.encounters[0]!.maxActiveTokens).toBe(1);
    expect(config.encounters[1]!.maxActiveTokens).toBe(2);
    expect(config.encounters[2]!.maxActiveTokens).toBe(2);
    expect(config.encounters[3]!.maxActiveTokens).toBe(2);

    expect(config.encounters[1]!.unlockDisruptor).toBe(true);
    expect(config.encounters[2]!.mirrorHorizontal).toBe(true);
    expect(config.encounters[2]!.unlockBowId).toBe('bone');
    expect(config.encounters[3]!.bossId).toBe('blind_bell');
  });

  it('gates Wave 2 until <= 1 crow remains and respects breather pause before victory', () => {
    const encounter = config.encounters[0]!;
    const mgr = createWaveEncounterManager(encounter);

    // Wave 1 spawns 3 carrion crows (0.35s initial delay + 0.55s intervals)
    const wave1Spawned: string[] = [];
    for (let i = 0; i < 30; i++) {
      const next = mgr.step(0.1, wave1Spawned.length);
      for (const cmd of next) {
        wave1Spawned.push(cmd.crowId);
      }
    }
    expect(wave1Spawned).toEqual(['carrion', 'carrion', 'carrion']);
    expect(mgr.getState(3).allWavesSpawned).toBe(false);

    // While 2+ crows remain alive, Wave 2 must remain strictly GATED even after 10 seconds!
    const gatedSpawns: string[] = [];
    for (let i = 0; i < 100; i++) {
      const next = mgr.step(0.1, 2);
      for (const cmd of next) {
        gatedSpawns.push(cmd.crowId);
      }
    }
    expect(gatedSpawns).toEqual([]);

    // Once activeCrowCount drops to 1, Wave 2 waits its 1.1s breather delay then spawns
    const earlyBreather = mgr.step(0.5, 1);
    expect(earlyBreather).toEqual([]);

    const wave2Spawned: string[] = [];
    for (let i = 0; i < 50; i++) {
      const next = mgr.step(0.1, 1 + wave2Spawned.length);
      for (const cmd of next) {
        wave2Spawned.push(cmd.crowId);
      }
    }
    expect(wave2Spawned).toEqual(['carrion', 'carrion', 'carrion', 'scout']);
    expect(mgr.getState(2).allWavesSpawned).toBe(false);

    // Wave 3 spawns after 1.2s breather when <= 1 crow remains
    const wave3Spawned: string[] = [];
    for (let i = 0; i < 60; i++) {
      const next = mgr.step(0.1, 1 + wave3Spawned.length);
      for (const cmd of next) {
        wave3Spawned.push(cmd.crowId);
      }
    }
    expect(wave3Spawned).toEqual([
      'carrion',
      'carrion',
      'carrion',
      'scout',
      'scout',
    ]);
    expect(mgr.getState(1).allWavesSpawned).toBe(true);
    expect(mgr.getState(1).isVictory).toBe(false);
    expect(mgr.getState(0).isVictory).toBe(true);

    mgr.reset();
    expect(mgr.getState(0).elapsedSec).toBe(0);
    expect(mgr.getState(0).allWavesSpawned).toBe(false);
  });
});
