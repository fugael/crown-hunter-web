import type { BowId } from '../schemas/gameDataSchemas';
import {
  DEFAULT_RELIC_UPGRADE_COST,
  MAX_EQUIPPED_RELICS,
  type RelicId,
} from './RelicSystem';

export const MAX_IRON_SEALS = 3;
export const IRON_SEAL_BOSS_NODES: readonly number[] = Object.freeze([4, 8, 12]);

export type CampaignAct = 1 | 2 | 3;
export type NodeStatus = 'locked' | 'available' | 'infested' | 'cleared';

export interface CampaignNodeSpec {
  readonly nodeId: number;
  readonly act: CampaignAct;
  readonly bossId?: 'blind_bell' | 'silver_beak' | 'three_eyed_witness';
  readonly unlockBowId?: BowId;
  readonly unlockDisruptor?: boolean;
  readonly rewardRelicId?: string;
  readonly opensCampId?: 1 | 2 | 3;
}

export const CAMPAIGN_NODE_SPECS: readonly CampaignNodeSpec[] = Object.freeze([
  { nodeId: 1, act: 1, unlockBowId: 'hunter' },
  {
    nodeId: 2,
    act: 1,
    unlockDisruptor: true,
    rewardRelicId: 'tarred_arrowhead',
  },
  {
    nodeId: 3,
    act: 1,
    unlockBowId: 'bone',
    rewardRelicId: 'blind_aim_charm',
    opensCampId: 1,
  },
  {
    nodeId: 4,
    act: 1,
    bossId: 'blind_bell',
    rewardRelicId: 'cracked_bell_shard',
  },
  {
    nodeId: 5,
    act: 2,
    unlockBowId: 'willow',
    rewardRelicId: 'feather_cushion',
  },
  {
    nodeId: 6,
    act: 2,
    rewardRelicId: 'three_notched_quiver',
    opensCampId: 2,
  },
  {
    nodeId: 7,
    act: 2,
    rewardRelicId: 'scorched_cloak_cord',
  },
  {
    nodeId: 8,
    act: 2,
    bossId: 'silver_beak',
    rewardRelicId: 'silver_seal_ring',
  },
  { nodeId: 9, act: 3 },
  { nodeId: 10, act: 3, opensCampId: 3 },
  { nodeId: 11, act: 3 },
  { nodeId: 12, act: 3, bossId: 'three_eyed_witness' },
]);

export interface StolenRelicState {
  readonly relicId: string;
  readonly nodeId: number;
}

export interface CampaignSerializableState {
  readonly currentAct: CampaignAct;
  readonly unlockedNodeIds: readonly number[];
  readonly clearedNodeIds: readonly number[];
  readonly infestedNodeIds: readonly number[];
  readonly consecutiveLossesByNode: Readonly<Record<string, number>>;
  readonly stolenRelicState: StolenRelicState | null;
  readonly unlockedRelicIds: readonly string[];
  readonly equippedRelicIds: readonly string[];
  readonly upgradedRelicIds: readonly string[];
  readonly blackFeathers: number;
  readonly discoveredNotebookEntries: readonly string[];
  readonly yarimSesAffinity: number;
  readonly corruptionLevel: number;
  readonly unlockedIronQuiverMode: boolean;
}

export interface CampaignSnapshot extends CampaignSerializableState {
  readonly nodeStatuses: Readonly<Record<number, NodeStatus>>;
  readonly unlockedBowIds: readonly BowId[];
  readonly disruptorUnlocked: boolean;
  readonly unlockedCampIds: readonly (1 | 2 | 3)[];
  readonly ironSealCount: number;
  readonly maxIronSeals: number;
}

export interface NewlyUnlockedDelta {
  readonly disruptor: boolean;
  readonly bows: readonly BowId[];
  readonly relics: readonly RelicId[];
  readonly campIds: readonly (1 | 2 | 3)[];
  readonly ironSealEarned: boolean;
  readonly blackFeathersEarned: number;
}

export interface NodeVictoryResult {
  readonly nodeId: number;
  readonly wasInfested: boolean;
  readonly blackFeathersAwarded: number;
  readonly unlockedNodeId: number | null;
  readonly unlockedRelicId: string | null;
  readonly recoveredRelicId: string | null;
  readonly unlockedCampId: 1 | 2 | 3 | null;
  readonly unlockedIronQuiverMode: boolean;
  readonly newlyUnlocked: NewlyUnlockedDelta;
}

