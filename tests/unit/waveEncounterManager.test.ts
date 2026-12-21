import { describe, expect, it } from 'vitest';
import encountersRaw from '../../src/data/encounters.json';
import { createWaveEncounterManager } from '../../src/core/campaign/WaveEncounterManager';
import { parseEncountersConfig } from '../../src/core/schemas/gameDataSchemas';

describe('WaveEncounterManager & encounters.json', () => {
  const config = parseEncountersConfig(encountersRaw);

  it('loads real src/data/encounters.json (Act I Nodes 1-4) cleanly', () => {
    expect(config.version).toBe(1);
    expect(config.encounters.map((e) => e.nodeId)).toEqual([1, 2, 3, 4]);
    expect(config.encounters[1]!.unlockDisruptor).toBe(true);
    expect(config.encounters[2]!.mirrorHorizontal).toBe(true);
    expect(config.encounters[2]!.unlockBowId).toBe('bone');
    expect(config.encounters[3]!.bossId).toBe('blind_bell');
  });

  it('spawns waves deterministically and signals victory once cleared', () => {
    const encounter = config.encounters[0]!;
    const mgr = createWaveEncounterManager(encounter);

    const wave1 = mgr.step(0.01, 0);
    expect(wave1).toHaveLength(1);
    expect(wave1[0]!.crowId).toBe('carrion');
    expect(mgr.getState(1).isVictory).toBe(false);

    const allSpawned: string[] = wave1.map((c) => c.crowId);
    for (let i = 0; i < 100; i++) {
      const next = mgr.step(0.1, allSpawned.length);
      for (const cmd of next) {
        allSpawned.push(cmd.crowId);
      }
    }

    expect(allSpawned).toEqual([
      'carrion',
      'carrion',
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
