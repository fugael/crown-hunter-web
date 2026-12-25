import type { NodeVictoryResult } from '../core/campaign/CampaignState';
import { type TranslationKey, subscribeLocale, t } from './i18n';

export interface LoreCardCallbacks {
  onReturnMap: () => void;
  onNextNode: (nextNodeId: number) => void;
  onOpenCamp?: () => void;
}

export interface VictoryCardOptions {
  readonly isSandboxPreview?: boolean;
  readonly camp1Unlocked?: boolean;
  readonly nextNodeUnlocked?: boolean;
  readonly ironSealCount?: number;
  readonly maxIronSeals?: number;
}

export type VictoryRewardTone = 'cyan' | 'gold' | 'blood';

export interface VictoryRewardItem {
  readonly kind:
    | 'disruptor'
    | 'bow'
    | 'relic'
    | 'recovered_relic'
    | 'camp'
    | 'iron_seal'
    | 'black_feathers';
  readonly tone: VictoryRewardTone;
  readonly textKey: TranslationKey;
  readonly textParams?: Readonly<Record<string, string | number>>;
  readonly bowId?: string;
  readonly relicId?: string;
}

export interface VictoryCardModel {
  readonly nodeId: number;
  readonly artPath: string;
  readonly bannerKey: TranslationKey;
  readonly storyKey: TranslationKey | null;
  readonly nextHookKey: TranslationKey | null;
  readonly rewards: readonly VictoryRewardItem[];
  readonly showReplayedNote: boolean;
  readonly replayedNoteKey: TranslationKey | null;
  readonly primaryAction: 'map' | 'next' | 'camp';
  readonly mapButtonKey: TranslationKey;
  readonly nextButtonKey: TranslationKey;
  readonly campButtonKey: TranslationKey;
  readonly showNextNode: boolean;
  readonly showCamp: boolean;
  readonly targetNextNodeId: number | null;
}

export interface LoreCardUI {
  showVictory(result: NodeVictoryResult, options?: VictoryCardOptions): void;
  hide(): void;
  isVisible(): boolean;
  dispose(): void;
}

export function resolveVictoryNextHookKey(
  nodeId: number,
): TranslationKey | null {
  switch (nodeId) {
    case 1:
      return 'loreCard.hook.node1';
    case 2:
      return 'loreCard.hook.node2';
    case 3:
      return 'loreCard.hook.node3';
    case 4:
      return 'loreCard.hook.node4';
    default:
      return null;
  }
}

export function resolveVictoryCardArt(nodeId: number): string {
  switch (nodeId) {
    case 1:
      return 'assets/sprites/platform-000.png';
    case 2:
      return 'assets/sprites/lore-001.png';
    case 3:
      return 'assets/sprites/map-000.png';
    case 4:
    default:
      return 'assets/sprites/map.png';
  }
}