export interface NodeDefeatResult {
  readonly nodeId: number;
  readonly consecutiveLosses: number;
  readonly stolenRelicId: string | null;
  readonly infestedNodeId: number | null;
  readonly addedNotebookEntry: string;
}

export interface CampaignState {
  getSnapshot(): CampaignSnapshot;
  getNodeStatus(nodeId: number): NodeStatus;
  recordNodeVictory(nodeId: number): NodeVictoryResult;
  recordNodeDefeat(nodeId: number): NodeDefeatResult;
  recoverStolenRelic(): string | null;
  recordFlockAdaptation(adaptationKey: string): boolean;
  addNotebookEntry(entryId: string): boolean;
  unlockRelic(relicId: string): boolean;
  equipRelic(relicId: string): boolean;
  unequipRelic(relicId: string): boolean;
  upgradeRelic(relicId: string, cost?: number): boolean;
  adjustYarimSesAffinity(delta: number): number;
  resolveCamp1Choice(choice: 'threat' | 'peace'): {
    choice: 'threat' | 'peace';
    affinityAfter: number;
    notebookEntry: string;
  };
  grantCamp2PeaceRelic(): boolean;
  exportState(): CampaignSerializableState;
}

function assertValidNodeId(nodeId: number): CampaignNodeSpec {
  const spec = CAMPAIGN_NODE_SPECS.find((n) => n.nodeId === nodeId);
  if (!spec) {
    throw new Error(`Invalid campaign nodeId: ${nodeId}. Expected 1..12.`);
  }
  return spec;
}

function computeCorruptionForProgress(
  clearedNodeIds: ReadonlySet<number>,
  currentAct: CampaignAct,
): number {
  if (currentAct === 3 || clearedNodeIds.has(8)) return 0.75;
  if (clearedNodeIds.has(6) || clearedNodeIds.has(7)) return 0.35;
  return 0;
}

export function createDefaultCampaignSerializableState(): CampaignSerializableState {
  return {
    currentAct: 1,
    unlockedNodeIds: [1],
    clearedNodeIds: [],
    infestedNodeIds: [],
    consecutiveLossesByNode: {},
    stolenRelicState: null,
    unlockedRelicIds: [],
    equippedRelicIds: [],
    upgradedRelicIds: [],
    blackFeathers: 0,
    discoveredNotebookEntries: [],
    yarimSesAffinity: 0,
    corruptionLevel: 0,
    unlockedIronQuiverMode: false,
  };
}

