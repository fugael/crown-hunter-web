import { describe, expect, it } from 'vitest';
import { createCampaignState } from '../../src/core/campaign/CampaignState';
import enLocale from '../../src/data/locales/en.json';
import trLocale from '../../src/data/locales/tr.json';
import {
  buildVictoryCardModel,
  resolveVictoryCardArt,
} from '../../src/ui/LoreCardUI';

describe('Paket A-6b: Truthful Victory Lore Cards, Distinct Act I Art & Camp 1 Flow', () => {
  it('returns four distinct non-corpse engraving assets for Act I Nodes 1-4', () => {
    const arts = [1, 2, 3, 4].map((nodeId) => resolveVictoryCardArt(nodeId));
    expect(new Set(arts).size).toBe(4);
    for (const art of arts) {
      expect(art).not.toContain('lore-000.png');
    }
    expect(resolveVictoryCardArt(1)).toBe('assets/sprites/platform-000.png');
    expect(resolveVictoryCardArt(2)).toBe('assets/sprites/lore-001.png');
    expect(resolveVictoryCardArt(3)).toBe('assets/sprites/map-000.png');
    expect(resolveVictoryCardArt(4)).toBe('assets/sprites/map.png');
    expect(resolveVictoryCardArt(99)).not.toContain('lore-000.png');
  });

  it('lists only truthful newlyUnlocked rewards at each Act I step (zero fake carryover rewards)', () => {
    const campaign = createCampaignState();

    const m1 = buildVictoryCardModel(campaign.recordNodeVictory(1));
    expect(m1.rewards.map((r) => r.kind)).toEqual(['disruptor']);
    expect(m1.rewards[0]?.tone).toBe('cyan');
    expect(m1.showReplayedNote).toBe(false);

    const m2 = buildVictoryCardModel(campaign.recordNodeVictory(2));
    expect(m2.rewards.map((r) => r.kind)).toEqual(['bow', 'relic']);
    expect(m2.rewards.find((r) => r.kind === 'bow')?.bowId).toBe('bone');
    expect(m2.rewards.find((r) => r.kind === 'relic')?.relicId).toBe(
      'tarred_arrowhead',
    );
    expect(m2.rewards.some((r) => r.kind === 'disruptor')).toBe(false);

    const m3 = buildVictoryCardModel(campaign.recordNodeVictory(3));
    expect(m3.rewards.map((r) => r.kind)).toEqual(['relic', 'camp']);
    expect(m3.rewards.find((r) => r.kind === 'relic')?.relicId).toBe(
      'blind_aim_charm',
    );
    expect(m3.rewards.some((r) => r.kind === 'bow')).toBe(false);

    const m4 = buildVictoryCardModel(campaign.recordNodeVictory(4), {
      ironSealCount: campaign.getSnapshot().ironSealCount,
      maxIronSeals: campaign.getSnapshot().maxIronSeals,
    });
    expect(m4.rewards.map((r) => r.kind)).toEqual([
      'bow',
      'relic',
      'iron_seal',
    ]);
    expect(m4.rewards.find((r) => r.kind === 'bow')?.bowId).toBe('willow');
    expect(m4.rewards.find((r) => r.kind === 'relic')?.relicId).toBe(
      'cracked_bell_shard',
    );
    expect(m4.rewards.find((r) => r.kind === 'iron_seal')?.textParams).toEqual({
      count: 1,
      max: 3,
    });
  });

  it('shows empty rewards + replayedNote on normal replay and Black Feather only on infested clear', () => {
    const campaign = createCampaignState();
    campaign.recordNodeVictory(1);
    campaign.recordNodeVictory(2);

    const normalReplay = buildVictoryCardModel(campaign.recordNodeVictory(2), {
      nextNodeUnlocked: true,
    });
    expect(normalReplay.rewards).toEqual([]);
    expect(normalReplay.showReplayedNote).toBe(true);
    expect(normalReplay.replayedNoteKey).toBe('loreCard.replayedNote');
    expect(normalReplay.primaryAction).toBe('map');

    // Trigger infestation on Node 2 via consecutive defeats on Node 3
    campaign.recordNodeDefeat(3);
    campaign.recordNodeDefeat(3);
    expect(campaign.getSnapshot().infestedNodeIds).toContain(2);

    const infestedReplay = buildVictoryCardModel(campaign.recordNodeVictory(2), {
      nextNodeUnlocked: true,
    });
    expect(infestedReplay.rewards.map((r) => r.kind)).toEqual([
      'black_feathers',
    ]);
    expect(infestedReplay.rewards[0]?.tone).toBe('blood');
    expect(infestedReplay.rewards[0]?.textParams).toEqual({ count: 1 });
    expect(infestedReplay.showReplayedNote).toBe(false);
  });

  it('routes primary CTAs cleanly across D1 -> D2 -> D3 (Camp 1) -> D4 (no wrap) and sandbox preview', () => {
    const campaign = createCampaignState();

    const m1 = buildVictoryCardModel(campaign.recordNodeVictory(1));
    expect(m1.primaryAction).toBe('next');
    expect(m1.showNextNode).toBe(true);
    expect(m1.targetNextNodeId).toBe(2);
    expect(m1.showCamp).toBe(false);

    const m2 = buildVictoryCardModel(campaign.recordNodeVictory(2));
    expect(m2.primaryAction).toBe('map');
    expect(m2.mapButtonKey).toBe('loreCard.returnMapEquipRelic');
    expect(m2.showNextNode).toBe(true);
    expect(m2.targetNextNodeId).toBe(3);
    expect(m2.showCamp).toBe(false);

    const m3 = buildVictoryCardModel(campaign.recordNodeVictory(3));
    expect(m3.primaryAction).toBe('camp');
    expect(m3.showCamp).toBe(true);
    expect(m3.showNextNode).toBe(false);
    expect(m3.campButtonKey).toBe('loreCard.goToCamp1');

    const v4 = campaign.recordNodeVictory(4);
    const m4 = buildVictoryCardModel(v4, { ironSealCount: 1, maxIronSeals: 3 });
    expect(m4.primaryAction).toBe('map');
    expect(m4.showNextNode).toBe(false);
    expect(m4.showCamp).toBe(false);
    expect(m4.targetNextNodeId).toBeNull();

    const sandbox4 = buildVictoryCardModel(v4, { isSandboxPreview: true });
    expect(sandbox4.rewards).toEqual([]);
    expect(sandbox4.showCamp).toBe(false);
    expect(sandbox4.showNextNode).toBe(false);
    expect(sandbox4.targetNextNodeId).toBeNull();
  });

  it('keeps all new LoreCard TR and EN locale keys in 1:1 parity', () => {
    const tr = trLocale as Record<string, string>;
    const en = enLocale as Record<string, string>;
    for (const key of [
      'loreCard.replayedNote',
      'loreCard.unlockCamp1',
      'loreCard.ironSealEarned',
      'loreCard.goToCamp1',
      'loreCard.mapButton',
      'loreCard.returnMapEquipRelic',
      'loreCard.goToNode3',
      'loreCard.act1ReturnMap',
    ]) {
      expect(tr[key], `Missing tr key ${key}`).toBeTruthy();
      expect(en[key], `Missing en key ${key}`).toBeTruthy();
    }
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
  });
});
