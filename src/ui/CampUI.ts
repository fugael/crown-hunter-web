import type { CampaignSnapshot } from '../core/campaign/CampaignState';
import { MAX_EQUIPPED_RELICS } from '../core/campaign/RelicSystem';
import { type TranslationKey, subscribeLocale, t } from './i18n';

export interface CampCallbacks {
  onEquipRelic: (relicId: string) => void;
  onUnequipRelic: (relicId: string) => void;
  onUpgradeRelic: (relicId: string) => void;
  onCamp1Choice: (choice: 'threat' | 'peace') => void;
  onYarimSesChoice: (choice: 'peace' | 'hostile') => void;
  onBackToMap: () => void;
}

export interface CampUI {
  show(snapshot: CampaignSnapshot): void;
  hide(): void;
  isVisible(): boolean;
  dispose(): void;
}

export function createCampUI(
  container: HTMLElement,
  callbacks: CampCallbacks,
): CampUI {
  const root = document.createElement('section');
  root.className = 'ch-screen ch-camp-screen';
  root.hidden = true;

  const header = document.createElement('header');
  header.className = 'ch-camp-header';

  const headerLeft = document.createElement('div');
  const titleEl = document.createElement('h1');
  titleEl.className = 'ch-camp-title';
  const subtitleEl = document.createElement('p');
  subtitleEl.className = 'ch-camp-subtitle';
  headerLeft.append(titleEl, subtitleEl);

  const headerRight = document.createElement('div');
  headerRight.className = 'ch-camp-header-actions';
  const feathersEl = document.createElement('span');
  feathersEl.className = 'ch-map-feathers-badge';
  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'ch-btn ch-btn--compact';
  backBtn.addEventListener('click', () => {
    callbacks.onBackToMap();
  });
  headerRight.append(feathersEl, backBtn);
  header.append(headerLeft, headerRight);

  const grid = document.createElement('div');
  grid.className = 'ch-camp-grid';

  // Left column: Active Slots + Unlocked Relics list
  const relicSection = document.createElement('section');
  relicSection.className = 'ch-camp-panel';

  const slotsHeading = document.createElement('h2');
  slotsHeading.className = 'ch-camp-section-title';
  const slotsRow = document.createElement('div');
  slotsRow.className = 'ch-camp-slots-row';

  const listHeading = document.createElement('h2');
  listHeading.className = 'ch-camp-section-title';
  const relicList = document.createElement('div');
  relicList.className = 'ch-camp-relic-list';

  relicSection.append(slotsHeading, slotsRow, listHeading, relicList);

  // Right column: Half-Voice (Yarım-Ses) micro-scene
  const yarimSection = document.createElement('aside');
  yarimSection.className = 'ch-camp-panel ch-camp-yarim';

  const emberGlow = document.createElement('div');
  emberGlow.className = 'ch-camp-ember';

  const yarimTitle = document.createElement('h2');
  yarimTitle.className = 'ch-camp-section-title';

  const yarimQuote = document.createElement('p');
  yarimQuote.className = 'ch-camp-quote';

  const yarimActions = document.createElement('div');
  yarimActions.className = 'ch-camp-yarim-actions';

  const peaceBtn = document.createElement('button');
  peaceBtn.type = 'button';
  peaceBtn.className = 'ch-btn ch-btn--gold';
  peaceBtn.addEventListener('click', () => {
    if (isCamp1Active()) {
      callbacks.onCamp1Choice('peace');
    } else {
      callbacks.onYarimSesChoice('peace');
    }
  });

  const hostileBtn = document.createElement('button');
  hostileBtn.type = 'button';
  hostileBtn.className = 'ch-btn ch-btn--danger';
  hostileBtn.addEventListener('click', () => {
    if (isCamp1Active()) {
      callbacks.onCamp1Choice('threat');
    } else {
      callbacks.onYarimSesChoice('hostile');
    }
  });

  const yarimResult = document.createElement('p');
  yarimResult.className = 'ch-camp-yarim-result';
  yarimResult.hidden = true;

  yarimActions.append(peaceBtn, hostileBtn);
  yarimSection.append(emberGlow, yarimTitle, yarimQuote, yarimActions, yarimResult);

  grid.append(relicSection, yarimSection);
  root.append(header, grid);
  container.appendChild(root);

  let currentSnapshot: CampaignSnapshot | null = null;
  let disposed = false;

  const isCamp1Active = (): boolean =>
    currentSnapshot !== null && !currentSnapshot.unlockedCampIds.includes(2);

  const render = (): void => {
    if (!currentSnapshot) return;
    const snap = currentSnapshot;

    titleEl.textContent = t('camp.title');
    subtitleEl.textContent = t('camp.subtitle');
    feathersEl.textContent = t('camp.blackFeathersCount', {
      count: snap.blackFeathers,
    });
    backBtn.textContent = t('camp.backToMap');

    slotsHeading.textContent = t('camp.relicSlots', {
      used: snap.equippedRelicIds.length,
      max: MAX_EQUIPPED_RELICS,
    });
    listHeading.textContent = t('camp.unlockedRelics');

    // Render 3 active slots
    slotsRow.replaceChildren();
    for (let i = 0; i < MAX_EQUIPPED_RELICS; i++) {
      const slot = document.createElement('div');
      const relicId = snap.equippedRelicIds[i];
      slot.className = `ch-camp-slot${relicId ? ' ch-camp-slot--filled' : ''}`;
      if (relicId) {
        const name = t(`relic.${relicId}.name` as TranslationKey);
        const isUp = snap.upgradedRelicIds.includes(relicId);
        const upTag = t('camp.upgradedShort');
        slot.textContent = isUp ? `${name} (${upTag})` : name;
      } else {
        slot.textContent = `${i + 1}`;
      }
      slotsRow.appendChild(slot);
    }

    // Render unlocked relics with both bonus + drawback + upgrade button
    relicList.replaceChildren();
    if (snap.unlockedRelicIds.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'ch-camp-empty';
      empty.textContent = t('camp.noRelicsYet');
      relicList.appendChild(empty);
    } else {
      for (const relicId of snap.unlockedRelicIds) {
        const isEquipped = snap.equippedRelicIds.includes(relicId);
        const isUpgraded = snap.upgradedRelicIds.includes(relicId);
        const isStolen = snap.stolenRelicState?.relicId === relicId;

        const card = document.createElement('article');
        card.className = `ch-relic-card${isEquipped ? ' ch-relic-card--equipped' : ''}${
          isStolen ? ' ch-relic-card--stolen' : ''
        }`;

        const top = document.createElement('div');
        top.className = 'ch-relic-card-top';
        const nameEl = document.createElement('strong');
        nameEl.className = 'ch-relic-name';
        nameEl.textContent = t(`relic.${relicId}.name` as TranslationKey);
        top.appendChild(nameEl);

        if (isUpgraded) {
          const badge = document.createElement('span');
          badge.className = 'ch-relic-badge ch-relic-badge--gold';
          badge.textContent = t('camp.upgradedBadge');
          top.appendChild(badge);
        }
        if (isStolen) {
          const badge = document.createElement('span');
          badge.className = 'ch-relic-badge ch-relic-badge--blood';
          badge.textContent = t('camp.stolenBadge');
          top.appendChild(badge);
        }

        const bonusEl = document.createElement('p');
        bonusEl.className = 'ch-relic-bonus';
        bonusEl.textContent = t(`relic.${relicId}.bonus` as TranslationKey);

        const drawbackEl = document.createElement('p');
        drawbackEl.className = 'ch-relic-drawback';
        drawbackEl.textContent = t(`relic.${relicId}.drawback` as TranslationKey);

        const btnRow = document.createElement('div');
        btnRow.className = 'ch-relic-actions';

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'ch-btn ch-btn--compact';
        if (isEquipped) {
          toggleBtn.textContent = t('camp.unequip');
          toggleBtn.addEventListener('click', () => {
            callbacks.onUnequipRelic(relicId);
          });
        } else {
          toggleBtn.textContent = t('camp.equip');
          toggleBtn.disabled =
            isStolen || snap.equippedRelicIds.length >= MAX_EQUIPPED_RELICS;
          toggleBtn.addEventListener('click', () => {
            callbacks.onEquipRelic(relicId);
          });
        }
        btnRow.appendChild(toggleBtn);

        if (!isUpgraded) {
          const upgradeBtn = document.createElement('button');
          upgradeBtn.type = 'button';
          upgradeBtn.className = 'ch-btn ch-btn--compact ch-btn--gold';
          upgradeBtn.textContent = t('camp.upgrade');
          upgradeBtn.disabled = snap.blackFeathers < 1;
          upgradeBtn.addEventListener('click', () => {
            callbacks.onUpgradeRelic(relicId);
          });
          btnRow.appendChild(upgradeBtn);
        }

        card.append(top, bonusEl, drawbackEl, btnRow);
        relicList.appendChild(card);
      }
    }

    // Half-Voice (Yarım-Ses) section — Camp 1 (Act I) vs Camp 2 (Act II)
    yarimTitle.textContent = t('camp.yarimSesTitle');
    if (isCamp1Active()) {
      yarimQuote.textContent = t('camp.camp1.quote');
      hostileBtn.textContent = t('camp.camp1.choiceA');
      peaceBtn.textContent = t('camp.camp1.choiceB');

      const didCamp1Threat = snap.discoveredNotebookEntries.includes(
        'camp1_threat_know_bird',
      );
      const didCamp1Peace = snap.discoveredNotebookEntries.includes(
        'camp1_peace_three_notches',
      );

      if (didCamp1Threat || didCamp1Peace) {
        yarimActions.hidden = true;
        yarimResult.hidden = false;
        const affLabel = t('camp.camp1.affinityLabel', {
          affinity: snap.yarimSesAffinity,
        });
        yarimResult.textContent = didCamp1Peace
          ? `${t('camp.camp1.replyB')} · ${affLabel}`
          : `${t('camp.camp1.replyA')} · ${affLabel}`;
      } else {
        yarimActions.hidden = false;
        yarimResult.hidden = true;
      }
    } else {
      yarimQuote.textContent = t('camp.yarimSesQuote');
      peaceBtn.textContent = t('camp.choiceOfferFeather');
      hostileBtn.textContent = t('camp.choiceAimBow');

      const didPeace = snap.discoveredNotebookEntries.includes(
        'camp_2_peace_yarim_ses',
      );
      const didHostile = snap.discoveredNotebookEntries.includes(
        'camp_hostile_yarim_ses',
      );

      if (didPeace || didHostile) {
        yarimActions.hidden = true;
        yarimResult.hidden = false;
        yarimResult.textContent = didPeace
          ? t('camp.yarimSesDonePeace', { affinity: snap.yarimSesAffinity })
          : t('camp.yarimSesDoneHostile', { affinity: snap.yarimSesAffinity });
      } else {
        yarimActions.hidden = false;
        yarimResult.hidden = true;
      }
    }
  };

  const unsubLocale = subscribeLocale(render);

  const show = (snapshot: CampaignSnapshot): void => {
    if (disposed) return;
    currentSnapshot = snapshot;
    render();
    root.hidden = false;
  };

  const hide = (): void => {
    root.hidden = true;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    unsubLocale();
    root.remove();
  };

  return {
    show,
    hide,
    isVisible: () => !root.hidden,
    dispose,
  };
}
