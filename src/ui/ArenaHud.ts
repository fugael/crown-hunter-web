import type { ArenaSnapshot } from '../core/ArenaSimulation';
import {
  BLIND_BELL_PHASE1_DRAW_ALERT_RATIO,
  BLIND_BELL_PHASE2_DRAW_ALERT_RATIO,
} from '../core/ai/bosses/BlindBellBoss';
import type { BowId } from '../core/schemas/gameDataSchemas';
import { getLocale, subscribeLocale, t, type TranslationKey } from './i18n';

export interface ArenaHudContextMeta {
  readonly unlockedBowIds?: readonly BowId[];
  readonly disruptorUnlocked?: boolean;
  readonly equippedRelicIds?: readonly string[];
  readonly upgradedRelicIds?: readonly string[];
  readonly ironSealCount?: number;
  readonly maxIronSeals?: number;
  readonly recoveryLockRatio?: number;
}

export interface HudBowSlotState {
  readonly id: BowId;
  readonly unlocked: boolean;
  readonly active: boolean;
  readonly showAmmoCostTwo: boolean;
  readonly recoveryRatio: number;
}

export interface HudCombatReadoutState {
  readonly bows: readonly HudBowSlotState[];
  readonly disruptorUnlocked: boolean;
  readonly disruptorReady: boolean;
  readonly previewArrowIndices: readonly number[];
  readonly showBoneSingleArrowWarn: boolean;
  readonly equippedRelicIds: readonly string[];
  readonly ironSealCount: number;
  readonly maxIronSeals: number;
}

export interface HudLocalizedText {
  readonly key: TranslationKey;
  readonly params?: Record<string, string | number>;
}

export interface HudDefeatInsight {
  readonly nearMissKey: TranslationKey;
  readonly nearMissParams?: Record<string, string | number>;
  readonly isCloseCall: boolean;
  readonly tipKey: TranslationKey;
}

export interface HudMicroCueView {
  readonly lessonId: string;
  readonly text: string;
  readonly keyBadge?: string;
  readonly anchor: 'reticle' | 'world' | 'quiver';
  readonly screenX?: number;
  readonly screenY?: number;
  readonly accent: 'gold' | 'cyan' | 'paper';
}

export interface ArenaHud {
  update(snapshot: ArenaSnapshot, meta?: ArenaHudContextMeta): void;
  setVisible(visible: boolean): void;
  setNodeSelectorVisible(visible: boolean): void;
  setUnlockedNodeIds(nodeIds: readonly number[] | null): void;
  setDefeatDetails(
    detailText: string | null,
    localized?: HudLocalizedText | null,
  ): void;
  setDefeatInsight(insight: HudDefeatInsight | null): void;
  setUseExternalVictoryCard(enabled: boolean): void;
  setMicroCue(cue: HudMicroCueView | null): void;
  onSelectNode(cb: (nodeId: number) => void): void;
  onSelectBow(cb: (bowId: BowId) => void): void;
  onRetry(cb: () => void): void;
  onReturnMap(cb: () => void): void;
  onToggleMute(cb: () => void): void;
  setMuted(muted: boolean): void;
  showWhisper(
    text: string,
    durationSec?: number,
    localized?: HudLocalizedText | null,
  ): void;
  dispose(): void;
}

export function isHudNodeUnlocked(
  nodeId: number,
  unlockedNodeIds: readonly number[] | null,
): boolean {
  if (unlockedNodeIds === null) return true;
  return unlockedNodeIds.includes(nodeId);
}

export interface MicroCueClampedPosition {
  readonly x: number;
  readonly y: number;
}

const DEFAULT_MICRO_CUE_WIDTH_PX = 260;
const DEFAULT_MICRO_CUE_HEIGHT_PX = 36;
const MICRO_CUE_EDGE_MARGIN_PX = 12;
const MICRO_CUE_BOTTOM_MARGIN_PX = 72;
const TOP_RIGHT_HUD_SAFE_WIDTH_PX = 240;
const TOP_RIGHT_HUD_SAFE_BOTTOM_PX = 116;

/**
 * Clamps a world-anchored micro-cue center-bottom anchor (translate -50%, -100%)
 * so the box never overflows the viewport edges or collides with the top-right HUD.
 */
export function clampMicroCuePosition(
  rawX: number,
  rawY: number,
  viewportW: number,
  viewportH: number,
  cueWidth = DEFAULT_MICRO_CUE_WIDTH_PX,
  cueHeight = DEFAULT_MICRO_CUE_HEIGHT_PX,
): MicroCueClampedPosition {
  const safeW = Number.isFinite(viewportW) && viewportW > 0 ? viewportW : 1280;
  const safeH = Number.isFinite(viewportH) && viewportH > 0 ? viewportH : 720;
  const measuredW =
    Number.isFinite(cueWidth) && cueWidth > 0
      ? cueWidth
      : DEFAULT_MICRO_CUE_WIDTH_PX;
  const measuredH =
    Number.isFinite(cueHeight) && cueHeight > 0
      ? cueHeight
      : DEFAULT_MICRO_CUE_HEIGHT_PX;
  const halfW = measuredW * 0.5;

  const minX = Math.min(safeW * 0.5, halfW + MICRO_CUE_EDGE_MARGIN_PX);
  const maxX = Math.max(
    safeW * 0.5,
    safeW - halfW - MICRO_CUE_EDGE_MARGIN_PX,
  );
  let x = Math.max(
    minX,
    Math.min(maxX, Number.isFinite(rawX) ? rawX : safeW * 0.5),
  );

  const minY = Math.min(
    safeH - MICRO_CUE_BOTTOM_MARGIN_PX,
    measuredH + 16,
  );
  const maxY = Math.max(minY, safeH - MICRO_CUE_BOTTOM_MARGIN_PX);
  let y = Math.max(
    minY,
    Math.min(maxY, Number.isFinite(rawY) ? rawY : safeH * 0.5),
  );

  const topRightHudLeft = safeW - TOP_RIGHT_HUD_SAFE_WIDTH_PX;
  if (x + halfW > topRightHudLeft && y - measuredH < TOP_RIGHT_HUD_SAFE_BOTTOM_PX) {
    const pushedDownY = TOP_RIGHT_HUD_SAFE_BOTTOM_PX + measuredH + 12;
    if (pushedDownY <= maxY) {
      y = pushedDownY;
    } else {
      x = Math.max(minX, topRightHudLeft - halfW - MICRO_CUE_EDGE_MARGIN_PX);
    }
  }

  return {
    x: Math.round(x),
    y: Math.round(y),
  };
}

