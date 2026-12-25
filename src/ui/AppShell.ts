import {
  type CampaignSnapshot,
  type CampaignState,
  type NodeDefeatResult,
  type NodeVictoryResult,
  createCampaignState,
} from '../core/campaign/CampaignState';
import {
  type AudioAndDisplaySettings,
  type SaveData,
  type SaveManager,
  type StorageAdapter,
  createSaveManager,
} from '../core/save/SaveManager';

export type AppScreen =
  | 'main_menu'
  | 'cutscene'
  | 'campaign_map'
  | 'camp'
  | 'arena'
  | 'lore_card';

export interface AppShell {
  readonly saveManager: SaveManager;
  getScreen(): AppScreen;
  setScreen(screen: AppScreen): void;
  hasExistingSave(): boolean;
  getCampaignSnapshot(): CampaignSnapshot;
  getSettings(): AudioAndDisplaySettings;
  getCompletedLessons(): readonly string[];
  markLessonCompleted(lessonId: string): boolean;
  resetTutorialLessons(): void;
  getSeenNotebookCount(): number;
  markNotebookSeen(): void;
  hasUnreadNotebookEntries(): boolean;
  startNewExpedition(): CampaignSnapshot;
  continueExpedition(): CampaignSnapshot;
  applySettings(next: AudioAndDisplaySettings): AudioAndDisplaySettings;
  recordArenaVictory(nodeId: number): NodeVictoryResult;
  recordArenaDefeat(nodeId: number): NodeDefeatResult;
  recordMidCombatRelicRecovery(): string | null;
  equipRelic(relicId: string): boolean;
  unequipRelic(relicId: string): boolean;
  upgradeRelic(relicId: string): boolean;
  resolveCamp1Choice(choice: 'threat' | 'peace'): CampaignSnapshot;
  resolveYarimSesChoice(choice: 'peace' | 'hostile'): CampaignSnapshot;
  persist(): boolean;
}

/**
 * Pure, DOM-free campaign & screen coordinator uniting CampaignState + SaveManager (F51).
 * Testable directly in Vitest with MemoryStorageAdapter and mounted in main.ts with BrowserStorageAdapter.
 */
