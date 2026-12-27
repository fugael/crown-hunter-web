import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type ArenaSnapshot,
  createArenaSimulation,
} from '../../src/core/ArenaSimulation';
import {
  parseBowsConfig,
  parseCrowsConfig,
  parseEncountersConfig,
  parseRelicsConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';
import encountersRaw from '../../src/data/encounters.json';
import enLocale from '../../src/data/locales/en.json';
import trLocale from '../../src/data/locales/tr.json';
import relicsRaw from '../../src/data/relics.json';
import {
  computeHudCombatReadoutState,
  createArenaHud,
} from '../../src/ui/ArenaHud';
import {
  RETICLE_RECOVERY_CIRCUMFERENCE,
  computeReticleRecoveryVisual,
  createCalligraphicReticle,
} from '../../src/ui/CalligraphicReticle';
import { setLocale } from '../../src/ui/i18n';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);
const encountersConfig = parseEncountersConfig(encountersRaw);
const relicsConfig = parseRelicsConfig(relicsRaw);

type Listener = (event?: unknown) => void;

class FakeClassList {
  private readonly set = new Set<string>();
  add(...tokens: string[]): void {
    for (const t of tokens) this.set.add(t);
  }
  remove(...tokens: string[]): void {
    for (const t of tokens) this.set.delete(t);
  }
  toggle(token: string, force?: boolean): boolean {
    if (force === undefined) {
      if (this.set.has(token)) {
        this.set.delete(token);
        return false;
      }
      this.set.add(token);
      return true;
    }
    if (force) this.set.add(token);
    else this.set.delete(token);
    return force;
  }
  contains(token: string): boolean {
    return this.set.has(token);
  }
}

class FakeStyle {
  private readonly props = new Map<string, string>();
  display = '';
  width = '';
  background = '';
  transform = '';
  setProperty(name: string, value: string): void {
    this.props.set(name, value);
  }
  getPropertyValue(name: string): string {
    return this.props.get(name) ?? '';
  }
}

class FakeElement {
  readonly tagName: string;
  readonly classList = new FakeClassList();
  readonly style = new FakeStyle();
  readonly dataset: Record<string, string> = {};
  readonly children: FakeElement[] = [];
  readonly attrs = new Map<string, string>();
  private readonly listeners = new Map<string, Listener[]>();
  hidden = false;
  disabled = false;
  type = '';
  title = '';
  src = '';
  alt = '';
  textContent = '';

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }

  get className(): string {
    return this.attrs.get('class') ?? '';
  }
  set className(val: string) {
    this.attrs.set('class', val);
    for (const token of val.split(/\s+/)) {
      if (token) this.classList.add(token);
    }
  }

  get innerHTML(): string {
    return '';
  }
  set innerHTML(val: string) {
    if (val === '') {
      this.children.length = 0;
    }
  }

  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }
  appendChild(node: FakeElement): FakeElement {
    this.children.push(node);
    return node;
  }
  remove(): void {
    this.children.length = 0;
  }
  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
    if (name === 'class') {
      for (const token of value.split(/\s+/)) {
        if (token) this.classList.add(token);
      }
    }
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  addEventListener(type: string, cb: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(cb);
    this.listeners.set(type, list);
  }
  removeEventListener(type: string, cb: Listener): void {
    const list = this.listeners.get(type);
    if (!list) return;
    this.listeners.set(
      type,
      list.filter((fn) => fn !== cb),
    );
  }
  dispatchEvent(type: string, event?: unknown): void {
    for (const fn of this.listeners.get(type) ?? []) {
      fn(event);
    }
  }
  closest(): FakeElement | null {
    return null;
  }
}

function findByClass(root: FakeElement, className: string): FakeElement[] {
  const out: FakeElement[] = [];
  if (root.classList.contains(className)) out.push(root);
  for (const child of root.children) {
    out.push(...findByClass(child, className));
  }
  return out;
}