const NODE_IDS = [1, 2, 3, 4] as const;
const BOW_SLOTS: readonly {
  id: BowId;
  keyLabel: string;
  localeKey: 'bow.hunter' | 'bow.willow' | 'bow.bone';
}[] = [
  { id: 'hunter', keyLabel: '1', localeKey: 'bow.hunter' },
  { id: 'willow', keyLabel: '2', localeKey: 'bow.willow' },
  { id: 'bone', keyLabel: '3', localeKey: 'bow.bone' },
];

const QUIVER_SLOT_COUNT = 5;
const SVG_NS = 'http://www.w3.org/2000/svg';

function createLockSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '10');
  svg.setAttribute('height', '10');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'ch-lock-icon');

  const shackle = document.createElementNS(SVG_NS, 'path');
  shackle.setAttribute('d', 'M 3.5 5.5 V 4 A 2.5 2.5 0 0 1 8.5 4 V 5.5');
  shackle.setAttribute('fill', 'none');
  shackle.setAttribute('stroke', 'currentColor');
  shackle.setAttribute('stroke-width', '1.3');

  const body = document.createElementNS(SVG_NS, 'rect');
  body.setAttribute('x', '2.5');
  body.setAttribute('y', '5.5');
  body.setAttribute('width', '7');
  body.setAttribute('height', '5');
  body.setAttribute('rx', '1');
  body.setAttribute('fill', 'currentColor');

  svg.append(shackle, body);
  return svg;
}

function buildRelicMonogram(relicName: string): string {
  const words = relicName
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-ZçğıöşüÇĞİÖŞÜ]/g, ''))
    .filter((w) => w.length > 0);
  const intlLocale = getLocale() === 'tr' ? 'tr-TR' : 'en-US';
  if (words.length >= 2) {
    return `${words[0]![0]!}${words[1]![0]!}`.toLocaleUpperCase(intlLocale);
  }
  if (words.length === 1) {
    return words[0]!.slice(0, 2).toLocaleUpperCase(intlLocale);
  }
  return '◆';
}

export function computeHudCombatReadoutState(
  snapshot: ArenaSnapshot,
  meta?: ArenaHudContextMeta,
  quiverSlotCount = QUIVER_SLOT_COUNT,
): HudCombatReadoutState {
  const unlockedBows = meta?.unlockedBowIds ?? ['hunter', 'willow', 'bone'];
  const rawRecovery = meta?.recoveryLockRatio ?? snapshot.recoveryLockRatio ?? 0;
  const clampedRecovery = Number.isFinite(rawRecovery)
    ? Math.max(0, Math.min(1, rawRecovery))
    : 0;

  const bows: HudBowSlotState[] = BOW_SLOTS.map((slot) => {
    const unlocked = unlockedBows.includes(slot.id);
    const active = snapshot.activeBowId === slot.id;
    return {
      id: slot.id,
      unlocked,
      active,
      showAmmoCostTwo: slot.id === 'bone' && unlocked,
      recoveryRatio: active && clampedRecovery > 0.005 ? clampedRecovery : 0,
    };
  });

  const disruptorUnlocked = meta?.disruptorUnlocked ?? snapshot.disruptor.unlocked;
  const disruptorReady = disruptorUnlocked && snapshot.disruptor.ready;

  const ammoCost = Math.max(1, Math.floor(snapshot.activeBowAmmoCost ?? 1));
  const steelArrows = Math.max(0, Math.floor(snapshot.quiver.steelArrows));
  const hasFullAmmo = snapshot.hasFullAmmoForActiveBow ?? steelArrows >= ammoCost;
  const visibleFilled = Math.min(quiverSlotCount, steelArrows);
  const previewArrowIndices: number[] = [];
  if (ammoCost >= 2 && hasFullAmmo && visibleFilled > 0) {
    const count = Math.min(ammoCost, visibleFilled);
    for (let i = visibleFilled - count; i < visibleFilled; i++) {
      previewArrowIndices.push(i);
    }
  }
  const showBoneSingleArrowWarn =
    ammoCost >= 2 && steelArrows === 1 && !hasFullAmmo;

  const equippedRelicIds =
    meta?.equippedRelicIds ?? snapshot.activeRelicModifiers.equippedRelicIds;
  const maxIronSeals = Math.max(1, Math.floor(meta?.maxIronSeals ?? 3));
  const ironSealCount = Math.max(
    0,
    Math.min(maxIronSeals, Math.floor(meta?.ironSealCount ?? 0)),
  );

  return {
    bows,
    disruptorUnlocked,
    disruptorReady,
    previewArrowIndices,
    showBoneSingleArrowWarn,
    equippedRelicIds: [...equippedRelicIds],
    ironSealCount,
    maxIronSeals,
  };
}

export type BossHudStatusMode =
  | 'phase_transition'
  | 'double_dive'
  | 'deafened'
  | 'parry_staggered'
  | 'diving'
  | 'armored_idle';

export type BossHudSubBarMode =
  | 'none'
  | 'deafen_cap'
  | 'parry_stagger'
  | 'phase_lock';

export type BossHudSoundTension = 'quiet' | 'warning' | 'triggered';

export interface BossHudReadoutState {
  readonly visible: boolean;
  readonly hpRatio: number;
  readonly phase: 1 | 2;
  readonly showPhase2Notch: boolean;
  readonly phase2NotchBroken: boolean;
  readonly statusMode: BossHudStatusMode;
  readonly statusLocaleKey: TranslationKey | null;
  readonly subBarMode: BossHudSubBarMode;
  readonly subBarRatio: number;
  readonly soundTension: BossHudSoundTension;
}

