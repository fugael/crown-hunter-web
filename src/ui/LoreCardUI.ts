import {
  CAMPAIGN_NODE_SPECS,
  type NodeVictoryResult,
} from '../core/campaign/CampaignState';
import { type TranslationKey, subscribeLocale, t } from './i18n';

export interface LoreCardCallbacks {
  onReturnMap: () => void;
  onNextNode: (nextNodeId: number) => void;
}

export interface LoreCardUI {
  showVictory(result: NodeVictoryResult): void;
  hide(): void;
  isVisible(): boolean;
  dispose(): void;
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
  artImg.src = `${baseUrl}assets/sprites/lore-001.png`;
  artImg.alt = '';

  const nodeTitleEl = document.createElement('h2');
  nodeTitleEl.className = 'ch-modal-title';

  const storyEl = document.createElement('p');
  storyEl.className = 'ch-outcome-detail';
  storyEl.style.margin = '0 auto 0.65rem';

  const rewardsList = document.createElement('ul');
  rewardsList.className = 'ch-lore-rewards';

  const actions = document.createElement('div');
  actions.className = 'ch-modal-footer';

  const mapBtn = document.createElement('button');
  mapBtn.type = 'button';
  mapBtn.className = 'ch-btn';
  mapBtn.addEventListener('click', () => {
    hide();
    callbacks.onReturnMap();
  });

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'ch-btn ch-btn--gold';
  nextBtn.addEventListener('click', () => {
    if (!currentResult) return;
    const target = Math.min(12, currentResult.nodeId + 1);
    hide();
    callbacks.onNextNode(target);
  });

  actions.append(mapBtn, nextBtn);
  card.append(bannerEl, artImg, nodeTitleEl, storyEl, rewardsList, actions);
  backdrop.append(card);
  container.appendChild(backdrop);

  let currentResult: NodeVictoryResult | null = null;
  let disposed = false;

  const render = (): void => {
    if (!currentResult) return;
    const res = currentResult;
    const spec = CAMPAIGN_NODE_SPECS.find((n) => n.nodeId === res.nodeId);

    bannerEl.textContent =
      res.nodeId === 4 ? t('c02.act1Complete') : t('lore.victoryBanner');
    nodeTitleEl.textContent = `${res.nodeId}. ${t(
      `node.${res.nodeId}.name` as TranslationKey,
    )}`;

    // Select thematic engraving art for Act I milestones
    if (res.nodeId === 2) {
      artImg.src = `${baseUrl}assets/sprites/lore-001.png`;
      artImg.hidden = false;
    } else if (res.nodeId === 3) {
      artImg.src = `${baseUrl}assets/sprites/map-000.png`;
      artImg.hidden = false;
    } else if (res.nodeId === 4) {
      artImg.src = `${baseUrl}assets/sprites/menu-000.png`;
      artImg.hidden = false;
    } else {
      artImg.hidden = true;
    }

    if (res.nodeId >= 1 && res.nodeId <= 4) {
      storyEl.hidden = false;
      storyEl.textContent = t(`lore.node${res.nodeId}.story` as TranslationKey);
    } else {
      storyEl.hidden = true;
    }

    rewardsList.replaceChildren();
    const addReward = (text: string, gold = false): void => {
      const li = document.createElement('li');
      li.className = `ch-lore-reward-item${gold ? ' ch-lore-reward-item--gold' : ''}`;
      li.textContent = text;
      rewardsList.appendChild(li);
    };

    if (spec?.unlockBowId && res.nodeId > 1) {
      addReward(
        t('lore.unlockBow', {
          bow: t(`bow.${spec.unlockBowId}` as TranslationKey),
        }),
        true,
      );
    }
    if (spec?.unlockDisruptor) {
      addReward(t('lore.unlockDisruptor'), true);
    }
    if (res.unlockedRelicId) {
      addReward(
        t('lore.unlockRelic', {
          relic: t(`relic.${res.unlockedRelicId}.name` as TranslationKey),
        }),
        true,
      );
    }
    if (res.recoveredRelicId) {
      addReward(
        t('lore.recoveredRelic', {
          relic: t(`relic.${res.recoveredRelicId}.name` as TranslationKey),
        }),
        true,
      );
    }
    if (res.blackFeathersAwarded > 0) {
      addReward(
        t('lore.blackFeatherEarned', { count: res.blackFeathersAwarded }),
        true,
      );
    }

    mapBtn.textContent = t('lore.continueMap');
    mapBtn.classList.toggle('ch-btn--gold', res.nodeId === 4 || res.nodeId >= 12);
    nextBtn.textContent = t('lore.nextNode');
    // M-GATE 2 Act I demo lock: Node 4 concludes Act I and returns to Map instead of entering stub Node 5
    nextBtn.hidden = res.nodeId === 4 || res.nodeId >= 12;
  };

  const unsubLocale = subscribeLocale(render);

  const showVictory = (result: NodeVictoryResult): void => {
    if (disposed) return;
    currentResult = result;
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