export function createAppShell(adapter: StorageAdapter): AppShell {
  const saveManager = createSaveManager(adapter);
  const initialLoad = saveManager.load();
  let saveData: SaveData = initialLoad.data;
  let hasSave =
    initialLoad.ok &&
    (saveData.clearedNodeIds.length > 0 ||
      saveData.unlockedRelicIds.length > 0 ||
      saveData.discoveredNotebookEntries.length > 0 ||
      saveData.blackFeathers > 0);

  let campaign: CampaignState = createCampaignState({
    currentAct: saveData.currentAct,
    unlockedNodeIds: saveData.unlockedNodeIds,
    clearedNodeIds: saveData.clearedNodeIds,
    infestedNodeIds: saveData.infestedNodeIds,
    consecutiveLossesByNode: saveData.consecutiveLossesByNode,
    stolenRelicState: saveData.stolenRelicState,
    unlockedRelicIds: saveData.unlockedRelicIds,
    equippedRelicIds: saveData.equippedRelicIds,
    upgradedRelicIds: saveData.upgradedRelicIds,
    blackFeathers: saveData.blackFeathers,
    discoveredNotebookEntries: saveData.discoveredNotebookEntries,
    yarimSesAffinity: saveData.yarimSesAffinity,
    corruptionLevel: saveData.corruptionLevel,
    unlockedIronQuiverMode: saveData.unlockedIronQuiverMode,
  });

  let currentScreen: AppScreen = 'main_menu';
  let seenNotebookCount = campaign.getSnapshot().discoveredNotebookEntries.length;

  const persist = (): boolean => {
    saveData = saveManager.fromCampaignState(campaign.exportState(), {
      playerHabitMetrics: saveData.playerHabitMetrics,
      audioAndDisplaySettings: saveData.audioAndDisplaySettings,
      completedLessons: saveData.completedLessons,
    });
    hasSave = true;
    return saveManager.save(saveData);
  };

  const getCompletedLessons = (): readonly string[] => [
    ...saveData.completedLessons,
  ];

  const markLessonCompleted = (lessonId: string): boolean => {
    if (!lessonId || saveData.completedLessons.includes(lessonId)) {
      return false;
    }
    saveData = {
      ...saveData,
      completedLessons: [...saveData.completedLessons, lessonId],
    };
    saveManager.save(saveData);
    return true;
  };

  const resetTutorialLessons = (): void => {
    saveData = {
      ...saveData,
      completedLessons: [],
      audioAndDisplaySettings: {
        ...saveData.audioAndDisplaySettings,
        tutorialsEnabled: true,
      },
    };
    saveManager.save(saveData);
  };

  const startNewExpedition = (): CampaignSnapshot => {
    const keepSettings = { ...saveData.audioAndDisplaySettings };
    const keepIronQuiver = campaign.getSnapshot().unlockedIronQuiverMode;
    campaign = createCampaignState({
      unlockedIronQuiverMode: keepIronQuiver,
    });
    saveData = saveManager.fromCampaignState(campaign.exportState(), {
      audioAndDisplaySettings: keepSettings,
      completedLessons: [],
    });
    seenNotebookCount = 0;
    persist();
    currentScreen = 'cutscene';
    return campaign.getSnapshot();
  };

  const continueExpedition = (): CampaignSnapshot => {
    currentScreen = 'campaign_map';
    return campaign.getSnapshot();
  };

  const applySettings = (
    next: AudioAndDisplaySettings,
  ): AudioAndDisplaySettings => {
    saveData = {
      ...saveData,
      audioAndDisplaySettings: { ...next },
    };
    saveManager.save(saveData);
    return { ...saveData.audioAndDisplaySettings };
  };

  const recordArenaVictory = (nodeId: number): NodeVictoryResult => {
    const result = campaign.recordNodeVictory(nodeId);
    persist();
    currentScreen = 'lore_card';
    return result;
  };

  const recordArenaDefeat = (nodeId: number): NodeDefeatResult => {
    const result = campaign.recordNodeDefeat(nodeId);
    persist();
    return result;
  };

  const recordMidCombatRelicRecovery = (): string | null => {
    const recovered = campaign.recoverStolenRelic();
    if (recovered) {
      persist();
    }
    return recovered;
  };

  const equipRelic = (relicId: string): boolean => {
    const ok = campaign.equipRelic(relicId);
    if (ok) persist();
    return ok;
  };

  const unequipRelic = (relicId: string): boolean => {
    const ok = campaign.unequipRelic(relicId);
    if (ok) persist();
    return ok;
  };

  const upgradeRelic = (relicId: string): boolean => {
    const ok = campaign.upgradeRelic(relicId);
    if (ok) persist();
    return ok;
  };

  const resolveCamp1Choice = (
    choice: 'threat' | 'peace',
  ): CampaignSnapshot => {
    campaign.resolveCamp1Choice(choice);
    persist();
    return campaign.getSnapshot();
  };

  const resolveYarimSesChoice = (
    choice: 'peace' | 'hostile',
  ): CampaignSnapshot => {
    if (choice === 'peace') {
      campaign.grantCamp2PeaceRelic();
    } else {
      campaign.adjustYarimSesAffinity(-20);
      campaign.addNotebookEntry('camp_hostile_yarim_ses');
    }
    persist();
    return campaign.getSnapshot();
  };

  return {
    saveManager,
    getScreen: () => currentScreen,
    setScreen: (screen) => {
      currentScreen = screen;
    },
    hasExistingSave: () => hasSave,
    getCampaignSnapshot: () => campaign.getSnapshot(),
    getSettings: () => ({ ...saveData.audioAndDisplaySettings }),
    getCompletedLessons,
    markLessonCompleted,
    resetTutorialLessons,
    getSeenNotebookCount: () => seenNotebookCount,
    markNotebookSeen: () => {
      seenNotebookCount = campaign.getSnapshot().discoveredNotebookEntries.length;
    },
    hasUnreadNotebookEntries: () =>
      campaign.getSnapshot().discoveredNotebookEntries.length > seenNotebookCount,
    startNewExpedition,
    continueExpedition,
    applySettings,
    recordArenaVictory,
    recordArenaDefeat,
    recordMidCombatRelicRecovery,
    equipRelic,
    unequipRelic,
    upgradeRelic,
    resolveCamp1Choice,
    resolveYarimSesChoice,
    persist,
  };
}