export function computeBossHudReadoutState(
  snapshot: ArenaSnapshot,
): BossHudReadoutState {
  const boss = snapshot.boss;
  if (!boss || !boss.active) {
    return {
      visible: false,
      hpRatio: 0,
      phase: 1,
      showPhase2Notch: false,
      phase2NotchBroken: false,
      statusMode: 'armored_idle',
      statusLocaleKey: null,
      subBarMode: 'none',
      subBarRatio: 0,
      soundTension: 'quiet',
    };
  }

  const hpRatio = Number.isFinite(boss.hpRatio)
    ? Math.max(0, Math.min(1, boss.hpRatio))
    : 0;
  const isDivingOrTelegraph =
    boss.state === 'sound_lock' || boss.state === 'lightning_dive';

  let statusMode: BossHudStatusMode;
  let statusLocaleKey: TranslationKey;
  let subBarMode: BossHudSubBarMode = 'none';
  let subBarRatio = 0;

  if (boss.isPhaseTransition) {
    statusMode = 'phase_transition';
    statusLocaleKey = 'boss.blindBell.phaseTransition';
    subBarMode = 'phase_lock';
    subBarRatio = 1;
  } else if (boss.isDoubleDiveChain) {
    statusMode = 'double_dive';
    statusLocaleKey = 'boss.blindBell.doubleDive';
  } else if (boss.state === 'deafened' || boss.isDeafened) {
    statusMode = 'deafened';
    statusLocaleKey = 'boss.blindBell.deafened';
    subBarMode = 'deafen_cap';
    subBarRatio = Number.isFinite(boss.deafenedDamageCapRatio)
      ? Math.max(0, Math.min(1, boss.deafenedDamageCapRatio))
      : 0;
  } else if (boss.isParryStaggered) {
    statusMode = 'parry_staggered';
    statusLocaleKey = 'boss.blindBell.parryStaggered';
    subBarMode = 'parry_stagger';
    subBarRatio = 1;
  } else if (isDivingOrTelegraph) {
    statusMode = 'diving';
    statusLocaleKey = 'boss.blindBell.soundLock';
  } else {
    statusMode = 'armored_idle';
    statusLocaleKey =
      boss.phase === 2 ? 'boss.blindBell.phase2' : 'boss.blindBell.phase1';
  }

  let soundTension: BossHudSoundTension = 'quiet';
  const vulnerableOrLocked =
    boss.isDeafened ||
    boss.state === 'deafened' ||
    boss.state === 'recovering' ||
    boss.isParryStaggered ||
    boss.isPhaseTransition;
  if (!vulnerableOrLocked) {
    const threshold =
      boss.phase === 2
        ? BLIND_BELL_PHASE2_DRAW_ALERT_RATIO
        : BLIND_BELL_PHASE1_DRAW_ALERT_RATIO;
    const drawRatio = snapshot.charge.isDrawing ? snapshot.charge.drawRatio : 0;
    if (isDivingOrTelegraph || drawRatio >= threshold) {
      soundTension = 'triggered';
    } else if (drawRatio >= threshold - 0.14) {
      soundTension = 'warning';
    }
  }

  return {
    visible: true,
    hpRatio,
    phase: boss.phase,
    showPhase2Notch: true,
    phase2NotchBroken: boss.phase === 2,
    statusMode,
    statusLocaleKey,
    subBarMode,
    subBarRatio,
    soundTension,
  };
}

