import { describe, expect, it } from 'vitest';
import { createCampaignState } from '../../src/core/campaign/CampaignState';

describe('CampaignState — 12-Node Graph, Loss Aversion & Infestation (F42)', () => {
  it('progresses across 12 nodes, 3 acts, bows, camps, corruption, and unlocks Iron Quiver after Node 12', () => {
    const campaign = createCampaignState();
    expect(campaign.getNodeStatus(1)).toBe('available');
    expect(campaign.getNodeStatus(2)).toBe('locked');
    expect(campaign.getSnapshot().unlockedBowIds).toEqual(['hunter']);
    expect(campaign.getSnapshot().disruptorUnlocked).toBe(false);

    // Clear Node 1 -> unlocks Node 2 (Disruptor)
    campaign.recordNodeVictory(1);
    expect(campaign.getNodeStatus(1)).toBe('cleared');
    expect(campaign.getNodeStatus(2)).toBe('available');
    expect(campaign.getSnapshot().disruptorUnlocked).toBe(true);

    // Clear Node 2 -> unlocks Node 3 (Bone Bow) + tarred_arrowhead
    const v2 = campaign.recordNodeVictory(2);
    expect(v2.unlockedRelicId).toBe('tarred_arrowhead');
    expect(campaign.getSnapshot().unlockedBowIds).toContain('bone');

    // Clear Node 3 -> Camp 1 opens
    const v3 = campaign.recordNodeVictory(3);
    expect(v3.unlockedCampId).toBe(1);
    expect(campaign.getSnapshot().unlockedCampIds).toEqual([1]);

    // Clear remaining nodes 4..12
    for (let nodeId = 4; nodeId <= 12; nodeId++) {
      campaign.recordNodeVictory(nodeId);
    }

    const finalSnap = campaign.getSnapshot();
    expect(finalSnap.currentAct).toBe(3);
    expect(finalSnap.unlockedBowIds).toEqual(['hunter', 'bone', 'willow']);
    expect(finalSnap.unlockedCampIds).toEqual([1, 2, 3]);
    expect(finalSnap.corruptionLevel).toBe(0.75);
    expect(finalSnap.unlockedIronQuiverMode).toBe(true);
    expect(finalSnap.clearedNodeIds).toHaveLength(12);
  });

  it('enforces Double Failure: 1st defeat steals relic (no map pushback), 2nd defeat infests previous node -> Black Feather reward', () => {
    const campaign = createCampaignState();
    campaign.recordNodeVictory(1);
    campaign.recordNodeVictory(2); // unlocks tarred_arrowhead
    expect(campaign.equipRelic('tarred_arrowhead')).toBe(true);
    expect(campaign.getSnapshot().equippedRelicIds).toEqual(['tarred_arrowhead']);

    // 1st defeat on Node 3: steals equipped relic, Node 3 stays available
    const loss1 = campaign.recordNodeDefeat(3);
    expect(loss1.consecutiveLosses).toBe(1);
    expect(loss1.stolenRelicId).toBe('tarred_arrowhead');
    expect(loss1.infestedNodeId).toBeNull();
    expect(campaign.getNodeStatus(3)).toBe('available');
    expect(campaign.getSnapshot().stolenRelicState).toEqual({
      relicId: 'tarred_arrowhead',
      nodeId: 3,
    });
    expect(campaign.getSnapshot().equippedRelicIds).toEqual([]);
    expect(campaign.getSnapshot().discoveredNotebookEntries).toContain(
      'node_defeat_intel:3',
    );

    // 2nd consecutive defeat on Node 3: infests previous cleared node (Node 2)
    const loss2 = campaign.recordNodeDefeat(3);
    expect(loss2.consecutiveLosses).toBe(2);
    expect(loss2.infestedNodeId).toBe(2);
    expect(campaign.getNodeStatus(2)).toBe('infested');

    // Clearing infested Node 2 awards 1 Black Feather!
    const clearInfest = campaign.recordNodeVictory(2);
    expect(clearInfest.wasInfested).toBe(true);
    expect(clearInfest.blackFeathersAwarded).toBe(1);
    expect(campaign.getNodeStatus(2)).toBe('cleared');
    expect(campaign.getSnapshot().blackFeathers).toBe(1);

    // Spend Black Feather to upgrade tarred_arrowhead (+1)
    expect(campaign.upgradeRelic('tarred_arrowhead')).toBe(true);
    expect(campaign.getSnapshot().blackFeathers).toBe(0);
    expect(campaign.getSnapshot().upgradedRelicIds).toContain('tarred_arrowhead');

    // Winning Node 3 recovers the stolen relic back into equipped slots
    const win3 = campaign.recordNodeVictory(3);
    expect(win3.recoveredRelicId).toBe('tarred_arrowhead');
    expect(campaign.getSnapshot().stolenRelicState).toBeNull();
    expect(campaign.getSnapshot().equippedRelicIds).toContain('tarred_arrowhead');

    // Flock adaptation & Camp 2 Peace relic
    expect(campaign.recordFlockAdaptation('high_altitude_shift')).toBe(true);
    expect(campaign.getSnapshot().discoveredNotebookEntries).toContain(
      'flock_adaptation:high_altitude_shift',
    );
    expect(campaign.grantCamp2PeaceRelic()).toBe(true);
    expect(campaign.getSnapshot().unlockedRelicIds).toContain('yarim_ses_feather');
    expect(campaign.getSnapshot().yarimSesAffinity).toBe(25);
  });
});
