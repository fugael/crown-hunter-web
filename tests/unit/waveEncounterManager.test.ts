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

  it('gates Node 1 4-beat Kishotenketsu waves until 0 crows remain and preserves metadata flags', () => {
    const encounter = config.encounters[0]!;
    const mgr = createWaveEncounterManager(encounter, {
      maxRemainingToAdvanceWave: 0,
    });

    // Beat 1 (Ki): 1 non-hostile carrion crow
    const wave1Spawned: { crowId: string; nonHostile: boolean }[] = [];
    for (let i = 0; i < 30; i++) {
      const next = mgr.step(0.1, wave1Spawned.length);
      for (const cmd of next) {
        wave1Spawned.push({ crowId: cmd.crowId, nonHostile: cmd.nonHostile });
      }
    }
    expect(wave1Spawned).toEqual([{ crowId: 'carrion', nonHostile: true }]);
    expect(mgr.getState(1).allWavesSpawned).toBe(false);

    // Once activeCrowCount drops to 0, Beat 2 (Sho) waits tightened 1.0s breather then spawns 2 carrion
    expect(mgr.step(0.5, 0)).toEqual([]);
    const wave2Spawned: string[] = [];
    for (let i = 0; i < 60; i++) {
      const next = mgr.step(0.1, wave2Spawned.length);
      for (const cmd of next) wave2Spawned.push(cmd.crowId);
    }
    expect(wave2Spawned).toEqual(['carrion', 'carrion']);

    // While 2 crows remain alive, Beat 3 (Ten) must stay strictly GATED!
    const gatedSpawns: string[] = [];
    for (let i = 0; i < 100; i++) {
      const next = mgr.step(0.1, 2);
      for (const cmd of next) gatedSpawns.push(cmd.crowId);
    }
    expect(gatedSpawns).toEqual([]);

    // Beat 3 (Ten): 1 parryShowcase scout after 2.6s breather
    const wave3Spawned: { crowId: string; parryShowcase: boolean }[] = [];
    for (let i = 0; i < 60; i++) {
      const next = mgr.step(0.1, wave3Spawned.length);
      for (const cmd of next) {
        wave3Spawned.push({ crowId: cmd.crowId, parryShowcase: cmd.parryShowcase });
      }
    }
    expect(wave3Spawned).toEqual([{ crowId: 'scout', parryShowcase: true }]);

    // Beat 4 (Ketsu): 2 carrion + 2 scout after 2.8s breather (gate opens at 0)
    const wave4Spawned: string[] = [];
    for (let i = 0; i < 110; i++) {
      const next = mgr.step(0.1, wave4Spawned.length);
      for (const cmd of next) wave4Spawned.push(cmd.crowId);
    }
    expect(wave4Spawned).toEqual(['carrion', 'carrion', 'scout', 'scout']);
    expect(mgr.getState(1).allWavesSpawned).toBe(true);
    expect(mgr.getState(1).isVictory).toBe(false);
    expect(mgr.getState(0).isVictory).toBe(true);

    mgr.reset();
    expect(mgr.getState(0).elapsedSec).toBe(0);
    expect(mgr.getState(0).allWavesSpawned).toBe(false);
  });
});