export function createArenaHud(container: HTMLElement): ArenaHud {
  const root = document.createElement('div');
  root.className = 'ch-hud';

  // Top-left: Node selector + wave + wind
  const topLeft = document.createElement('section');
  topLeft.className = 'ch-hud-top-left';

  const nodeRow = document.createElement('div');
  nodeRow.className = 'ch-hud-node-row';
  const nodeButtons = new Map<number, HTMLButtonElement>();
  let selectNodeCb: ((nodeId: number) => void) | null = null;
  let selectBowCb: ((bowId: BowId) => void) | null = null;
  let retryCb: (() => void) | null = null;
  let returnMapCb: (() => void) | null = null;
  let toggleMuteCb: (() => void) | null = null;
  let useExternalVictoryCard = false;
  let unlockedNodeIds: readonly number[] | null = null;
  let isMuted = false;
  let whisperHideTimer: ReturnType<typeof setTimeout> | null = null;

  for (const nodeId of NODE_IDS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ch-hud-node-btn';
    btn.textContent = `D${nodeId}`;
    btn.addEventListener('click', () => {
      if (btn.disabled || !isHudNodeUnlocked(nodeId, unlockedNodeIds)) return;
      selectNodeCb?.(nodeId);
    });
    nodeRow.append(btn);
    nodeButtons.set(nodeId, btn);
  }

  const waveWindRow = document.createElement('div');
  waveWindRow.className = 'ch-hud-meta-row';

  const waveLabel = document.createElement('span');
  waveLabel.className = 'ch-hud-wave';

  const windLabel = document.createElement('span');
  windLabel.className = 'ch-hud-wind';

  waveWindRow.append(waveLabel, windLabel);
  topLeft.append(nodeRow, waveWindRow);

  // Bottom-left: Hunter HP (3 seals) + Armor + Quiver (5 steel / twig bar) + Focus bar
  const bottomLeft = document.createElement('section');
  bottomLeft.className = 'ch-hud-bottom-left';

  const hpRow = document.createElement('div');
  hpRow.className = 'ch-hud-hp-row';
  const hpSeals: HTMLSpanElement[] = [];
  for (let i = 0; i < 3; i++) {
    const seal = document.createElement('span');
    seal.className = 'ch-hp-seal';
    hpRow.append(seal);
    hpSeals.push(seal);
  }
  const armorBadge = document.createElement('span');
  armorBadge.className = 'ch-armor-badge';
  armorBadge.hidden = true;
  hpRow.append(armorBadge);

  const quiverRow = document.createElement('div');
  quiverRow.className = 'ch-hud-quiver-row';
  const arrowSlots: HTMLSpanElement[] = [];
  for (let i = 0; i < QUIVER_SLOT_COUNT; i++) {
    const slot = document.createElement('span');
    slot.className = 'ch-arrow-slot';
    quiverRow.append(slot);
    arrowSlots.push(slot);
  }

  const boneSingleArrowWarn = document.createElement('span');
  boneSingleArrowWarn.className = 'ch-bone-single-warn';
  boneSingleArrowWarn.textContent = t('hud.boneSingleArrowWarn');
  boneSingleArrowWarn.hidden = true;

  const twigTrack = document.createElement('div');
  twigTrack.className = 'ch-twig-track';
  twigTrack.hidden = true;
  const twigFill = document.createElement('div');
  twigFill.className = 'ch-twig-fill';
  twigTrack.append(twigFill);

  const focusTrack = document.createElement('div');
  focusTrack.className = 'ch-focus-track';
  const focusFill = document.createElement('div');
  focusFill.className = 'ch-focus-fill';
  focusTrack.append(focusFill);

  bottomLeft.append(hpRow, quiverRow, boneSingleArrowWarn, twigTrack, focusTrack);

  // Bottom-center: 3 Bow slots + Right-click Disruptor ring
  const bottomCenter = document.createElement('section');
  bottomCenter.className = 'ch-hud-bottom-center';

  const bowButtons = new Map<
    BowId,
    {
      btn: HTMLButtonElement;
      label: HTMLSpanElement;
      ammoBadge: HTMLSpanElement | null;
      lockIcon: SVGSVGElement;
    }
  >();
  for (const slot of BOW_SLOTS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ch-bow-slot';

    const key = document.createElement('span');
    key.className = 'ch-bow-key';
    key.textContent = `[${slot.keyLabel}]`;

    const label = document.createElement('span');
    label.className = 'ch-bow-name';
    label.textContent = t(slot.localeKey);

    let ammoBadge: HTMLSpanElement | null = null;
    if (slot.id === 'bone') {
      ammoBadge = document.createElement('span');
      ammoBadge.className = 'ch-bow-ammo-badge';
      ammoBadge.textContent = t('hud.ammoCostTwo');
    }

    const lockIcon = createLockSvg();
    lockIcon.style.display = 'none';

    if (ammoBadge) {
      btn.append(key, label, ammoBadge, lockIcon);
    } else {
      btn.append(key, label, lockIcon);
    }
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      selectBowCb?.(slot.id);
    });
    bottomCenter.append(btn);
    bowButtons.set(slot.id, { btn, label, ammoBadge, lockIcon });
  }

  const disruptorWrap = document.createElement('div');
  disruptorWrap.className = 'ch-disruptor-wrap';

  const disruptorRing = document.createElement('div');
  disruptorRing.className = 'ch-disruptor-ring';
  const disruptorText = document.createElement('span');
  disruptorText.className = 'ch-disruptor-text';
  disruptorText.textContent = t('hud.rmb');
  const disruptorLockIcon = createLockSvg();
  disruptorLockIcon.style.display = 'none';
  disruptorRing.append(disruptorText, disruptorLockIcon);

  const disruptorLockLabel = document.createElement('span');
  disruptorLockLabel.className = 'ch-disruptor-lock-label';
  disruptorLockLabel.textContent = t('hud.lockedShort');
  disruptorLockLabel.hidden = true;

  disruptorWrap.append(disruptorRing, disruptorLockLabel);
  bottomCenter.append(disruptorWrap);

  // Outcome overlay (Defeat with lore-000.png / Victory banner)
  const outcomeOverlay = document.createElement('div');
  outcomeOverlay.className = 'ch-outcome-overlay';
  outcomeOverlay.hidden = true;

  const outcomeCard = document.createElement('div');
  outcomeCard.className = 'ch-outcome-card';

  const outcomeImage = document.createElement('img');
  outcomeImage.className = 'ch-outcome-art';
  outcomeImage.src = `${import.meta.env.BASE_URL || '/'}assets/sprites/lore-000.png`;
  outcomeImage.alt = '';

  const outcomeTitle = document.createElement('h2');
  outcomeTitle.className = 'ch-outcome-title';

  const outcomeNearMiss = document.createElement('p');
  outcomeNearMiss.className = 'ch-outcome-nearmiss';
  outcomeNearMiss.hidden = true;

  const outcomeDetail = document.createElement('p');
  outcomeDetail.className = 'ch-outcome-detail';
  outcomeDetail.hidden = true;

  const outcomeTip = document.createElement('p');
  outcomeTip.className = 'ch-outcome-tip';
  outcomeTip.hidden = true;

  const outcomeActions = document.createElement('div');
  outcomeActions.className = 'ch-outcome-actions';

  const retryButton = document.createElement('button');
  retryButton.type = 'button';
  retryButton.className = 'ch-outcome-btn ch-outcome-btn--gold';
  retryButton.textContent = t('combat.retryPrompt');
  retryButton.addEventListener('click', () => {
    retryCb?.();
  });

  const returnMapButton = document.createElement('button');
  returnMapButton.type = 'button';
  returnMapButton.className = 'ch-outcome-btn';
  returnMapButton.textContent = t('pause.returnMap');
  returnMapButton.addEventListener('click', () => {
    returnMapCb?.();
  });

  const nextNodeButton = document.createElement('button');
  nextNodeButton.type = 'button';
  nextNodeButton.className = 'ch-outcome-btn ch-outcome-btn--gold';
  nextNodeButton.textContent = t('hud.nextNode');
  let currentNodeId = 1;
  nextNodeButton.addEventListener('click', () => {
    const nextId = currentNodeId < 4 ? currentNodeId + 1 : 1;
    selectNodeCb?.(nextId);
  });

  outcomeActions.append(retryButton, returnMapButton, nextNodeButton);
  outcomeCard.append(
    outcomeImage,
    outcomeTitle,
    outcomeNearMiss,
    outcomeDetail,
    outcomeTip,
    outcomeActions,
  );
  outcomeOverlay.append(outcomeCard);

  // Top-right minimal Mute button [M], Iron Seals badge & Equipped Relic seals
  const topRight = document.createElement('section');
  topRight.className = 'ch-hud-top-right';

  const muteButton = document.createElement('button');
  muteButton.type = 'button';
  muteButton.className = 'ch-hud-mute-btn';
  muteButton.textContent = t('audio.mute');
  muteButton.addEventListener('click', () => {
    toggleMuteCb?.();
  });

  const ironSealsBadge = document.createElement('span');
  ironSealsBadge.className = 'ch-hud-seals-badge';
  ironSealsBadge.textContent = t('map.ironSeals', { count: 0, max: 3 });

  const relicStrip = document.createElement('div');
  relicStrip.className = 'ch-hud-relics';
  relicStrip.hidden = true;

  topRight.append(muteButton, ironSealsBadge, relicStrip);

  // Bottom-right unobtrusive controls hint
  const controlsHint = document.createElement('div');
  controlsHint.className = 'ch-hud-controls-hint';
  controlsHint.textContent = t('hud.controlsHint');

  // Diegetic Crow Whisper subtitle (Cormorant Garamond italic, ink-fade)
  const whisperEl = document.createElement('div');
  whisperEl.className = 'ch-whisper-subtitle';
  whisperEl.setAttribute('aria-live', 'polite');

  // Diegetic world/reticle/quiver-anchored micro-cue (OnboardingDirector)
  const microCueEl = document.createElement('div');
  microCueEl.className = 'ch-micro-cue';
  microCueEl.hidden = true;
  microCueEl.setAttribute('aria-live', 'polite');
  const microCueKey = document.createElement('kbd');
  microCueKey.className = 'ch-micro-cue-key';
  microCueKey.hidden = true;
  const microCueText = document.createElement('span');
  microCueText.className = 'ch-micro-cue-text';
  microCueEl.append(microCueKey, microCueText);

  // Non-intrusive 1.2s inter-wave ink ribbon (upper third, never blocks reticle)
  const waveBannerEl = document.createElement('div');
  waveBannerEl.className = 'ch-wave-banner';
  waveBannerEl.hidden = true;
  waveBannerEl.setAttribute('aria-live', 'polite');
  let waveBannerTimer: ReturnType<typeof setTimeout> | null = null;
  let lastWaveBannerKey = '';

  // Subtle breathing crimson Last Breath (1 HP) edge vignette
  const lastBreathVignetteEl = document.createElement('div');
  lastBreathVignetteEl.className = 'ch-last-breath-vignette';
  lastBreathVignetteEl.hidden = true;
  lastBreathVignetteEl.setAttribute('aria-hidden', 'true');

  // Delicate ink + old-gold Focus slow-motion edge vignette (always mounted for smooth fade)
  const focusVignetteEl = document.createElement('div');
  focusVignetteEl.className = 'ch-focus-vignette';
  focusVignetteEl.setAttribute('aria-hidden', 'true');

  // Boss-only top-center gothic engraving bar (NEVER shown for regular crows)
  const bossBar = document.createElement('section');
  bossBar.className = 'ch-boss-bar';
  bossBar.hidden = true;

  const bossHeader = document.createElement('div');
  bossHeader.className = 'ch-boss-header';
  const bossTitleGroup = document.createElement('span');
  bossTitleGroup.className = 'ch-boss-title-group';
  const bossTensionDot = document.createElement('span');
  bossTensionDot.className = 'ch-boss-tension-dot';
  bossTensionDot.setAttribute('aria-hidden', 'true');
  const bossName = document.createElement('span');
  bossName.className = 'ch-boss-name';
  bossTitleGroup.append(bossTensionDot, bossName);
  const bossStatus = document.createElement('span');
  bossStatus.className = 'ch-boss-status';
  bossHeader.append(bossTitleGroup, bossStatus);

  const bossTrack = document.createElement('div');
  bossTrack.className = 'ch-boss-track';
  const bossFill = document.createElement('div');
  bossFill.className = 'ch-boss-fill';
  const bossPhaseNotch = document.createElement('span');
  bossPhaseNotch.className = 'ch-boss-phase-notch';
  bossTrack.append(bossFill, bossPhaseNotch);

  const bossSubTrack = document.createElement('div');
  bossSubTrack.className = 'ch-boss-subtrack';
  bossSubTrack.hidden = true;
  const bossSubFill = document.createElement('div');
  bossSubFill.className = 'ch-boss-subfill';
  bossSubTrack.append(bossSubFill);

  bossBar.append(bossHeader, bossTrack, bossSubTrack);

  root.append(
    topLeft,
    bossBar,
    topRight,
    whisperEl,
    microCueEl,
    waveBannerEl,
    focusVignetteEl,
    lastBreathVignetteEl,
    bottomLeft,
    bottomCenter,
    controlsHint,
    outcomeOverlay,
  );
  container.appendChild(root);

  // Dirty-check caches to avoid unnecessary 60 Hz DOM layout/style writes
  let lastWaveText = '';
  let lastWindText = '';
  let lastFocusPct = -1;
  let lastTwigPct = -1;
  let lastDisruptorDeg = -1;
  let lastBossPct = -1;
  let lastBossSubPct = -1;
  let lastBossStatusText = '';
  let lastSealsText = '';
  let lastRelicsKey = '';
  let lastOutcome: ArenaSnapshot['outcome'] | null = null;
  let lastSnapshot: ArenaSnapshot | null = null;
  let lastMeta: ArenaHudContextMeta | undefined;
  let lastDefeatLocalized: HudLocalizedText | null = null;
  let lastDefeatInsight: HudDefeatInsight | null = null;
  let lastWhisperLocalized: HudLocalizedText | null = null;

  const ensureQuiverSlotCount = (targetCount: number): void => {
    const clamped = Math.max(QUIVER_SLOT_COUNT, Math.min(12, Math.floor(targetCount)));
    while (arrowSlots.length < clamped) {
      const slot = document.createElement('span');
      slot.className = 'ch-arrow-slot';
      quiverRow.append(slot);
      arrowSlots.push(slot);
    }
    while (arrowSlots.length > clamped) {
      const popped = arrowSlots.pop();
      popped?.remove();
    }
  };

  const refreshLocaleLabels = (): void => {
    for (const slot of BOW_SLOTS) {
      const entry = bowButtons.get(slot.id);
      if (entry) {
        entry.label.textContent = t(slot.localeKey);
        if (entry.ammoBadge) {
          entry.ammoBadge.textContent = t('hud.ammoCostTwo');
        }
      }
    }
    boneSingleArrowWarn.textContent = t('hud.boneSingleArrowWarn');
    disruptorText.textContent = t('hud.rmb');
    disruptorLockLabel.textContent = t('hud.lockedShort');
    controlsHint.textContent = t('hud.controlsHint');
    retryButton.textContent = t('combat.retryPrompt');
    returnMapButton.textContent = t('pause.returnMap');
    nextNodeButton.textContent = t('hud.nextNode');
    muteButton.textContent = isMuted ? t('audio.unmute') : t('audio.mute');
    if (lastDefeatLocalized) {
      outcomeDetail.textContent = t(
        lastDefeatLocalized.key,
        lastDefeatLocalized.params,
      );
    }
    if (lastDefeatInsight) {
      outcomeNearMiss.textContent = t(
        lastDefeatInsight.nearMissKey,
        lastDefeatInsight.nearMissParams,
      );
      outcomeTip.textContent = t(lastDefeatInsight.tipKey);
    }
    if (lastWhisperLocalized && whisperHideTimer !== null) {
      whisperEl.textContent = t(
        lastWhisperLocalized.key,
        lastWhisperLocalized.params,
      );
    }
    // Force localized dynamic strings to refresh on next/current snapshot
    lastWaveText = '';
    lastWindText = '';
    lastBossStatusText = '';
    lastSealsText = '';
    lastRelicsKey = '';
    lastOutcome = null;
    if (lastSnapshot) {
      update(lastSnapshot, lastMeta);
    }
  };

  let disposed = false;

  const update = (
    snapshot: ArenaSnapshot,
    meta?: ArenaHudContextMeta,
  ): void => {
    if (disposed) return;
    lastSnapshot = snapshot;
    if (meta !== undefined) {
      lastMeta = meta;
    }
    const effectiveMeta = meta ?? lastMeta;
    ensureQuiverSlotCount(snapshot.quiver.maxSteelArrows);
    const readout = computeHudCombatReadoutState(
      snapshot,
      effectiveMeta,
      arrowSlots.length,
    );

    currentNodeId = snapshot.wave.nodeId;
    for (const [nodeId, btn] of nodeButtons) {
      btn.classList.toggle('ch-hud-node-btn--active', nodeId === currentNodeId);
      btn.disabled = !isHudNodeUnlocked(nodeId, unlockedNodeIds);
    }

    const bossReadout = computeBossHudReadoutState(snapshot);

    const waveDisplay = Math.min(
      snapshot.wave.totalWaves,
      snapshot.wave.currentWaveIndex + 1,
    );
    const waveText = bossReadout.visible
      ? t('hud.bossWaveLabel', {
          phase: bossReadout.phase === 2 ? 'II' : 'I',
        })
      : t('hud.waveLabel', {
          current: waveDisplay,
          total: snapshot.wave.totalWaves,
          crows: snapshot.crows.length,
        });
    if (waveText !== lastWaveText) {
      lastWaveText = waveText;
      waveLabel.textContent = waveText;
    }

    // 1.2s wave transition ribbon when advancing into Wave 2+ (suppressed on Boss arena)
    const waveBannerKey = `${snapshot.wave.nodeId}:${snapshot.wave.currentWaveIndex}`;
    if (waveBannerKey !== lastWaveBannerKey) {
      const prevNode = lastWaveBannerKey.split(':')[0];
      lastWaveBannerKey = waveBannerKey;
      if (
        !bossReadout.visible &&
        prevNode === String(snapshot.wave.nodeId) &&
        snapshot.wave.currentWaveIndex > 0 &&
        snapshot.outcome === 'ongoing'
      ) {
        const isParryBeat =
          snapshot.wave.nodeId === 1 && snapshot.wave.currentWaveIndex === 2;
        waveBannerEl.textContent = t(
          isParryBeat ? 'hud.waveBannerParry' : 'hud.waveBanner',
          { wave: waveDisplay, total: snapshot.wave.totalWaves },
        );
        waveBannerEl.hidden = false;
        if (waveBannerTimer !== null) clearTimeout(waveBannerTimer);
        waveBannerTimer = setTimeout(() => {
          waveBannerTimer = null;
          waveBannerEl.hidden = true;
        }, 1200);
      } else {
        waveBannerEl.hidden = true;
      }
    } else if (bossReadout.visible && !waveBannerEl.hidden) {
      waveBannerEl.hidden = true;
    }

    lastBreathVignetteEl.hidden = !(
      snapshot.hunter.isLastBreath && snapshot.outcome === 'ongoing'
    );
    focusVignetteEl.classList.toggle(
      'ch-focus-vignette--active',
      snapshot.focusAndParry.focusActive && snapshot.outcome === 'ongoing',
    );

    let windText: string;
    let windActive = false;
    if (
      !snapshot.wind.enabled ||
      snapshot.wind.phase === 'calm' ||
      snapshot.wind.phase === 'disabled'
    ) {
      windText = t('hud.windCalm');
    } else {
      const dir = snapshot.wind.upcomingDirection > 0 ? '→' : '←';
      windText =
        snapshot.wind.phase === 'telegraph'
          ? t('hud.windTelegraph', { dir })
          : t('hud.windGust', { dir });
      windActive = true;
    }
    if (windText !== lastWindText) {
      lastWindText = windText;
      windLabel.textContent = windText;
      windLabel.classList.toggle('ch-hud-wind--active', windActive);
    }

    // Hunter HP seals + Last Breath pulse
    for (let i = 0; i < hpSeals.length; i++) {
      const seal = hpSeals[i]!;
      const filled = i < snapshot.hunter.hp;
      seal.classList.toggle('ch-hp-seal--filled', filled);
      seal.classList.toggle(
        'ch-hp-seal--pulse',
        filled && snapshot.hunter.isLastBreath,
      );
    }

    if (snapshot.hunter.armorCharges > 0) {
      armorBadge.hidden = false;
      const armorText = `+${snapshot.hunter.armorCharges}`;
      if (armorBadge.textContent !== armorText) {
        armorBadge.textContent = armorText;
      }
    } else {
      armorBadge.hidden = true;
    }

    // Quiver slots (5 steel arrows / 2-arrow cost preview / last-steel & empty drama / twig bar)
    quiverRow.classList.toggle(
      'ch-quiver--empty',
      snapshot.quiver.steelArrows === 0,
    );
    for (let i = 0; i < arrowSlots.length; i++) {
      const slot = arrowSlots[i]!;
      slot.classList.toggle(
        'ch-arrow-slot--filled',
        i < snapshot.quiver.steelArrows,
      );
      slot.classList.toggle(
        'ch-arrow-slot--last-steel',
        snapshot.quiver.steelArrows === 1 && i === 0,
      );
      slot.classList.toggle(
        'ch-quiver-arrow--cost-preview',
        readout.previewArrowIndices.includes(i),
      );
    }
    boneSingleArrowWarn.hidden = !readout.showBoneSingleArrowWarn;

    if (snapshot.quiver.steelArrows === 0) {
      twigTrack.hidden = false;
      const ratio = snapshot.quiver.twigReady
        ? 1
        : Math.max(
            0,
            Math.min(
              1,
              1 -
                snapshot.quiver.twigCraftRemainingSec /
                  Math.max(0.01, snapshot.quiver.twigCraftDurationSec),
            ),
          );
      const twigPct = Math.round(ratio * 100);
      if (twigPct !== lastTwigPct) {
        lastTwigPct = twigPct;
        twigFill.style.width = `${twigPct}%`;
      }
    } else {
      twigTrack.hidden = true;
      lastTwigPct = -1;
    }

    // Focus Lock bar
    const focusPct = Math.round(
      Math.max(0, Math.min(1, snapshot.focusAndParry.focusRatio)) * 100,
    );
    if (focusPct !== lastFocusPct) {
      lastFocusPct = focusPct;
      focusFill.style.width = `${focusPct}%`;
    }
    focusTrack.classList.toggle(
      'ch-focus-track--active',
      snapshot.focusAndParry.focusActive,
    );

    // Bow slots (truthful locks, Bone 2-arrow badge, recovery lock bar)
    for (const bowState of readout.bows) {
      const entry = bowButtons.get(bowState.id);
      if (!entry) continue;
      entry.btn.classList.toggle('ch-bow-slot--active', bowState.active);
      entry.btn.classList.toggle('ch-bow-slot--locked', !bowState.unlocked);
      entry.btn.classList.toggle(
        'ch-bow-slot--recovering',
        bowState.recoveryRatio > 0,
      );
      entry.btn.disabled = !bowState.unlocked;
      entry.btn.setAttribute(
        'aria-disabled',
        bowState.unlocked ? 'false' : 'true',
      );
      entry.btn.style.setProperty(
        '--ch-recovery-ratio',
        bowState.recoveryRatio.toFixed(3),
      );
      entry.lockIcon.style.display = bowState.unlocked ? 'none' : '';
      if (entry.ammoBadge) {
        entry.ammoBadge.hidden = !bowState.showAmmoCostTwo;
      }
    }

    // Disruptor ring (conic progress fill + truthful locked state, dirty-checked)
    const ratio = readout.disruptorUnlocked
      ? Math.max(0, Math.min(1, snapshot.disruptor.readyRatio))
      : 0;
    const deg = Math.round(ratio * 360);
    if (deg !== lastDisruptorDeg) {
      lastDisruptorDeg = deg;
      disruptorRing.style.background = `conic-gradient(var(--color-ice-cyan) ${deg}deg, rgba(107, 107, 112, 0.28) ${deg}deg)`;
    }
    disruptorRing.classList.toggle(
      'ch-disruptor-ring--ready',
      readout.disruptorReady,
    );
    disruptorRing.classList.toggle(
      'ch-disruptor--locked',
      !readout.disruptorUnlocked,
    );
    disruptorRing.setAttribute(
      'aria-disabled',
      readout.disruptorUnlocked ? 'false' : 'true',
    );
    disruptorRing.title = readout.disruptorUnlocked
      ? t('hud.rmb')
      : t('hud.disruptorLocked');
    disruptorText.hidden = !readout.disruptorUnlocked;
    disruptorLockIcon.style.display = readout.disruptorUnlocked ? 'none' : '';
    disruptorLockLabel.hidden = readout.disruptorUnlocked;

    // Iron Seals badge & Equipped Relic seals (dirty-checked, reflects +1 upgraded state)
    const sealsText = t('map.ironSeals', {
      count: readout.ironSealCount,
      max: readout.maxIronSeals,
    });
    if (sealsText !== lastSealsText) {
      lastSealsText = sealsText;
      ironSealsBadge.textContent = sealsText;
    }

    const upgradedIds = effectiveMeta?.upgradedRelicIds ?? [];
    const relicsKey = `${readout.equippedRelicIds.join('|')}#${upgradedIds.join('|')}`;
    if (relicsKey !== lastRelicsKey) {
      lastRelicsKey = relicsKey;
      relicStrip.innerHTML = '';
      if (readout.equippedRelicIds.length === 0) {
        relicStrip.hidden = true;
      } else {
        relicStrip.hidden = false;
        const upTag = t('camp.upgradedShort');
        for (const relicId of readout.equippedRelicIds) {
          const fullName = t(`relic.${relicId}.name` as TranslationKey);
          const isUp = upgradedIds.includes(relicId);
          const labelWithTier = isUp ? `${fullName} (${upTag})` : fullName;
          const seal = document.createElement('span');
          seal.className = `ch-hud-relic-seal${isUp ? ' ch-hud-relic-seal--upgraded' : ''}`;
          seal.dataset.relicId = relicId;
          seal.title = labelWithTier;
          seal.setAttribute('aria-label', labelWithTier);
          seal.textContent = isUp
            ? `${buildRelicMonogram(fullName)}+`
            : buildRelicMonogram(fullName);
          relicStrip.append(seal);
        }
      }
    }

    // Boss-only bar (strictly visible only when a Boss is active)
    if (bossReadout.visible && bossReadout.statusLocaleKey) {
      bossBar.hidden = false;
      bossName.textContent = t('boss.blindBell.name');
      const bossPct = Math.round(bossReadout.hpRatio * 100);
      if (bossPct !== lastBossPct) {
        lastBossPct = bossPct;
        bossFill.style.width = `${bossPct}%`;
      }

      bossPhaseNotch.hidden = !bossReadout.showPhase2Notch;
      bossPhaseNotch.classList.toggle(
        'ch-boss-phase-notch--broken',
        bossReadout.phase2NotchBroken,
      );

      bossBar.classList.toggle('ch-boss-bar--phase2', bossReadout.phase === 2);
      bossBar.classList.toggle(
        'ch-boss-bar--phase-transition',
        bossReadout.statusMode === 'phase_transition',
      );
      bossBar.classList.toggle(
        'ch-boss-bar--double-dive',
        bossReadout.statusMode === 'double_dive',
      );
      bossBar.classList.toggle(
        'ch-boss-bar--deafened',
        bossReadout.statusMode === 'deafened',
      );
      bossBar.classList.toggle(
        'ch-boss-bar--parry-staggered',
        bossReadout.statusMode === 'parry_staggered',
      );
      bossBar.classList.toggle(
        'ch-boss-bar--diving',
        bossReadout.statusMode === 'diving',
      );
      bossBar.classList.toggle(
        'ch-boss-bar--tension-warning',
        bossReadout.soundTension === 'warning',
      );
      bossBar.classList.toggle(
        'ch-boss-bar--tension-triggered',
        bossReadout.soundTension === 'triggered',
      );

      bossTensionDot.classList.toggle(
        'ch-boss-tension-dot--warning',
        bossReadout.soundTension === 'warning',
      );
      bossTensionDot.classList.toggle(
        'ch-boss-tension-dot--triggered',
        bossReadout.soundTension === 'triggered',
      );

      const statusText = t(bossReadout.statusLocaleKey);
      if (statusText !== lastBossStatusText) {
        lastBossStatusText = statusText;
        bossStatus.textContent = statusText;
      }

      if (bossReadout.subBarMode === 'none') {
        bossSubTrack.hidden = true;
        lastBossSubPct = -1;
      } else {
        bossSubTrack.hidden = false;
        bossSubTrack.classList.toggle(
          'ch-boss-subtrack--deafen-cap',
          bossReadout.subBarMode === 'deafen_cap',
        );
        bossSubTrack.classList.toggle(
          'ch-boss-subtrack--parry-stagger',
          bossReadout.subBarMode === 'parry_stagger',
        );
        bossSubTrack.classList.toggle(
          'ch-boss-subtrack--phase-lock',
          bossReadout.subBarMode === 'phase_lock',
        );
        const subPct = Math.round(bossReadout.subBarRatio * 100);
        if (subPct !== lastBossSubPct) {
          lastBossSubPct = subPct;
          bossSubFill.style.width = `${subPct}%`;
        }
      }
    } else if (!bossBar.hidden) {
      bossBar.hidden = true;
      bossSubTrack.hidden = true;
      lastBossPct = -1;
      lastBossSubPct = -1;
      lastBossStatusText = '';
    }

    // Outcome overlay (dirty-checked)
    if (snapshot.outcome !== lastOutcome) {
      lastOutcome = snapshot.outcome;
      if (snapshot.outcome === 'ongoing') {
        outcomeOverlay.hidden = true;
      } else if (snapshot.outcome === 'defeat') {
        outcomeOverlay.hidden = false;
        outcomeImage.hidden = false;
        outcomeTitle.textContent = t('hud.defeatTitle');
        outcomeTitle.className = 'ch-outcome-title ch-outcome-title--defeat';
        nextNodeButton.hidden = true;
      } else if (useExternalVictoryCard) {
        outcomeOverlay.hidden = true;
        outcomeNearMiss.hidden = true;
        outcomeTip.hidden = true;
      } else {
        outcomeOverlay.hidden = false;
        outcomeImage.hidden = true;
        outcomeNearMiss.hidden = true;
        outcomeTip.hidden = true;
        outcomeTitle.textContent = t('hud.victoryTitle');
        outcomeTitle.className = 'ch-outcome-title ch-outcome-title--victory';
        nextNodeButton.hidden = currentNodeId >= 4;
      }
    }
  };

  const unsubscribeLocale = subscribeLocale(refreshLocaleLabels);

  const setMuted = (muted: boolean): void => {
    isMuted = muted;
    muteButton.textContent = isMuted ? t('audio.unmute') : t('audio.mute');
    muteButton.classList.toggle('ch-hud-mute-btn--muted', isMuted);
  };

  const showWhisper = (
    text: string,
    durationSec = 3.2,
    localized: HudLocalizedText | null = null,
  ): void => {
    if (disposed) return;
    if (whisperHideTimer !== null) {
      clearTimeout(whisperHideTimer);
      whisperHideTimer = null;
    }
    if (waveBannerTimer !== null) {
      clearTimeout(waveBannerTimer);
      waveBannerTimer = null;
    }
    lastWhisperLocalized = localized;
    whisperEl.textContent = localized
      ? t(localized.key, localized.params)
      : text;
    whisperEl.classList.add('ch-whisper-subtitle--visible');
    const ms = Math.max(800, Math.round(durationSec * 1000));
    whisperHideTimer = setTimeout(() => {
      whisperHideTimer = null;
      lastWhisperLocalized = null;
      whisperEl.classList.remove('ch-whisper-subtitle--visible');
    }, ms);
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (whisperHideTimer !== null) {
      clearTimeout(whisperHideTimer);
      whisperHideTimer = null;
    }
    if (waveBannerTimer !== null) {
      clearTimeout(waveBannerTimer);
      waveBannerTimer = null;
    }
    unsubscribeLocale();
    root.remove();
  };

  const setVisible = (visible: boolean): void => {
    root.hidden = !visible;
  };

  const setNodeSelectorVisible = (visible: boolean): void => {
    nodeRow.hidden = !visible;
  };

  const setUnlockedNodeIds = (nextIds: readonly number[] | null): void => {
    unlockedNodeIds = nextIds ? [...nextIds] : null;
    for (const [nodeId, btn] of nodeButtons) {
      btn.disabled = !isHudNodeUnlocked(nodeId, unlockedNodeIds);
    }
  };

  const setDefeatDetails = (
    detailText: string | null,
    localized: HudLocalizedText | null = null,
  ): void => {
    lastDefeatLocalized = localized;
    if (localized) {
      outcomeDetail.hidden = false;
      outcomeDetail.textContent = t(localized.key, localized.params);
    } else if (detailText) {
      outcomeDetail.hidden = false;
      outcomeDetail.textContent = detailText;
    } else {
      outcomeDetail.hidden = true;
      outcomeDetail.textContent = '';
    }
  };

  const setDefeatInsight = (insight: HudDefeatInsight | null): void => {
    lastDefeatInsight = insight;
    if (!insight) {
      outcomeNearMiss.hidden = true;
      outcomeNearMiss.textContent = '';
      outcomeNearMiss.classList.remove('ch-outcome-nearmiss--close');
      outcomeTip.hidden = true;
      outcomeTip.textContent = '';
      return;
    }
    outcomeNearMiss.hidden = false;
    outcomeNearMiss.textContent = t(insight.nearMissKey, insight.nearMissParams);
    outcomeNearMiss.classList.toggle('ch-outcome-nearmiss--close', insight.isCloseCall);
    outcomeTip.hidden = false;
    outcomeTip.textContent = t(insight.tipKey);
  };

  const setUseExternalVictoryCard = (enabled: boolean): void => {
    useExternalVictoryCard = enabled;
  };

  let lastMicroCueKey = '';
  const setMicroCue = (cue: HudMicroCueView | null): void => {
    if (!cue) {
      if (!microCueEl.hidden) {
        microCueEl.hidden = true;
        lastMicroCueKey = '';
      }
      return;
    }
    const sig = `${cue.lessonId}|${cue.text}|${cue.keyBadge ?? ''}|${cue.accent}|${cue.anchor}`;
    if (sig !== lastMicroCueKey) {
      lastMicroCueKey = sig;
      microCueText.textContent = cue.text;
      if (cue.keyBadge) {
        microCueKey.textContent = cue.keyBadge;
        microCueKey.hidden = false;
      } else {
        microCueKey.hidden = true;
      }
      microCueEl.classList.remove(
        'ch-micro-cue--gold',
        'ch-micro-cue--cyan',
        'ch-micro-cue--paper',
        'ch-micro-cue--quiver',
      );
      microCueEl.classList.add(`ch-micro-cue--${cue.accent}`);
      if (cue.anchor === 'quiver') {
        microCueEl.classList.add('ch-micro-cue--quiver');
      }
    }
    microCueEl.hidden = false;
    if (cue.anchor === 'quiver') {
      microCueEl.style.left = '';
      microCueEl.style.top = '';
      microCueEl.style.transform = '';
    } else {
      const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const h = typeof window !== 'undefined' ? window.innerHeight : 720;
      const rawX = cue.screenX ?? w * 0.5;
      const rawY = cue.screenY ?? h * 0.5;
      const measuredW = microCueEl.offsetWidth || DEFAULT_MICRO_CUE_WIDTH_PX;
      const measuredH = microCueEl.offsetHeight || DEFAULT_MICRO_CUE_HEIGHT_PX;
      const clamped = clampMicroCuePosition(rawX, rawY, w, h, measuredW, measuredH);
      microCueEl.style.left = '0px';
      microCueEl.style.top = '0px';
      microCueEl.style.transform = `translate3d(${clamped.x}px, ${clamped.y}px, 0) translate(-50%, -100%)`;
    }
  };

  return {
    update,
    setVisible,
    setNodeSelectorVisible,
    setUnlockedNodeIds,
    setDefeatDetails,
    setDefeatInsight,
    setUseExternalVictoryCard,
    setMicroCue,
    onSelectNode: (cb) => {
      selectNodeCb = cb;
    },
    onSelectBow: (cb) => {
      selectBowCb = cb;
    },
    onRetry: (cb) => {
      retryCb = cb;
    },
    onReturnMap: (cb) => {
      returnMapCb = cb;
    },
    onToggleMute: (cb) => {
      toggleMuteCb = cb;
    },
    setMuted,
    showWhisper,
    dispose,
  };
}