export function createCampaignState(
  initial?: Partial<CampaignSerializableState>,
): CampaignState {
  const defaults = createDefaultCampaignSerializableState();
  const merged = { ...defaults, ...initial };

  const unlockedNodes = new Set<number>(
    merged.unlockedNodeIds.length > 0 ? merged.unlockedNodeIds : [1],
  );
  unlockedNodes.add(1);
  const clearedNodes = new Set<number>(merged.clearedNodeIds);
  const infestedNodes = new Set<number>(merged.infestedNodeIds);
  const consecutiveLosses: Record<string, number> = {
    ...merged.consecutiveLossesByNode,
  };
  let stolenRelicState: StolenRelicState | null = merged.stolenRelicState
    ? { ...merged.stolenRelicState }
    : null;

  const unlockedRelics = new Set<string>(merged.unlockedRelicIds);
  const equippedRelics: string[] = [];
  for (const id of merged.equippedRelicIds) {
    if (
      unlockedRelics.has(id) &&
      !equippedRelics.includes(id) &&
      equippedRelics.length < MAX_EQUIPPED_RELICS
    ) {
      equippedRelics.push(id);
    }
  }
  const upgradedRelics = new Set<string>(
    merged.upgradedRelicIds.filter((id) => unlockedRelics.has(id)),
  );
  let blackFeathers = Number.isFinite(merged.blackFeathers)
    ? Math.max(0, Math.floor(merged.blackFeathers))
    : 0;
  const notebookEntries: string[] = [];
  for (const entry of merged.discoveredNotebookEntries) {
    if (!notebookEntries.includes(entry)) notebookEntries.push(entry);
  }
  let yarimSesAffinity = Number.isFinite(merged.yarimSesAffinity)
    ? Math.max(-100, Math.min(100, merged.yarimSesAffinity))
    : 0;
  let currentAct: CampaignAct = merged.currentAct;
  let corruptionLevel = Number.isFinite(merged.corruptionLevel)
    ? Math.max(0, Math.min(1, merged.corruptionLevel))
    : 0;
  let unlockedIronQuiverMode = Boolean(merged.unlockedIronQuiverMode);

  const addNotebookEntry = (entryId: string): boolean => {
    if (!entryId || notebookEntries.includes(entryId)) return false;
    notebookEntries.push(entryId);
    return true;
  };

  const getNodeStatus = (nodeId: number): NodeStatus => {
    assertValidNodeId(nodeId);
    if (infestedNodes.has(nodeId)) return 'infested';
    if (clearedNodes.has(nodeId)) return 'cleared';
    if (unlockedNodes.has(nodeId)) return 'available';
    return 'locked';
  };

  const deriveUnlocks = (): {
    unlockedBowIds: readonly BowId[];
    disruptorUnlocked: boolean;
    unlockedCampIds: readonly (1 | 2 | 3)[];
  } => {
    const bows: BowId[] = ['hunter'];
    let disruptorUnlocked = false;
    const camps: (1 | 2 | 3)[] = [];

    for (const spec of CAMPAIGN_NODE_SPECS) {
      const nodeAccessible = unlockedNodes.has(spec.nodeId) || clearedNodes.has(spec.nodeId);
      const nodeCleared = clearedNodes.has(spec.nodeId);
      if (spec.unlockBowId && nodeAccessible && !bows.includes(spec.unlockBowId)) {
        bows.push(spec.unlockBowId);
      }
      if (spec.unlockDisruptor && nodeAccessible) {
        disruptorUnlocked = true;
      }
      if (spec.opensCampId && nodeCleared && !camps.includes(spec.opensCampId)) {
        camps.push(spec.opensCampId);
      }
    }

    return {
      unlockedBowIds: Object.freeze(bows),
      disruptorUnlocked,
      unlockedCampIds: Object.freeze(camps),
    };
  };

  const recoverStolenRelic = (): string | null => {
    if (!stolenRelicState) return null;
    const relicId = stolenRelicState.relicId;
    stolenRelicState = null;
    unlockedRelics.add(relicId);
    if (
      !equippedRelics.includes(relicId) &&
      equippedRelics.length < MAX_EQUIPPED_RELICS
    ) {
      equippedRelics.push(relicId);
    }
    return relicId;
  };

  const computeIronSealCount = (): number =>
    IRON_SEAL_BOSS_NODES.filter((id) => clearedNodes.has(id)).length;

  const recordNodeVictory = (nodeId: number): NodeVictoryResult => {
    const spec = assertValidNodeId(nodeId);
    const beforeUnlocks = deriveUnlocks();
    const beforeIronSeals = computeIronSealCount();
    const wasInfested = infestedNodes.has(nodeId);
    let blackFeathersAwarded = 0;

    if (wasInfested) {
      infestedNodes.delete(nodeId);
      blackFeathers += 1;
      blackFeathersAwarded = 1;
      addNotebookEntry(`infestation_cleared:${nodeId}`);
    }

    clearedNodes.add(nodeId);
    unlockedNodes.add(nodeId);
    consecutiveLosses[String(nodeId)] = 0;

    let unlockedNodeId: number | null = null;
    if (nodeId < 12) {
      const nextId = nodeId + 1;
      if (!unlockedNodes.has(nextId)) {
        unlockedNodes.add(nextId);
        unlockedNodeId = nextId;
      }
      const nextSpec = assertValidNodeId(nextId);
      if (nextSpec.act > currentAct) {
        currentAct = nextSpec.act;
      }
    }

    let unlockedRelicId: string | null = null;
    if (spec.rewardRelicId && !unlockedRelics.has(spec.rewardRelicId)) {
      unlockedRelics.add(spec.rewardRelicId);
      unlockedRelicId = spec.rewardRelicId;
    }

    let recoveredRelicId: string | null = null;
    if (stolenRelicState && stolenRelicState.nodeId === nodeId) {
      recoveredRelicId = recoverStolenRelic();
    }

    const unlockedCampId = spec.opensCampId ?? null;

    if (nodeId === 12) {
      unlockedIronQuiverMode = true;
    }

    corruptionLevel = computeCorruptionForProgress(clearedNodes, currentAct);
    addNotebookEntry(`node_cleared:${nodeId}`);
    if (nodeId === 4) {
      addNotebookEntry('act1_iron_piece_claimed');
    }

    const afterUnlocks = deriveUnlocks();
    const afterIronSeals = computeIronSealCount();
    const newlyUnlocked: NewlyUnlockedDelta = Object.freeze({
      disruptor: !beforeUnlocks.disruptorUnlocked && afterUnlocks.disruptorUnlocked,
      bows: Object.freeze(
        afterUnlocks.unlockedBowIds.filter(
          (id) => !beforeUnlocks.unlockedBowIds.includes(id),
        ),
      ),
      relics: Object.freeze(
        unlockedRelicId ? [unlockedRelicId as RelicId] : [],
      ),
      campIds: Object.freeze(
        afterUnlocks.unlockedCampIds.filter(
          (id) => !beforeUnlocks.unlockedCampIds.includes(id),
        ),
      ),
      ironSealEarned: afterIronSeals > beforeIronSeals,
      blackFeathersEarned: blackFeathersAwarded,
    });

    return {
      nodeId,
      wasInfested,
      blackFeathersAwarded,
      unlockedNodeId,
      unlockedRelicId,
      recoveredRelicId,
      unlockedCampId,
      unlockedIronQuiverMode,
      newlyUnlocked,
    };
  };

  const recordNodeDefeat = (nodeId: number): NodeDefeatResult => {
    assertValidNodeId(nodeId);
    const key = String(nodeId);
    const nextLosses = (consecutiveLosses[key] ?? 0) + 1;
    consecutiveLosses[key] = nextLosses;

    let stolenRelicId: string | null = null;
    let infestedNodeId: number | null = null;

    if (nextLosses === 1) {
      // 1st defeat: Loss Aversion theft — never pushes the player back on the map.
      if (stolenRelicState === null && equippedRelics.length > 0) {
        const stolen = equippedRelics.pop()!;
        stolenRelicState = { relicId: stolen, nodeId };
        stolenRelicId = stolen;
      }
    } else if (nextLosses >= 2) {
      // 2nd+ consecutive defeat: Flock spills back into the previous cleared node -> ambush for Black Feather!
      const previousCleared = [...clearedNodes]
        .filter((id) => id < nodeId && !infestedNodes.has(id))
        .sort((a, b) => b - a);
      const targetInfest = previousCleared[0];
      if (targetInfest !== undefined) {
        infestedNodes.add(targetInfest);
        infestedNodeId = targetInfest;
      }
    }

    const intelEntry = `node_defeat_intel:${nodeId}`;
    addNotebookEntry(intelEntry);

    return {
      nodeId,
      consecutiveLosses: nextLosses,
      stolenRelicId,
      infestedNodeId,
      addedNotebookEntry: intelEntry,
    };
  };

  const recordFlockAdaptation = (adaptationKey: string): boolean =>
    addNotebookEntry(`flock_adaptation:${adaptationKey}`);

  const unlockRelic = (relicId: string): boolean => {
    if (!relicId || unlockedRelics.has(relicId)) return false;
    unlockedRelics.add(relicId);
    return true;
  };

  const equipRelic = (relicId: string): boolean => {
    if (!unlockedRelics.has(relicId)) return false;
    if (stolenRelicState?.relicId === relicId) return false;
    if (equippedRelics.includes(relicId)) return false;
    if (equippedRelics.length >= MAX_EQUIPPED_RELICS) return false;
    equippedRelics.push(relicId);
    return true;
  };

  const unequipRelic = (relicId: string): boolean => {
    const idx = equippedRelics.indexOf(relicId);
    if (idx === -1) return false;
    equippedRelics.splice(idx, 1);
    return true;
  };

  const upgradeRelic = (
    relicId: string,
    cost = DEFAULT_RELIC_UPGRADE_COST,
  ): boolean => {
    if (!unlockedRelics.has(relicId) || upgradedRelics.has(relicId)) {
      return false;
    }
    if (!Number.isFinite(cost)) {
      return false;
    }
    const safeCost = Math.max(1, Math.floor(cost));
    if (blackFeathers < safeCost) return false;
    blackFeathers -= safeCost;
    upgradedRelics.add(relicId);
    return true;
  };

  const adjustYarimSesAffinity = (delta: number): number => {
    if (!Number.isFinite(delta)) return yarimSesAffinity;
    yarimSesAffinity = Math.max(-100, Math.min(100, yarimSesAffinity + delta));
    return yarimSesAffinity;
  };

  const resolveCamp1Choice = (
    choice: 'threat' | 'peace',
  ): {
    choice: 'threat' | 'peace';
    affinityAfter: number;
    notebookEntry: string;
  } => {
    const alreadyResolved =
      notebookEntries.includes('camp1_peace_three_notches') ||
      notebookEntries.includes('camp1_threat_know_bird');
    if (choice === 'peace') {
      const notebookEntry = 'camp1_peace_three_notches';
      if (alreadyResolved) {
        return { choice, affinityAfter: yarimSesAffinity, notebookEntry };
      }
      const affinityAfter = adjustYarimSesAffinity(15);
      addNotebookEntry(notebookEntry);
      return { choice, affinityAfter, notebookEntry };
    }
    const notebookEntry = 'camp1_threat_know_bird';
    if (alreadyResolved) {
      return { choice, affinityAfter: yarimSesAffinity, notebookEntry };
    }
    const affinityAfter = adjustYarimSesAffinity(-10);
    addNotebookEntry(notebookEntry);
    return { choice, affinityAfter, notebookEntry };
  };

  const grantCamp2PeaceRelic = (): boolean => {
    if (notebookEntries.includes('camp_2_peace_yarim_ses')) {
      return false;
    }
    adjustYarimSesAffinity(25);
    addNotebookEntry('camp_2_peace_yarim_ses');
    return unlockRelic('yarim_ses_feather');
  };

  const exportState = (): CampaignSerializableState => ({
    currentAct,
    unlockedNodeIds: Object.freeze([...unlockedNodes].sort((a, b) => a - b)),
    clearedNodeIds: Object.freeze([...clearedNodes].sort((a, b) => a - b)),
    infestedNodeIds: Object.freeze([...infestedNodes].sort((a, b) => a - b)),
    consecutiveLossesByNode: Object.freeze({ ...consecutiveLosses }),
    stolenRelicState: stolenRelicState ? Object.freeze({ ...stolenRelicState }) : null,
    unlockedRelicIds: Object.freeze([...unlockedRelics]),
    equippedRelicIds: Object.freeze([...equippedRelics]),
    upgradedRelicIds: Object.freeze([...upgradedRelics]),
    blackFeathers,
    discoveredNotebookEntries: Object.freeze([...notebookEntries]),
    yarimSesAffinity,
    corruptionLevel,
    unlockedIronQuiverMode,
  });

  const getSnapshot = (): CampaignSnapshot => {
    const base = exportState();
    const nodeStatuses: Record<number, NodeStatus> = {};
    for (const spec of CAMPAIGN_NODE_SPECS) {
      nodeStatuses[spec.nodeId] = getNodeStatus(spec.nodeId);
    }
    const unlocks = deriveUnlocks();

    return {
      ...base,
      nodeStatuses: Object.freeze(nodeStatuses),
      ...unlocks,
      ironSealCount: computeIronSealCount(),
      maxIronSeals: MAX_IRON_SEALS,
    };
  };

  return {
    getSnapshot,
    getNodeStatus,
    recordNodeVictory,
    recordNodeDefeat,
    recoverStolenRelic,
    recordFlockAdaptation,
    addNotebookEntry,
    unlockRelic,
    equipRelic,
    unequipRelic,
    upgradeRelic,
    adjustYarimSesAffinity,
    resolveCamp1Choice,
    grantCamp2PeaceRelic,
    exportState,
  };
}