export function buildVictoryCardModel(
  result: NodeVictoryResult,
  options: VictoryCardOptions = {},
): VictoryCardModel {
  const isSandboxPreview = options.isSandboxPreview ?? false;
  const maxIronSeals = Math.max(1, Math.floor(options.maxIronSeals ?? 3));
  const ironSealCount = Math.max(
    1,
    Math.min(maxIronSeals, Math.floor(options.ironSealCount ?? 1)),
  );
  const delta = result.newlyUnlocked;

  const rewards: VictoryRewardItem[] = [];
  if (!isSandboxPreview) {
    if (delta.disruptor) {
      rewards.push({
        kind: 'disruptor',
        tone: 'cyan',
        textKey: 'lore.unlockDisruptor',
      });
    }
    for (const bowId of delta.bows) {
      rewards.push({
        kind: 'bow',
        tone: 'gold',
        textKey: 'lore.unlockBow',
        bowId,
      });
    }
    for (const relicId of delta.relics) {
      rewards.push({
        kind: 'relic',
        tone: 'gold',
        textKey: 'lore.unlockRelic',
        relicId,
      });
    }
    if (result.recoveredRelicId) {
      rewards.push({
        kind: 'recovered_relic',
        tone: 'gold',
        textKey: 'lore.recoveredRelic',
        relicId: result.recoveredRelicId,
      });
    }
    if (delta.campIds.includes(1)) {
      rewards.push({
        kind: 'camp',
        tone: 'gold',
        textKey: 'loreCard.unlockCamp1',
      });
    }
    if (delta.ironSealEarned) {
      rewards.push({
        kind: 'iron_seal',
        tone: 'gold',
        textKey: 'loreCard.ironSealEarned',
        textParams: { count: ironSealCount, max: maxIronSeals },
      });
    }
    if (delta.blackFeathersEarned > 0) {
      rewards.push({
        kind: 'black_feathers',
        tone: 'blood',
        textKey: 'lore.blackFeatherEarned',
        textParams: { count: delta.blackFeathersEarned },
      });
    }
  }

  const showReplayedNote = !isSandboxPreview && rewards.length === 0;
  const storyKey =
    result.nodeId >= 1 && result.nodeId <= 4
      ? (`lore.node${result.nodeId}.story` as TranslationKey)
      : null;

  const isNode4OrEnd = result.nodeId === 4 || result.nodeId >= 12;
  const shouldRouteToCamp1 =
    !isSandboxPreview &&
    result.nodeId === 3 &&
    (delta.campIds.includes(1) || Boolean(options.camp1Unlocked));

  let primaryAction: 'map' | 'next' | 'camp';
  let mapButtonKey: TranslationKey;
  let nextButtonKey: TranslationKey = 'lore.nextNode';
  const campButtonKey: TranslationKey = 'loreCard.goToCamp1';
  let showNextNode: boolean;
  let showCamp = false;
  let targetNextNodeId: number | null = null;

  if (isSandboxPreview) {
    primaryAction = 'map';
    mapButtonKey = 'loreCard.mapButton';
    showNextNode = result.nodeId < 4;
    targetNextNodeId = showNextNode ? result.nodeId + 1 : null;
  } else if (isNode4OrEnd) {
    primaryAction = 'map';
    mapButtonKey = 'loreCard.act1ReturnMap';
    showNextNode = false;
    showCamp = false;
  } else if (shouldRouteToCamp1) {
    primaryAction = 'camp';
    mapButtonKey = 'loreCard.mapButton';
    showCamp = true;
    showNextNode = false;
  } else if (result.nodeId === 2 && delta.relics.length > 0) {
    primaryAction = 'map';
    mapButtonKey = 'loreCard.returnMapEquipRelic';
    nextButtonKey = 'loreCard.goToNode3';
    showNextNode = true;
    targetNextNodeId = 3;
  } else if (result.nodeId === 1 && delta.disruptor) {
    primaryAction = 'next';
    mapButtonKey = 'loreCard.mapButton';
    nextButtonKey = 'lore.nextNode';
    showNextNode = true;
    targetNextNodeId = 2;
  } else {
    primaryAction = 'map';
    mapButtonKey = 'loreCard.mapButton';
    const canAdvance = result.nodeId < 4 && Boolean(options.nextNodeUnlocked);
    showNextNode = canAdvance;
    targetNextNodeId = canAdvance ? result.nodeId + 1 : null;
    nextButtonKey =
      targetNextNodeId === 3 ? 'loreCard.goToNode3' : 'lore.nextNode';
  }

  return {
    nodeId: result.nodeId,
    artPath: resolveVictoryCardArt(result.nodeId),
    bannerKey: result.nodeId === 4 ? 'c02.act1Complete' : 'lore.victoryBanner',
    storyKey,
    nextHookKey: resolveVictoryNextHookKey(result.nodeId),
    rewards,
    showReplayedNote,
    replayedNoteKey: showReplayedNote ? 'loreCard.replayedNote' : null,
    primaryAction,
    mapButtonKey,
    nextButtonKey,
    campButtonKey,
    showNextNode,
    showCamp,
    targetNextNodeId,
  };
}

function formatRewardText(item: VictoryRewardItem): string {
  if (item.kind === 'bow' && item.bowId) {
    return t(item.textKey, {
      bow: t(`bow.${item.bowId}` as TranslationKey),
    });
  }
  if (
    (item.kind === 'relic' || item.kind === 'recovered_relic') &&
    item.relicId
  ) {
    return t(item.textKey, {
      relic: t(`relic.${item.relicId}.name` as TranslationKey),
    });
  }
  return item.textParams ? t(item.textKey, item.textParams) : t(item.textKey);
}

