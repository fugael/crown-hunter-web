import {
  CAMPAIGN_NODE_SPECS,
  type CampaignSnapshot,
  type NodeStatus,
} from '../core/campaign/CampaignState';
import { MAX_EQUIPPED_RELICS } from '../core/campaign/RelicSystem';
import { type TranslationKey, subscribeLocale, t } from './i18n';

export interface CampaignMapCallbacks {
  onEnterNode: (nodeId: number) => void;
  onOpenCamp: () => void;
  onOpenNotebook: () => void;
  onBackToMenu: () => void;
  onToggleEquipRelic?: (relicId: string) => void;
}

export interface CampaignMapUI {
  show(snapshot: CampaignSnapshot, hasUnreadNotes?: boolean): void;
  hide(): void;
  isVisible(): boolean;
  dispose(): void;
}

// Hand-placed 12-node coordinates (%) locked to the 16:9 Ashvalley map terrain (map-000.png)
export const CAMPAIGN_MAP_NODE_POSITIONS: Readonly<
  Record<number, { x: number; y: number }>
> = {
  1: { x: 20, y: 58 },
  2: { x: 28, y: 54 },
  3: { x: 35, y: 49 },
  4: { x: 43, y: 29 },
  5: { x: 50, y: 29 },
  6: { x: 55, y: 37 },
  7: { x: 60, y: 38 },
  8: { x: 64, y: 46 },
  9: { x: 61, y: 58 },
  10: { x: 59, y: 71 },
  11: { x: 67, y: 81 },
  12: { x: 73, y: 86 },
};
const NODE_POSITIONS = CAMPAIGN_MAP_NODE_POSITIONS;

function getActLocaleKey(act: 1 | 2 | 3): TranslationKey {
  if (act === 1) return 'map.act1';
  if (act === 2) return 'map.act2';
  return 'map.act3';
}

function getStatusLocaleKey(status: NodeStatus): TranslationKey {
  switch (status) {
    case 'locked':
      return 'map.statusLocked';
    case 'available':
      return 'map.statusAvailable';
    case 'infested':
      return 'map.statusInfested';
    case 'cleared':
      return 'map.statusCleared';
  }
}

export function canOpenCamp(
  snapshot: Pick<CampaignSnapshot, 'unlockedCampIds'>,
): boolean {
  return snapshot.unlockedCampIds.length > 0;
}

