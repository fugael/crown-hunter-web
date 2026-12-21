import type { ArenaSnapshot } from '../core/ArenaSimulation';
import type { BowId } from '../core/schemas/gameDataSchemas';
import { subscribeLocale, t } from './i18n';

export interface ArenaHud {
  update(snapshot: ArenaSnapshot): void;
  onSelectNode(cb: (nodeId: number) => void): void;
  onSelectBow(cb: (bowId: BowId) => void): void;
  onRetry(cb: () => void): void;
  dispose(): void;
}

const NODE_IDS = [1, 2, 3, 4] as const;
const BOW_SLOTS: readonly { id: BowId; keyLabel: string; localeKey: 'bow.hunter' | 'bow.willow' | 'bow.bone' }[] = [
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

  for (const nodeId of NODE_IDS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ch-hud-node-btn';
    btn.textContent = `D${nodeId}`;
    btn.addEventListener('click', () => {
      selectNodeCb?.(nodeId);
    });
    nodeRow.append(btn);
    nodeButtons.set(nodeId, btn);
  }

  const waveWindRow = document.createElement('div');
  waveWindRow.className = 'ch-hud-meta-row';

  const waveLabel = document.createElement('span');
  waveLabel.className = 'ch-hud-wave';
  waveLabel.textContent = 'Dalga 1/2';

  const windLabel = document.createElement('span');
  windLabel.className = 'ch-hud-wind';
  windLabel.textContent = 'Sakin';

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

  const bowButtons = new Map<BowId, { btn: HTMLButtonElement; label: HTMLSpanElement }>();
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
  outcomeImage.src = '/assets/sprites/lore-000.png';
  outcomeImage.alt = '';

  const outcomeTitle = document.createElement('h2');
  outcomeTitle.className = 'ch-outcome-title';

  const outcomeActions = document.createElement('div');
  outcomeActions.className = 'ch-outcome-actions';

  const retryButton = document.createElement('button');
  retryButton.type = 'button';
  retryButton.className = 'ch-outcome-btn';
  retryButton.textContent = t('combat.retryPrompt');
  retryButton.addEventListener('click', () => {
    retryCb?.();
  });

  const nextNodeButton = document.createElement('button');
  nextNodeButton.type = 'button';
  nextNodeButton.className = 'ch-outcome-btn ch-outcome-btn--gold';
  nextNodeButton.textContent = 'Sonraki Düğüm';
  let currentNodeId = 1;
  nextNodeButton.addEventListener('click', () => {
    const nextId = currentNodeId < 4 ? currentNodeId + 1 : 1;
    selectNodeCb?.(nextId);
  });

  outcomeActions.append(retryButton, nextNodeButton);
  outcomeCard.append(outcomeImage, outcomeTitle, outcomeActions);
  outcomeOverlay.append(outcomeCard);

  root.append(topLeft, bottomLeft, bottomCenter, outcomeOverlay);
  container.appendChild(root);

  const refreshLocaleLabels = (): void => {
    for (const slot of BOW_SLOTS) {
      const entry = bowButtons.get(slot.id);
      if (entry) {
        entry.label.textContent = t(slot.localeKey);
      }
    }
    retryButton.textContent = t('combat.retryPrompt');
  };
  const unsubscribeLocale = subscribeLocale(refreshLocaleLabels);

  let disposed = false;

  const update = (snapshot: ArenaSnapshot): void => {
    if (disposed) return;

    currentNodeId = snapshot.wave.nodeId;
    for (const [nodeId, btn] of nodeButtons) {
      btn.classList.toggle('ch-hud-node-btn--active', nodeId === currentNodeId);
    }

    const waveDisplay = Math.min(
      snapshot.wave.totalWaves,
      snapshot.wave.currentWaveIndex + 1,
    );
    waveLabel.textContent = `Dalga ${waveDisplay}/${snapshot.wave.totalWaves} · Karga ${snapshot.crows.length}`;

    if (!snapshot.wind.enabled || snapshot.wind.phase === 'calm' || snapshot.wind.phase === 'disabled') {
      windLabel.textContent = 'Sakin';
      windLabel.classList.remove('ch-hud-wind--active');
    } else {
      const arrow = snapshot.wind.upcomingDirection > 0 ? '→' : '←';
      const label = snapshot.wind.phase === 'telegraph' ? 'Esinti' : 'Rüzgâr';
      windLabel.textContent = `${label} ${arrow}`;
      windLabel.classList.add('ch-hud-wind--active');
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
      armorBadge.textContent = `+${snapshot.hunter.armorCharges}`;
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
      twigFill.style.width = `${Math.round(ratio * 100)}%`;
    } else {
      twigTrack.hidden = true;
    }

    // Focus Lock bar
    const focusPct = Math.round(
      Math.max(0, Math.min(1, snapshot.focusAndParry.focusRatio)) * 100,
    );
    focusFill.style.width = `${focusPct}%`;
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

    // Disruptor ring (conic progress fill)
    const ratio = snapshot.disruptor.unlocked
      ? Math.max(0, Math.min(1, snapshot.disruptor.readyRatio))
      : 0;
    const deg = Math.round(ratio * 360);
    disruptorRing.style.background = `conic-gradient(var(--color-ice-cyan) ${deg}deg, rgba(107, 107, 112, 0.28) ${deg}deg)`;
    disruptorRing.classList.toggle(
      'ch-disruptor-ring--ready',
      snapshot.disruptor.unlocked && snapshot.disruptor.ready,
    );

    // Outcome overlay
    if (snapshot.outcome === 'ongoing') {
      outcomeOverlay.hidden = true;
    } else if (snapshot.outcome === 'defeat') {
      outcomeOverlay.hidden = false;
      outcomeImage.hidden = false;
      outcomeTitle.textContent = 'KÜLVADİ SENİ UNUTMADI';
      outcomeTitle.className = 'ch-outcome-title ch-outcome-title--defeat';
      nextNodeButton.hidden = true;
    } else {
      outcomeOverlay.hidden = false;
      outcomeImage.hidden = true;
      outcomeTitle.textContent = 'DÜĞÜM TEMİZLENDİ';
      outcomeTitle.className = 'ch-outcome-title ch-outcome-title--victory';
      nextNodeButton.hidden = false;
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    unsubscribeLocale();
    root.remove();
  };

  return {
    update,
    onSelectNode: (cb) => {
      selectNodeCb = cb;
    },
    onSelectBow: (cb) => {
      selectBowCb = cb;
    },
    onRetry: (cb) => {
      retryCb = cb;
    },
    dispose,
  };
}