function installFakeDom(): {
  container: FakeElement;
  windowListeners: Map<string, Listener[]>;
  restore: () => void;
} {
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevHtmlEl = Object.getOwnPropertyDescriptor(globalThis, 'HTMLElement');

  const windowListeners = new Map<string, Listener[]>();
  const docListeners = new Map<string, Listener[]>();

  const fakeDocument = {
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
    addEventListener: (type: string, cb: Listener) => {
      const list = docListeners.get(type) ?? [];
      list.push(cb);
      docListeners.set(type, list);
    },
    removeEventListener: (type: string, cb: Listener) => {
      const list = docListeners.get(type);
      if (!list) return;
      docListeners.set(
        type,
        list.filter((fn) => fn !== cb),
      );
    },
  };

  const fakeWindow = {
    addEventListener: (type: string, cb: Listener) => {
      const list = windowListeners.get(type) ?? [];
      list.push(cb);
      windowListeners.set(type, list);
    },
    removeEventListener: (type: string, cb: Listener) => {
      const list = windowListeners.get(type);
      if (!list) return;
      windowListeners.set(
        type,
        list.filter((fn) => fn !== cb),
      );
    },
  };

  Object.defineProperty(globalThis, 'document', {
    value: fakeDocument,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: fakeWindow,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'HTMLElement', {
    value: FakeElement,
    configurable: true,
    writable: true,
  });

  const container = new FakeElement('div');
  return {
    container,
    windowListeners,
    restore: () => {
      if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
      else Reflect.deleteProperty(globalThis, 'document');
      if (prevWin) Object.defineProperty(globalThis, 'window', prevWin);
      else Reflect.deleteProperty(globalThis, 'window');
      if (prevHtmlEl) Object.defineProperty(globalThis, 'HTMLElement', prevHtmlEl);
      else Reflect.deleteProperty(globalThis, 'HTMLElement');
    },
  };
}

function makeNodeSnapshot(
  nodeId: number,
  options?: {
    unlockedBows?: readonly ('hunter' | 'willow' | 'bone')[];
    disruptorUnlocked?: boolean;
    equippedRelicIds?: readonly string[];
  },
): ArenaSnapshot {
  const encounter = encountersConfig.encounters.find((e) => e.nodeId === nodeId)!;
  const sim = createArenaSimulation({
    seed: 1000 + nodeId * 137,
    bowsConfig,
    crowsConfig,
    encounter,
    relicsConfig,
    initialUnlockedBows: options?.unlockedBows ?? ['hunter'],
    initiallyUnlockDisruptor: options?.disruptorUnlocked ?? false,
    equippedRelicIds: options?.equippedRelicIds,
  });
  return sim.getSnapshot();
}

describe('Paket A-6a: Truthful Combat HUD, 2-Arrow Preview, Relic/Iron-Seal Strip & Reticle Recovery Arc', () => {
  let domCleanup: (() => void) | null = null;

  afterEach(() => {
    domCleanup?.();
    domCleanup = null;
    setLocale('tr');
  });

  it('renders locked silhouettes and disables locked bows and Disruptor on Node 1', () => {
    const dom = installFakeDom();
    domCleanup = dom.restore;
    setLocale('tr');

    const hud = createArenaHud(dom.container as unknown as HTMLElement);
    const selectBowSpy = vi.fn();
    hud.onSelectBow(selectBowSpy);

    const node1Snap = makeNodeSnapshot(1, {
      unlockedBows: ['hunter'],
      disruptorUnlocked: false,
    });

    const readout = computeHudCombatReadoutState(node1Snap, {
      unlockedBowIds: ['hunter'],
      disruptorUnlocked: false,
      ironSealCount: 0,
    });
    expect(readout.bows.find((b) => b.id === 'hunter')?.unlocked).toBe(true);
    expect(readout.bows.find((b) => b.id === 'willow')?.unlocked).toBe(false);
    expect(readout.bows.find((b) => b.id === 'bone')?.unlocked).toBe(false);
    expect(readout.disruptorUnlocked).toBe(false);

    hud.update(node1Snap, {
      unlockedBowIds: ['hunter'],
      disruptorUnlocked: false,
      ironSealCount: 0,
    });

    const bowBtns = findByClass(dom.container, 'ch-bow-slot');
    expect(bowBtns).toHaveLength(3);
    const hunterBtn = bowBtns[0]!;
    const willowBtn = bowBtns[1]!;
    const boneBtn = bowBtns[2]!;

    expect(hunterBtn.disabled).toBe(false);
    expect(hunterBtn.classList.contains('ch-bow-slot--locked')).toBe(false);
    expect(willowBtn.disabled).toBe(true);
    expect(willowBtn.classList.contains('ch-bow-slot--locked')).toBe(true);
    expect(boneBtn.disabled).toBe(true);
    expect(boneBtn.classList.contains('ch-bow-slot--locked')).toBe(true);

    const boneAmmoBadges = findByClass(boneBtn, 'ch-bow-ammo-badge');
    expect(boneAmmoBadges[0]?.hidden).toBe(true);

    // Clicking a locked bow slot must not dispatch onSelectBow
    boneBtn.dispatchEvent('click');
    expect(selectBowSpy).not.toHaveBeenCalled();

    const disruptorRing = findByClass(dom.container, 'ch-disruptor-ring')[0]!;
    const disruptorLockLabel = findByClass(
      dom.container,
      'ch-disruptor-lock-label',
    )[0]!;
    expect(disruptorRing.classList.contains('ch-disruptor--locked')).toBe(true);
    expect(disruptorRing.classList.contains('ch-disruptor-ring--ready')).toBe(
      false,
    );
    expect(disruptorRing.getAttribute('aria-disabled')).toBe('true');
    expect(disruptorLockLabel.hidden).toBe(false);

    hud.dispose();
  });

  it('highlights exactly 2 steel arrows on Bone Bow at full ammo and shows single-arrow warning at 1 steel arrow', () => {
    const dom = installFakeDom();
    domCleanup = dom.restore;
    setLocale('tr');

    const hud = createArenaHud(dom.container as unknown as HTMLElement);
    const baseSnap = makeNodeSnapshot(3, {
      unlockedBows: ['hunter', 'bone'],
      disruptorUnlocked: true,
    });

    const boneFullSnap: ArenaSnapshot = {
      ...baseSnap,
      activeBowId: 'bone',
      activeBowAmmoCost: 2,
      hasFullAmmoForActiveBow: true,
      quiver: { ...baseSnap.quiver, steelArrows: 5 },
    };

    hud.update(boneFullSnap, {
      unlockedBowIds: ['hunter', 'bone'],
      disruptorUnlocked: true,
      ironSealCount: 0,
    });

    const slotsAtFull = findByClass(dom.container, 'ch-arrow-slot');
    const previewSlotsFull = slotsAtFull.filter((el) =>
      el.classList.contains('ch-quiver-arrow--cost-preview'),
    );
    expect(previewSlotsFull).toHaveLength(2);
    expect(slotsAtFull[3]?.classList.contains('ch-quiver-arrow--cost-preview')).toBe(
      true,
    );
    expect(slotsAtFull[4]?.classList.contains('ch-quiver-arrow--cost-preview')).toBe(
      true,
    );

    const warnEl = findByClass(dom.container, 'ch-bone-single-warn')[0]!;
    expect(warnEl.hidden).toBe(true);
    const boneAmmoBadge = findByClass(dom.container, 'ch-bow-ammo-badge')[0]!;
    expect(boneAmmoBadge.hidden).toBe(false);
    expect(boneAmmoBadge.textContent).toBe('×2 Ok');

    // Now drop to last 1 steel arrow
    const boneSingleSnap: ArenaSnapshot = {
      ...boneFullSnap,
      hasFullAmmoForActiveBow: false,
      quiver: { ...boneFullSnap.quiver, steelArrows: 1 },
    };
    hud.update(boneSingleSnap, {
      unlockedBowIds: ['hunter', 'bone'],
      disruptorUnlocked: true,
      ironSealCount: 0,
    });

    const previewSlotsSingle = findByClass(
      dom.container,
      'ch-quiver-arrow--cost-preview',
    );
    expect(previewSlotsSingle).toHaveLength(0);
    expect(warnEl.hidden).toBe(false);
    expect(warnEl.textContent).toBe('1 Ok · Delmez');

    // At 0 steel arrows (twig mode), warning hides again
    const boneZeroSnap: ArenaSnapshot = {
      ...boneSingleSnap,
      quiver: { ...boneSingleSnap.quiver, steelArrows: 0 },
    };
    hud.update(boneZeroSnap, {
      unlockedBowIds: ['hunter', 'bone'],
      disruptorUnlocked: true,
      ironSealCount: 0,
    });
    expect(warnEl.hidden).toBe(true);

    hud.dispose();
  });

  it('displays equipped relic seals and Iron Seals count (1/3) on the HUD with 1:1 TR/EN keys', () => {
    const dom = installFakeDom();
    domCleanup = dom.restore;
    setLocale('tr');

    const hud = createArenaHud(dom.container as unknown as HTMLElement);
    const snap = makeNodeSnapshot(3, {
      unlockedBows: ['hunter', 'bone'],
      disruptorUnlocked: true,
      equippedRelicIds: ['tarred_arrowhead'],
    });

    hud.update(snap, {
      unlockedBowIds: ['hunter', 'bone'],
      disruptorUnlocked: true,
      equippedRelicIds: ['tarred_arrowhead'],
      ironSealCount: 1,
      maxIronSeals: 3,
    });

    const sealsBadge = findByClass(dom.container, 'ch-hud-seals-badge')[0]!;
    expect(sealsBadge.textContent).toContain('1/3');

    const relicStrip = findByClass(dom.container, 'ch-hud-relics')[0]!;
    expect(relicStrip.hidden).toBe(false);
    const relicSeals = findByClass(dom.container, 'ch-hud-relic-seal');
    expect(relicSeals).toHaveLength(1);
    expect(relicSeals[0]?.dataset.relicId).toBe('tarred_arrowhead');
    expect(relicSeals[0]?.title).toBe('Katranlı Ok Ucu');

    const controlsHint = findByClass(dom.container, 'ch-hud-controls-hint')[0]!;
    expect(controlsHint.textContent).toBe('[Esc] Duraklat · [Tab] Defter');

    const tr = trLocale as Record<string, string>;
    const en = enLocale as Record<string, string>;
    for (const key of [
      'hud.ammoCostTwo',
      'hud.boneSingleArrowWarn',
      'hud.lockedShort',
      'hud.disruptorLocked',
      'hud.controlsHint',
    ]) {
      expect(tr[key], `Missing tr key ${key}`).toBeTruthy();
      expect(en[key], `Missing en key ${key}`).toBeTruthy();
    }
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());

    hud.dispose();
  });

  it('activates the SVG recovery lock arc at recoveryLockRatio 0.7 and clears cleanly at 0', () => {
    const activeVisual = computeReticleRecoveryVisual(0.7, false);
    expect(activeVisual.active).toBe(true);
    expect(activeVisual.dashOffset).toBeCloseTo(
      RETICLE_RECOVERY_CIRCUMFERENCE * 0.3,
      4,
    );
    expect(activeVisual.armsOpacity).toBe(0.5);

    const idleVisual = computeReticleRecoveryVisual(0, false);
    expect(idleVisual.active).toBe(false);
    expect(idleVisual.dashOffset).toBeCloseTo(RETICLE_RECOVERY_CIRCUMFERENCE, 4);
    expect(idleVisual.armsOpacity).toBe(1);

    const dom = installFakeDom();
    domCleanup = dom.restore;

    const reticle = createCalligraphicReticle(
      dom.container as unknown as HTMLElement,
    );
    reticle.setEnabled(true);

    // Move pointer over canvas so reticle becomes active
    const canvasTarget = new FakeElement('canvas');
    for (const fn of dom.windowListeners.get('pointermove') ?? []) {
      fn({ clientX: 400, clientY: 300, target: canvasTarget });
    }

    const snap = makeNodeSnapshot(3, {
      unlockedBows: ['hunter', 'bone'],
      disruptorUnlocked: true,
    });

    const wrap = findByClass(dom.container, 'ch-reticle')[0]!;
    const recoveryGroup = findByClass(dom.container, 'ch-reticle-recovery')[0]!;
    const recoveryArc = findByClass(dom.container, 'ch-reticle-recovery-arc')[0]!;
    const armsGroup = findByClass(dom.container, 'ch-reticle-arms')[0]!;

    reticle.update(snap, 0.7);
    expect(wrap.classList.contains('ch-reticle--recovering')).toBe(true);
    expect(recoveryGroup.getAttribute('data-active')).toBe('true');
    expect(recoveryGroup.getAttribute('opacity')).toBe('0.92');
    expect(recoveryArc.getAttribute('stroke-dashoffset')).toBe(
      (RETICLE_RECOVERY_CIRCUMFERENCE * 0.3).toFixed(2),
    );
    expect(armsGroup.getAttribute('opacity')).toBe('0.5');

    reticle.update(snap, 0);
    expect(wrap.classList.contains('ch-reticle--recovering')).toBe(false);
    expect(recoveryGroup.getAttribute('data-active')).toBe('false');
    expect(recoveryGroup.getAttribute('opacity')).toBe('0');
    expect(recoveryArc.getAttribute('stroke-dashoffset')).toBe(
      RETICLE_RECOVERY_CIRCUMFERENCE.toFixed(2),
    );
    expect(armsGroup.getAttribute('opacity')).toBe('1');

    reticle.dispose();
  });
});
