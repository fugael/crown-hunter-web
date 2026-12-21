import { describe, expect, it } from 'vitest';
import { createCampaignState } from '../../src/core/campaign/CampaignState';
import {
  CURRENT_SAVE_VERSION,
  DEFAULT_SAVE_STORAGE_KEY,
  createDefaultSaveData,
  createMemoryStorageAdapter,
  createSaveManager,
} from '../../src/core/save/SaveManager';

describe('SaveManager — Versioned Persistence, Migration & Corrupt Recovery (F44)', () => {
  it('round-trips full CampaignState + habit metrics + settings cleanly', () => {
    const storage = createMemoryStorageAdapter();
    const saveManager = createSaveManager(storage);

    const campaign = createCampaignState();
    campaign.recordNodeVictory(1);
    campaign.recordNodeVictory(2);
    campaign.equipRelic('tarred_arrowhead');
    campaign.recordNodeDefeat(3); // steals tarred_arrowhead

    const payload = saveManager.fromCampaignState(campaign.exportState(), {
      playerHabitMetrics: { totalShots: 42, headshots: 11, favoriteBowId: 'bone' },
      audioAndDisplaySettings: { locale: 'en', masterVolume: 0.65, muted: true },
    });

    expect(saveManager.save(payload)).toBe(true);
    const loaded = saveManager.load();

    expect(loaded.ok).toBe(true);
    expect(loaded.migrated).toBe(false);
    expect(loaded.recovered).toBe(false);
    expect(loaded.data.saveVersion).toBe(CURRENT_SAVE_VERSION);
    expect(loaded.data.clearedNodeIds).toEqual([1, 2]);
    expect(loaded.data.stolenRelicState).toEqual({
      relicId: 'tarred_arrowhead',
      nodeId: 3,
    });
    expect(loaded.data.playerHabitMetrics.totalShots).toBe(42);
    expect(loaded.data.playerHabitMetrics.favoriteBowId).toBe('bone');
    expect(loaded.data.audioAndDisplaySettings.locale).toBe('en');
    expect(loaded.data.audioAndDisplaySettings.muted).toBe(true);
  });

  it('migrates legacy saveVersion 1 payloads forward to CURRENT_SAVE_VERSION without data loss', () => {
    const storage = createMemoryStorageAdapter();
    const legacyV1 = {
      saveVersion: 1,
      currentAct: 2,
      unlockedNodeIds: [1, 2, 3, 4, 5],
      clearedNodeIds: [1, 2, 3, 4],
      infestedNodeIds: [],
      consecutiveLossesByNode: { '5': 1 },
      stolenRelicState: null,
      unlockedRelicIds: ['tarred_arrowhead', 'cracked_bell_shard'],
      equippedRelicIds: ['tarred_arrowhead'],
      blackFeathers: 2,
      discoveredNotebookEntries: ['node_cleared:1'],
      yarimSesAffinity: 15,
      corruptionLevel: 0.35,
    };
    storage.write(DEFAULT_SAVE_STORAGE_KEY, JSON.stringify(legacyV1));

    const saveManager = createSaveManager(storage);
    const loaded = saveManager.load();

    expect(loaded.ok).toBe(true);
    expect(loaded.migrated).toBe(true);
    expect(loaded.recovered).toBe(false);
    expect(loaded.data.saveVersion).toBe(CURRENT_SAVE_VERSION);
    expect(loaded.data.currentAct).toBe(2);
    expect(loaded.data.blackFeathers).toBe(2);
    expect(loaded.data.upgradedRelicIds).toEqual([]);
    expect(loaded.data.unlockedIronQuiverMode).toBe(false);
  });

  it('recovers gracefully from corrupt JSON or invalid schema and preserves a backup', () => {
    const storage = createMemoryStorageAdapter();
    storage.write(DEFAULT_SAVE_STORAGE_KEY, '{not-valid-json!!!');

    const saveManager = createSaveManager(storage);
    const loaded = saveManager.load();

    expect(loaded.ok).toBe(false);
    expect(loaded.recovered).toBe(true);
    expect(loaded.error).toBeTruthy();
    expect(loaded.data).toEqual(createDefaultSaveData());
    expect(storage.read(`${DEFAULT_SAVE_STORAGE_KEY}:corrupt_backup`)).toBe(
      '{not-valid-json!!!',
    );

    // Subsequent load succeeds cleanly with the recovered default payload
    const nextLoad = saveManager.load();
    expect(nextLoad.ok).toBe(true);
    expect(nextLoad.recovered).toBe(false);
  });
});
