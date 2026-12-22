import { describe, expect, it } from 'vitest';
import { createCampaignState } from '../../src/core/campaign/CampaignState';
import enLocale from '../../src/data/locales/en.json';
import trLocale from '../../src/data/locales/tr.json';

describe('Paket A-5: Strict Act I Unlock Progression, Truthful Deltas & Map Loadout', () => {
  it('starts a new expedition with Hunter Bow only, Disruptor locked, no camps, and 0/3 Iron Seals', () => {
    const campaign = createCampaignState();
    const snap = campaign.getSnapshot();
    expect(snap.unlockedNodeIds).toEqual([1]);
    expect(snap.unlockedBowIds).toEqual(['hunter']);
    expect(snap.disruptorUnlocked).toBe(false);
    expect(snap.unlockedRelicIds).toEqual([]);
    expect(snap.unlockedCampIds).toEqual([]);
    expect(snap.ironSealCount).toBe(0);
    expect(snap.maxIronSeals).toBe(3);
  });

  it('reports truthful newlyUnlocked deltas step-by-step across Act I Nodes 1-4 and keeps Willow locked until Node 4 clears', () => {
    const campaign = createCampaignState();

    // Node 1 victory -> Disruptor only
    const v1 = campaign.recordNodeVictory(1);
    expect(v1.newlyUnlocked).toEqual({
      disruptor: true,
      bows: [],
      relics: [],
      campIds: [],
      ironSealEarned: false,
      blackFeathersEarned: 0,
    });
    expect(campaign.getSnapshot().unlockedBowIds).not.toContain('willow');

    // Node 2 victory -> Bone Bow + tarred_arrowhead; Camp still locked, Willow still locked
    const v2 = campaign.recordNodeVictory(2);
    expect(v2.newlyUnlocked).toEqual({
      disruptor: false,
      bows: ['bone'],
      relics: ['tarred_arrowhead'],
      campIds: [],
      ironSealEarned: false,
      blackFeathersEarned: 0,
    });
    expect(campaign.getSnapshot().unlockedCampIds).toEqual([]);
    expect(campaign.getSnapshot().unlockedBowIds).not.toContain('willow');

    // Node 3 victory -> blind_aim_charm + Camp 1; Willow still locked
    const v3 = campaign.recordNodeVictory(3);
    expect(v3.newlyUnlocked).toEqual({
      disruptor: false,
      bows: [],
      relics: ['blind_aim_charm'],
      campIds: [1],
      ironSealEarned: false,
      blackFeathersEarned: 0,
    });
    expect(campaign.getSnapshot().unlockedCampIds).toEqual([1]);
    expect(campaign.getSnapshot().unlockedBowIds).not.toContain('willow');

    // Node 4 (Boss I) victory -> Iron Seal 1/3 + cracked_bell_shard + Willow Bow (Act II)
    const v4 = campaign.recordNodeVictory(4);
    expect(v4.newlyUnlocked).toEqual({
      disruptor: false,
      bows: ['willow'],
      relics: ['cracked_bell_shard'],
      campIds: [],
      ironSealEarned: true,
      blackFeathersEarned: 0,
    });
    expect(campaign.getSnapshot().ironSealCount).toBe(1);
    expect(campaign.getSnapshot().unlockedBowIds).toContain('willow');
  });

  it('emits empty newlyUnlocked deltas on repeat victories (no fake duplicate rewards)', () => {
    const campaign = createCampaignState();
    campaign.recordNodeVictory(1);
    campaign.recordNodeVictory(2);
    const repeat2 = campaign.recordNodeVictory(2);
    expect(repeat2.newlyUnlocked).toEqual({
      disruptor: false,
      bows: [],
      relics: [],
      campIds: [],
      ironSealEarned: false,
      blackFeathersEarned: 0,
    });
  });

  it('allows equipping tarred_arrowhead right after Node 2 before Camp 1 opens, and blocks equipping stolen relics', () => {
    const campaign = createCampaignState();
    campaign.recordNodeVictory(1);
    campaign.recordNodeVictory(2);
    expect(campaign.getSnapshot().unlockedCampIds).toEqual([]);
    expect(campaign.equipRelic('tarred_arrowhead')).toBe(true);
    expect(campaign.getSnapshot().equippedRelicIds).toEqual(['tarred_arrowhead']);

    const loss = campaign.recordNodeDefeat(3);
    expect(loss.stolenRelicId).toBe('tarred_arrowhead');
    expect(campaign.equipRelic('tarred_arrowhead')).toBe(false);
    expect(campaign.getSnapshot().equippedRelicIds).toEqual([]);
  });

  it('keeps new Map loadout/seal TR and EN i18n keys in 1:1 parity', () => {
    const tr = trLocale as Record<string, string>;
    const en = enLocale as Record<string, string>;
    for (const key of [
      'map.ironSeals',
      'map.relicLoadoutTitle',
      'map.relicLoadoutEmpty',
      'map.relicLoadoutHint',
      'map.relicStolenShort',
    ]) {
      expect(tr[key], `Missing tr key: ${key}`).toBeTruthy();
      expect(en[key], `Missing en key: ${key}`).toBeTruthy();
    }
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
  });
});
