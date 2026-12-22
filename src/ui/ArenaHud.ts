import type { ArenaSnapshot } from '../core/ArenaSimulation';
import type { BowId } from '../core/schemas/gameDataSchemas';
import { subscribeLocale, t } from './i18n';

export interface ArenaHud {
  update(snapshot: ArenaSnapshot): void;
  setVisible(visible: boolean): void;
  setNodeSelectorVisible(visible: boolean): void;
  setUnlockedNodeIds(nodeIds: readonly number[] | null): void;
  setDefeatDetails(detailText: string | null): void;
  setUseExternalVictoryCard(enabled: boolean): void;
  onSelectNode(cb: (nodeId: number) => void): void;
  onSelectBow(cb: (bowId: BowId) => void): void;
  onRetry(cb: () => void): void;
  onReturnMap(cb: () => void): void;
  onToggleMute(cb: () => void): void;
  setMuted(muted: boolean): void;
  showWhisper(text: string, durationSec?: number): void;
  dispose(): void;
}

export function isHudNodeUnlocked(
  nodeId: number,
  unlockedNodeIds: readonly number[] | null,
): boolean {
  if (unlockedNodeIds === null) return true;
  return unlockedNodeIds.includes(nodeId);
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
  for (let i = 0; i < 5; i++) {
    const slot = document.createElement('span');
    slot.className = 'ch-arrow-slot';
    quiverRow.append(slot);
    arrowSlots.push(slot);
  }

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

  bottomLeft.append(hpRow, quiverRow, twigTrack, focusTrack);

  // Bottom-center: 3 Bow slots + Right-click Disruptor ring
  const bottomCenter = document.createElement('section');
  bottomCenter.className = 'ch-hud-bottom-center';

  const bowButtons = new Map<
    BowId,
    { btn: HTMLButtonElement; label: HTMLSpanElement }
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

    btn.append(key, label);
    btn.addEventListener('click', () => {
      selectBowCb?.(slot.id);
    });
    bottomCenter.append(btn);
    bowButtons.set(slot.id, { btn, label });
  }

  const disruptorRing = document.createElement('div');
  disruptorRing.className = 'ch-disruptor-ring';
  const disruptorText = document.createElement('span');
  disruptorText.className = 'ch-disruptor-text';
  disruptorText.textContent = 'RMB';
  disruptorRing.append(disruptorText);
  bottomCenter.append(disruptorRing);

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

  const outcomeDetail = document.createElement('p');
  outcomeDetail.className = 'ch-outcome-detail';
  outcomeDetail.hidden = true;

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
  outcomeCard.append(outcomeImage, outcomeTitle, outcomeDetail, outcomeActions);
  outcomeOverlay.append(outcomeCard);

  // Top-right minimal Mute button [M]
  const muteButton = document.createElement('button');
  muteButton.type = 'button';
  muteButton.className = 'ch-hud-mute-btn';
  muteButton.textContent = t('audio.mute');
  muteButton.addEventListener('click', () => {
    toggleMuteCb?.();
  });

  // Diegetic Crow Whisper subtitle (Cormorant Garamond italic, ink-fade)
  const whisperEl = document.createElement('div');
  whisperEl.className = 'ch-whisper-subtitle';
  whisperEl.setAttribute('aria-live', 'polite');

  // Boss-only top-center gothic engraving bar (NEVER shown for regular crows)
  const bossBar = document.createElement('section');
  bossBar.className = 'ch-boss-bar';
  bossBar.hidden = true;

  const bossHeader = document.createElement('div');
  bossHeader.className = 'ch-boss-header';
  const bossName = document.createElement('span');
  bossName.className = 'ch-boss-name';
  const bossStatus = document.createElement('span');
  bossStatus.className = 'ch-boss-status';
  bossHeader.append(bossName, bossStatus);

  const bossTrack = document.createElement('div');
  bossTrack.className = 'ch-boss-track';
  const bossFill = document.createElement('div');
  bossFill.className = 'ch-boss-fill';
  const bossPhaseNotch = document.createElement('span');
  bossPhaseNotch.className = 'ch-boss-phase-notch';
  bossTrack.append(bossFill, bossPhaseNotch);

  bossBar.append(bossHeader, bossTrack);

  root.append(
    topLeft,
    bossBar,
    muteButton,
    whisperEl,
    bottomLeft,
    bottomCenter,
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
  let lastBossStatusText = '';
  let lastOutcome: ArenaSnapshot['outcome'] | null = null;
  let lastSnapshot: ArenaSnapshot | null = null;

  const refreshLocaleLabels = (): void => {
    for (const slot of BOW_SLOTS) {
      const entry = bowButtons.get(slot.id);
      if (entry) {
        entry.label.textContent = t(slot.localeKey);
      }
    }
    retryButton.textContent = t('combat.retryPrompt');
    returnMapButton.textContent = t('pause.returnMap');
    nextNodeButton.textContent = t('hud.nextNode');
    muteButton.textContent = isMuted ? t('audio.unmute') : t('audio.mute');
    // Force localized dynamic strings to refresh on next/current snapshot
    lastWaveText = '';
    lastWindText = '';
    lastBossStatusText = '';
    lastOutcome = null;
    if (lastSnapshot) {
      update(lastSnapshot);
    }
  };

  let disposed = false;

  const update = (snapshot: ArenaSnapshot): void => {
    if (disposed) return;
    lastSnapshot = snapshot;

    currentNodeId = snapshot.wave.nodeId;
    for (const [nodeId, btn] of nodeButtons) {
      btn.classList.toggle('ch-hud-node-btn--active', nodeId === currentNodeId);
      btn.disabled = !isHudNodeUnlocked(nodeId, unlockedNodeIds);
    }

    const waveDisplay = Math.min(
      snapshot.wave.totalWaves,
      snapshot.wave.currentWaveIndex + 1,
    );
    const waveText = t('hud.waveLabel', {
      current: waveDisplay,
      total: snapshot.wave.totalWaves,
      crows: snapshot.crows.length,
    });
    if (waveText !== lastWaveText) {
      lastWaveText = waveText;
      waveLabel.textContent = waveText;
    }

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

    // Quiver slots (5 steel arrows / twig craft progress bar)
    for (let i = 0; i < arrowSlots.length; i++) {
      const slot = arrowSlots[i]!;
      slot.classList.toggle(
        'ch-arrow-slot--filled',
        i < snapshot.quiver.steelArrows,
      );
    }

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

    // Bow slots
    for (const slot of BOW_SLOTS) {
      const entry = bowButtons.get(slot.id);
      if (entry) {
        entry.btn.classList.toggle(
          'ch-bow-slot--active',
          snapshot.activeBowId === slot.id,
        );
      }
    }

    // Disruptor ring (conic progress fill, dirty-checked)
    const ratio = snapshot.disruptor.unlocked
      ? Math.max(0, Math.min(1, snapshot.disruptor.readyRatio))
      : 0;
    const deg = Math.round(ratio * 360);
    if (deg !== lastDisruptorDeg) {
      lastDisruptorDeg = deg;
      disruptorRing.style.background = `conic-gradient(var(--color-ice-cyan) ${deg}deg, rgba(107, 107, 112, 0.28) ${deg}deg)`;
    }
    disruptorRing.classList.toggle(
      'ch-disruptor-ring--ready',
      snapshot.disruptor.unlocked && snapshot.disruptor.ready,
    );

    // Boss-only bar (strictly visible only when a Boss is active)
    if (snapshot.boss && snapshot.boss.active) {
      bossBar.hidden = false;
      bossName.textContent = t('boss.blindBell.name');
      const bossPct = Math.round(
        Math.max(0, Math.min(1, snapshot.boss.hpRatio)) * 100,
      );
      if (bossPct !== lastBossPct) {
        lastBossPct = bossPct;
        bossFill.style.width = `${bossPct}%`;
      }
      bossBar.classList.toggle('ch-boss-bar--deafened', snapshot.boss.isDeafened);
      bossBar.classList.toggle('ch-boss-bar--phase2', snapshot.boss.phase === 2);

      const statusText = snapshot.boss.isDeafened
        ? t('boss.blindBell.deafened')
        : snapshot.boss.state === 'sound_lock'
          ? t('boss.blindBell.soundLock')
          : snapshot.boss.phase === 2
            ? t('boss.blindBell.phase2')
            : t('boss.blindBell.phase1');
      if (statusText !== lastBossStatusText) {
        lastBossStatusText = statusText;
        bossStatus.textContent = statusText;
      }
    } else if (!bossBar.hidden) {
      bossBar.hidden = true;
      lastBossPct = -1;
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
      } else {
        outcomeOverlay.hidden = false;
        outcomeImage.hidden = true;
        outcomeTitle.textContent = t('hud.victoryTitle');
        outcomeTitle.className = 'ch-outcome-title ch-outcome-title--victory';
        nextNodeButton.hidden = false;
      }
    }
  };

  const unsubscribeLocale = subscribeLocale(refreshLocaleLabels);

  const setMuted = (muted: boolean): void => {
    isMuted = muted;
    muteButton.textContent = isMuted ? t('audio.unmute') : t('audio.mute');
    muteButton.classList.toggle('ch-hud-mute-btn--muted', isMuted);
  };

  const showWhisper = (text: string, durationSec = 3.2): void => {
    if (disposed) return;
    if (whisperHideTimer !== null) {
      clearTimeout(whisperHideTimer);
      whisperHideTimer = null;
    }
    whisperEl.textContent = text;
    whisperEl.classList.add('ch-whisper-subtitle--visible');
    const ms = Math.max(800, Math.round(durationSec * 1000));
    whisperHideTimer = setTimeout(() => {
      whisperHideTimer = null;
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

  const setDefeatDetails = (detailText: string | null): void => {
    if (detailText) {
      outcomeDetail.hidden = false;
      outcomeDetail.textContent = detailText;
    } else {
      outcomeDetail.hidden = true;
      outcomeDetail.textContent = '';
    }
  };

  const setUseExternalVictoryCard = (enabled: boolean): void => {
    useExternalVictoryCard = enabled;
  };

  return {
    update,
    setVisible,
    setNodeSelectorVisible,
    setUnlockedNodeIds,
    setDefeatDetails,
    setUseExternalVictoryCard,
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