export function createLoreCardUI(
  container: HTMLElement,
  callbacks: LoreCardCallbacks,
): LoreCardUI {
  const backdrop = document.createElement('div');
  backdrop.className = 'ch-modal-backdrop';
  backdrop.hidden = true;

  const card = document.createElement('section');
  card.className = 'ch-modal-card ch-lore-card';

  const bannerEl = document.createElement('div');
  bannerEl.className = 'ch-lore-banner';

  const artImg = document.createElement('img');
  artImg.className = 'ch-lore-art';
  const baseUrl = import.meta.env.BASE_URL || '/';
  artImg.src = `${baseUrl}${resolveVictoryCardArt(1)}`;
  artImg.alt = '';

  const nodeTitleEl = document.createElement('h2');
  nodeTitleEl.className = 'ch-modal-title';

  const storyEl = document.createElement('p');
  storyEl.className = 'ch-outcome-detail';
  storyEl.style.margin = '0 auto 0.65rem';

  const rewardsList = document.createElement('ul');
  rewardsList.className = 'ch-lore-rewards';

  const replayedNoteEl = document.createElement('p');
  replayedNoteEl.className = 'ch-lore-replayed-note';
  replayedNoteEl.hidden = true;

  const nextHookEl = document.createElement('p');
  nextHookEl.className = 'ch-lore-next-hook';
  nextHookEl.hidden = true;

  const actions = document.createElement('div');
  actions.className = 'ch-modal-footer';

  const mapBtn = document.createElement('button');
  mapBtn.type = 'button';
  mapBtn.className = 'ch-btn ch-lore-cta';
  mapBtn.addEventListener('click', () => {
    hide();
    callbacks.onReturnMap();
  });

  const campBtn = document.createElement('button');
  campBtn.type = 'button';
  campBtn.className = 'ch-btn ch-lore-cta';
  campBtn.hidden = true;
  campBtn.addEventListener('click', () => {
    hide();
    if (callbacks.onOpenCamp) {
      callbacks.onOpenCamp();
    } else {
      callbacks.onReturnMap();
    }
  });

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'ch-btn ch-lore-cta';
  nextBtn.addEventListener('click', () => {
    const target = currentModel?.targetNextNodeId ?? null;
    if (target === null) return;
    hide();
    callbacks.onNextNode(target);
  });

  actions.append(mapBtn, campBtn, nextBtn);
  card.append(
    bannerEl,
    artImg,
    nodeTitleEl,
    storyEl,
    rewardsList,
    replayedNoteEl,
    nextHookEl,
    actions,
  );
  backdrop.append(card);
  container.appendChild(backdrop);

  let currentResult: NodeVictoryResult | null = null;
  let currentOptions: VictoryCardOptions = {};
  let currentModel: VictoryCardModel | null = null;
  let disposed = false;

  const applyButtonEmphasis = (
    btn: HTMLButtonElement,
    isPrimary: boolean,
  ): void => {
    btn.classList.toggle('ch-btn--gold', isPrimary);
    btn.classList.toggle('ch-lore-cta--primary', isPrimary);
    btn.classList.toggle('ch-lore-cta--secondary', !isPrimary);
  };

  const render = (): void => {
    if (!currentResult) return;
    const model = buildVictoryCardModel(currentResult, currentOptions);
    currentModel = model;

    bannerEl.textContent = t(model.bannerKey);
    nodeTitleEl.textContent = `${model.nodeId}. ${t(
      `node.${model.nodeId}.name` as TranslationKey,
    )}`;

    artImg.src = `${baseUrl}${model.artPath}`;
    artImg.hidden = false;

    if (model.storyKey) {
      storyEl.hidden = false;
      storyEl.textContent = t(model.storyKey);
    } else {
      storyEl.hidden = true;
    }

    rewardsList.replaceChildren();
    if (model.rewards.length > 0) {
      rewardsList.hidden = false;
      for (const item of model.rewards) {
        const li = document.createElement('li');
        li.className = `ch-lore-reward-item ch-lore-reward-item--${item.tone}`;
        li.textContent = formatRewardText(item);
        rewardsList.appendChild(li);
      }
    } else {
      rewardsList.hidden = true;
    }

    if (model.showReplayedNote && model.replayedNoteKey) {
      replayedNoteEl.hidden = false;
      replayedNoteEl.textContent = t(model.replayedNoteKey);
    } else {
      replayedNoteEl.hidden = true;
      replayedNoteEl.textContent = '';
    }

    if (model.nextHookKey) {
      nextHookEl.hidden = false;
      nextHookEl.textContent = t(model.nextHookKey);
    } else {
      nextHookEl.hidden = true;
      nextHookEl.textContent = '';
    }

    mapBtn.textContent = t(model.mapButtonKey);
    applyButtonEmphasis(mapBtn, model.primaryAction === 'map');

    campBtn.hidden = !model.showCamp;
    campBtn.textContent = t(model.campButtonKey);
    applyButtonEmphasis(campBtn, model.primaryAction === 'camp');

    nextBtn.hidden = !model.showNextNode;
    nextBtn.textContent = t(model.nextButtonKey);
    applyButtonEmphasis(nextBtn, model.primaryAction === 'next');
  };

  const unsubLocale = subscribeLocale(render);

  const showVictory = (
    result: NodeVictoryResult,
    options: VictoryCardOptions = {},
  ): void => {
    if (disposed) return;
    currentResult = result;
    currentOptions = options;
    render();
    backdrop.hidden = false;
  };

  const hide = (): void => {
    backdrop.hidden = true;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    unsubLocale();
    backdrop.remove();
  };

  return {
    showVictory,
    hide,
    isVisible: () => !backdrop.hidden,
    dispose,
  };
}