export function createCampaignMapUI(
  container: HTMLElement,
  callbacks: CampaignMapCallbacks,
): CampaignMapUI {
  const root = document.createElement('section');
  root.className = 'ch-screen ch-map-screen';
  root.hidden = true;

  const baseUrl = import.meta.env.BASE_URL || '/';

  // Top navigation bar
  const topBar = document.createElement('header');
  topBar.className = 'ch-map-topbar';

  const titleGroup = document.createElement('div');
  titleGroup.className = 'ch-map-title-group';
  const titleEl = document.createElement('h1');
  titleEl.className = 'ch-map-title';
  const ironSealBadge = document.createElement('span');
  ironSealBadge.className = 'ch-map-seals-badge';
  const feathersBadge = document.createElement('span');
  feathersBadge.className = 'ch-map-feathers-badge';
  titleGroup.append(titleEl, ironSealBadge, feathersBadge);

  const actions = document.createElement('div');
  actions.className = 'ch-map-top-actions';

  const campBtn = document.createElement('button');
  campBtn.type = 'button';
  campBtn.className = 'ch-btn ch-btn--compact ch-btn--gold';
  campBtn.addEventListener('click', () => {
    callbacks.onOpenCamp();
  });

  const notebookBtn = document.createElement('button');
  notebookBtn.type = 'button';
  notebookBtn.className = 'ch-btn ch-btn--compact';
  notebookBtn.addEventListener('click', () => {
    callbacks.onOpenNotebook();
  });

  const menuBtn = document.createElement('button');
  menuBtn.type = 'button';
  menuBtn.className = 'ch-btn ch-btn--compact ch-btn--subtle';
  menuBtn.addEventListener('click', () => {
    callbacks.onBackToMenu();
  });

  actions.append(campBtn, notebookBtn, menuBtn);
  topBar.append(titleGroup, actions);

  // Main layout: interactive map canvas + side info card
  const body = document.createElement('div');
  body.className = 'ch-map-body';

  const mapCanvas = document.createElement('div');
  mapCanvas.className = 'ch-map-canvas';

  const mapStage = document.createElement('div');
  mapStage.className = 'ch-map-stage';

  const paintedLayer = document.createElement('img');
  paintedLayer.className = 'ch-map-art ch-map-art--painted';
  paintedLayer.src = `${baseUrl}assets/sprites/map-000.png`;
  paintedLayer.alt = '';

  const lineLayer = document.createElement('img');
  lineLayer.className = 'ch-map-art ch-map-art--lines';
  lineLayer.src = `${baseUrl}assets/sprites/map.png`;
  lineLayer.alt = '';

  // Ink route polyline connecting nodes 1 -> 12
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const routeSvg = document.createElementNS(SVG_NS, 'svg');
  routeSvg.setAttribute('viewBox', '0 0 100 100');
  routeSvg.setAttribute('preserveAspectRatio', 'none');
  routeSvg.setAttribute('class', 'ch-map-route-svg');
  const routePath = document.createElementNS(SVG_NS, 'polyline');
  routePath.setAttribute(
    'points',
    CAMPAIGN_NODE_SPECS.map((s) => {
      const p = NODE_POSITIONS[s.nodeId]!;
      return `${p.x},${p.y}`;
    }).join(' '),
  );
  routePath.setAttribute('fill', 'none');
  routePath.setAttribute('stroke', 'rgba(201, 164, 92, 0.42)');
  routePath.setAttribute('stroke-width', '0.45');
  routePath.setAttribute('stroke-dasharray', '1.4 1.1');
  routeSvg.appendChild(routePath);

  const nodesLayer = document.createElement('div');
  nodesLayer.className = 'ch-map-nodes-layer';

  const nodeButtons = new Map<
    number,
    { btn: HTMLButtonElement; marker: HTMLSpanElement }
  >();

  for (const spec of CAMPAIGN_NODE_SPECS) {
    const pos = NODE_POSITIONS[spec.nodeId]!;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ch-map-node';
    btn.style.left = `${pos.x}%`;
    btn.style.top = `${pos.y}%`;
    btn.textContent = spec.nodeId.toString();

    const marker = document.createElement('span');
    marker.className = 'ch-map-node-marker';
    marker.hidden = true;
    btn.appendChild(marker);

    btn.addEventListener('click', () => {
      selectedNodeId = spec.nodeId;
      render();
    });

    nodesLayer.appendChild(btn);
    nodeButtons.set(spec.nodeId, { btn, marker });
  }

  mapStage.append(paintedLayer, lineLayer, routeSvg, nodesLayer);
  mapCanvas.append(mapStage);

  // Side info panel
  const infoCard = document.createElement('aside');
  infoCard.className = 'ch-map-info-card';

  const infoAct = document.createElement('div');
  infoAct.className = 'ch-map-info-act';

  const infoTitle = document.createElement('h2');
  infoTitle.className = 'ch-map-info-title';

  const infoStatus = document.createElement('span');
  infoStatus.className = 'ch-map-info-status';

  const infoDesc = document.createElement('p');
  infoDesc.className = 'ch-map-info-desc';

  const infoTags = document.createElement('div');
  infoTags.className = 'ch-map-info-tags';

  const infoAlert = document.createElement('p');
  infoAlert.className = 'ch-map-info-alert';
  infoAlert.hidden = true;

  // Compact 3-slot Relic Loadout panel directly on Campaign Map
  const loadoutSection = document.createElement('section');
  loadoutSection.className = 'ch-map-loadout';

  const loadoutHeading = document.createElement('div');
  loadoutHeading.className = 'ch-map-loadout-title';

  const loadoutSlots = document.createElement('div');
  loadoutSlots.className = 'ch-map-loadout-slots';

  const loadoutHint = document.createElement('p');
  loadoutHint.className = 'ch-map-loadout-hint';
  loadoutHint.hidden = true;

  const loadoutList = document.createElement('div');
  loadoutList.className = 'ch-map-loadout-list';

  loadoutSection.append(loadoutHeading, loadoutSlots, loadoutHint, loadoutList);

  const enterBtn = document.createElement('button');
  enterBtn.type = 'button';
  enterBtn.className = 'ch-btn ch-btn--gold ch-map-enter-btn';
  enterBtn.addEventListener('click', () => {
    if (!enterBtn.disabled) {
      callbacks.onEnterNode(selectedNodeId);
    }
  });

  infoCard.append(
    infoAct,
    infoTitle,
    infoStatus,
    infoDesc,
    infoTags,
    infoAlert,
    loadoutSection,
    enterBtn,
  );

  body.append(mapCanvas, infoCard);
  root.append(topBar, body);
  container.appendChild(root);

  let currentSnapshot: CampaignSnapshot | null = null;
  let selectedNodeId = 1;
  let unreadNotes = false;
  let disposed = false;

  const render = (): void => {
    if (!currentSnapshot) return;
    const snap = currentSnapshot;

    titleEl.textContent = t('map.title');
    ironSealBadge.textContent = t('map.ironSeals', {
      count: snap.ironSealCount,
      max: snap.maxIronSeals,
    });
    feathersBadge.textContent = t('map.blackFeathers', {
      count: snap.blackFeathers,
    });
    campBtn.textContent = t('map.openCamp');
    campBtn.disabled = !canOpenCamp(snap);
    const shouldPulseCamp1 =
      snap.unlockedCampIds.includes(1) && !snap.clearedNodeIds.includes(4);
    campBtn.classList.toggle('ch-map-camp-btn--pulse', shouldPulseCamp1);
    notebookBtn.textContent = unreadNotes
      ? `${t('map.openNotebook')} · ${t('notebook.newBadge')}`
      : t('map.openNotebook');
    notebookBtn.classList.toggle('ch-btn--gold', unreadNotes);
    notebookBtn.classList.toggle('ch-map-notebook-btn--unread', unreadNotes);
    menuBtn.textContent = t('map.backToMenu');

    for (const spec of CAMPAIGN_NODE_SPECS) {
      const entry = nodeButtons.get(spec.nodeId);
      if (!entry) continue;
      const status = snap.nodeStatuses[spec.nodeId] ?? 'locked';
      const hasStolenHere = snap.stolenRelicState?.nodeId === spec.nodeId;

      entry.btn.className = `ch-map-node ch-map-node--${status}${
        spec.nodeId === selectedNodeId ? ' ch-map-node--selected' : ''
      }${spec.bossId ? ' ch-map-node--boss' : ''}${
        hasStolenHere ? ' ch-map-node--stolen' : ''
      }`;
      entry.btn.title = t(`node.${spec.nodeId}.name` as TranslationKey);

      if (hasStolenHere) {
        entry.marker.hidden = false;
        entry.marker.textContent = '★';
        entry.marker.className = 'ch-map-node-marker ch-map-node-marker--stolen';
      } else if (status === 'infested') {
        entry.marker.hidden = false;
        entry.marker.textContent = '!';
        entry.marker.className = 'ch-map-node-marker ch-map-node-marker--infested';
      } else {
        entry.marker.hidden = true;
      }
    }

    const spec =
      CAMPAIGN_NODE_SPECS.find((n) => n.nodeId === selectedNodeId) ??
      CAMPAIGN_NODE_SPECS[0]!;
    const status = snap.nodeStatuses[spec.nodeId] ?? 'locked';

    infoAct.textContent = t(getActLocaleKey(spec.act));
    infoTitle.textContent = `${spec.nodeId}. ${t(
      `node.${spec.nodeId}.name` as TranslationKey,
    )}`;
    infoStatus.textContent = t(getStatusLocaleKey(status));
    infoStatus.className = `ch-map-info-status ch-map-info-status--${status}`;
    infoDesc.textContent = t(`node.${spec.nodeId}.desc` as TranslationKey);

    infoTags.replaceChildren();
    if (spec.bossId) {
      const tag = document.createElement('span');
      tag.className = 'ch-map-tag ch-map-tag--boss';
      tag.textContent = t('map.bossLabel');
      infoTags.appendChild(tag);
    }
    if (spec.nodeId === 3) {
      const tag = document.createElement('span');
      tag.className = 'ch-map-tag';
      tag.textContent = t('map.mirrorArena');
      infoTags.appendChild(tag);
    }

    if (snap.stolenRelicState && snap.stolenRelicState.nodeId === spec.nodeId) {
      const relicName = t(
        `relic.${snap.stolenRelicState.relicId}.name` as TranslationKey,
      );
      infoAlert.hidden = false;
      infoAlert.className = 'ch-map-info-alert ch-map-info-alert--gold';
      infoAlert.textContent = t('map.stolenRelicAlert', { relic: relicName });
    } else if (status === 'infested') {
      infoAlert.hidden = false;
      infoAlert.className = 'ch-map-info-alert ch-map-info-alert--blood';
      infoAlert.textContent = t('map.infestedHint');
    } else {
      infoAlert.hidden = true;
    }

    // Compact 3-slot relic loadout strip on Map
    loadoutHeading.textContent = t('map.relicLoadoutTitle', {
      used: snap.equippedRelicIds.length,
      max: MAX_EQUIPPED_RELICS,
    });
    loadoutSlots.replaceChildren();
    for (let i = 0; i < MAX_EQUIPPED_RELICS; i++) {
      const slotEl = document.createElement('button');
      slotEl.type = 'button';
      const relicId = snap.equippedRelicIds[i];
      if (relicId) {
        const isUp = snap.upgradedRelicIds.includes(relicId);
        const name = t(`relic.${relicId}.name` as TranslationKey);
        const upTag = t('camp.upgradedShort');
        slotEl.className = 'ch-map-loadout-slot ch-map-loadout-slot--filled';
        slotEl.textContent = isUp ? `${name} (${upTag})` : name;
        slotEl.title = t('camp.unequip');
        slotEl.addEventListener('click', () => {
          callbacks.onToggleEquipRelic?.(relicId);
        });
      } else {
        slotEl.className = 'ch-map-loadout-slot';
        slotEl.textContent = `${i + 1}`;
        slotEl.disabled = true;
      }
      loadoutSlots.appendChild(slotEl);
    }

    const equippableUnlocked = snap.unlockedRelicIds.filter(
      (id) => snap.stolenRelicState?.relicId !== id,
    );
    const needsLoadoutHint =
      equippableUnlocked.length > 0 && snap.equippedRelicIds.length === 0;
    loadoutSection.classList.toggle('ch-map-loadout--attention', needsLoadoutHint);
    if (snap.unlockedRelicIds.length === 0) {
      loadoutHint.hidden = false;
      loadoutHint.textContent = t('map.relicLoadoutEmpty');
    } else if (needsLoadoutHint) {
      loadoutHint.hidden = false;
      loadoutHint.textContent = t('map.relicLoadoutHint');
    } else {
      loadoutHint.hidden = true;
    }

    loadoutList.replaceChildren();
    let highlightedFirstRelic = false;
    for (const relicId of snap.unlockedRelicIds) {
      const isEquipped = snap.equippedRelicIds.includes(relicId);
      const isStolen = snap.stolenRelicState?.relicId === relicId;
      const isUp = snap.upgradedRelicIds.includes(relicId);
      const shouldPulseRelic =
        needsLoadoutHint && !highlightedFirstRelic && !isEquipped && !isStolen;
      if (shouldPulseRelic) highlightedFirstRelic = true;
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `ch-map-relic-pill${
        isEquipped ? ' ch-map-relic-pill--equipped' : ''
      }${isStolen ? ' ch-map-relic-pill--stolen' : ''}${
        shouldPulseRelic ? ' ch-map-relic-pill--attention' : ''
      }`;
      const baseName = t(`relic.${relicId}.name` as TranslationKey);
      const bonusText = t(`relic.${relicId}.bonus` as TranslationKey);
      const drawbackText = t(`relic.${relicId}.drawback` as TranslationKey);

      const pillHeader = document.createElement('span');
      pillHeader.className = 'ch-map-relic-name';
      const upTag = t('camp.upgradedShort');
      pillHeader.textContent = isStolen
        ? `${baseName} · ${t('map.relicStolenShort')}`
        : isUp
          ? `${baseName} (${upTag})`
          : baseName;

      const pillBonus = document.createElement('span');
      pillBonus.className = 'ch-map-relic-bonus';
      pillBonus.textContent = bonusText;

      const pillDrawback = document.createElement('span');
      pillDrawback.className = 'ch-map-relic-drawback';
      pillDrawback.textContent = drawbackText;

      pill.append(pillHeader, pillBonus, pillDrawback);
      pill.title = `${bonusText} — ${drawbackText}`;
      pill.disabled =
        isStolen ||
        (!isEquipped && snap.equippedRelicIds.length >= MAX_EQUIPPED_RELICS);
      pill.addEventListener('click', () => {
        callbacks.onToggleEquipRelic?.(relicId);
      });
      loadoutList.appendChild(pill);
    }

    const isFutureActDemoLocked = selectedNodeId > 4;
    enterBtn.textContent = isFutureActDemoLocked
      ? t('map.act2ComingSoon')
      : t('map.enterArena');
    enterBtn.disabled = status === 'locked' || isFutureActDemoLocked;
  };

  const unsubLocale = subscribeLocale(render);

  const show = (snapshot: CampaignSnapshot, hasUnreadNotes = false): void => {
    if (disposed) return;
    currentSnapshot = snapshot;
    unreadNotes = hasUnreadNotes;

    // Auto-focus highest available or infested node if current selection is locked
    const currentStatus = snapshot.nodeStatuses[selectedNodeId] ?? 'locked';
    if (currentStatus === 'locked') {
      const preferred =
        snapshot.infestedNodeIds[0] ??
        snapshot.unlockedNodeIds[snapshot.unlockedNodeIds.length - 1] ??
        1;
      selectedNodeId = preferred;
    }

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
