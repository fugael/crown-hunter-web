import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TWIG_MAX_DRAW_TIME_SEC,
  createArenaSimulation,
} from '../../src/core/ArenaSimulation';
import { createCampaignState } from '../../src/core/campaign/CampaignState';
import {
  parseBowsConfig,
  parseCrowsConfig,
  parseEncountersConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';
import encountersRaw from '../../src/data/encounters.json';
import enLocale from '../../src/data/locales/en.json';
import trLocale from '../../src/data/locales/tr.json';
import { createCampaignMapUI } from '../../src/ui/CampaignMapUI';
import { createMainMenuUI } from '../../src/ui/MainMenuUI';
import { setLocale } from '../../src/ui/i18n';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);
const encountersConfig = parseEncountersConfig(encountersRaw);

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
  backgroundImage = '';
  left = '';
  top = '';
  transform = '';
  animationDelay = '';
  animationDuration = '';
}

class FakeElement {
  readonly tagName: string;
  readonly classList = new FakeClassList();
  readonly style = new FakeStyle();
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
    this.classList.remove();
    for (const token of val.split(/\s+/)) {
      if (token) this.classList.add(token);
    }
  }

  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }
  appendChild(node: FakeElement): FakeElement {
    this.children.push(node);
    return node;
  }
  replaceChildren(...nodes: FakeElement[]): void {
    this.children.length = 0;
    this.children.push(...nodes);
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
}

function findByClass(root: FakeElement, className: string): FakeElement[] {
  const out: FakeElement[] = [];
  if (root.classList.contains(className)) out.push(root);
  for (const child of root.children) {
    out.push(...findByClass(child, className));
  }
  return out;
}

function installFakeDom(): { container: FakeElement; restore: () => void } {
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const winListeners = new Map<string, Listener[]>();
  const fakeDocument = {
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
  };
  const fakeWindow = {
    innerWidth: 1280,
    innerHeight: 720,
    addEventListener: (type: string, cb: Listener) => {
      const list = winListeners.get(type) ?? [];
      list.push(cb);
      winListeners.set(type, list);
    },
    removeEventListener: (type: string, cb: Listener) => {
      const list = winListeners.get(type);
      if (!list) return;
      winListeners.set(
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

  return {
    container: new FakeElement('div'),
    restore: () => {
      if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
      else Reflect.deleteProperty(globalThis, 'document');
      if (prevWin) Object.defineProperty(globalThis, 'window', prevWin);
      else Reflect.deleteProperty(globalThis, 'window');
    },
  };
}

describe('Paket A Hotfix: New Campaign Modal, Relic Effect Cards, Twig Bow Cap & TR Typo', () => {
  let domCleanup: (() => void) | null = null;

  afterEach(() => {
    domCleanup?.();
    domCleanup = null;
    setLocale('tr');
  });

  it('opens a centered high-z confirmation modal on New Campaign when save exists; confirms/cancels properly', () => {
    const dom = installFakeDom();
    domCleanup = dom.restore;
    setLocale('tr');

    const onNewGame = vi.fn();
    const menu = createMainMenuUI(dom.container as unknown as HTMLElement, {
      onContinue: vi.fn(),
      onNewGame,
      onPlayPrelude: vi.fn(),
      onOpenSettings: vi.fn(),
    });
    menu.show({ hasSave: true, unlockedIronQuiverMode: false });

    const confirmBackdrop = findByClass(
      dom.container,
      'ch-menu-confirm-backdrop',
    )[0]!;
    expect(confirmBackdrop.hidden).toBe(true);
    expect(confirmBackdrop.classList.contains('ch-modal-backdrop')).toBe(true);

    // Click "Yeni Sefer" button in nav (2nd button after Continue)
    const nav = findByClass(dom.container, 'ch-menu-nav')[0]!;
    const newGameBtn = nav.children[1]!;
    newGameBtn.dispatchEvent('click');

    expect(confirmBackdrop.hidden).toBe(false);
    expect(onNewGame).not.toHaveBeenCalled();

    // Cancel closes modal without triggering onNewGame
    const confirmActions = findByClass(
      confirmBackdrop,
      'ch-menu-confirm-actions',
    )[0]!;
    const cancelBtn = confirmActions.children[0]!;
    const startFreshBtn = confirmActions.children[1]!;

    cancelBtn.dispatchEvent('click');
    expect(confirmBackdrop.hidden).toBe(true);
    expect(onNewGame).not.toHaveBeenCalled();

    // Reopen and confirm triggers onNewGame once and closes modal
    newGameBtn.dispatchEvent('click');
    expect(confirmBackdrop.hidden).toBe(false);
    startFreshBtn.dispatchEvent('click');
    expect(confirmBackdrop.hidden).toBe(true);
    expect(onNewGame).toHaveBeenCalledTimes(1);

    menu.dispose();
  });

  it('caps Bone Bow Twig Arrow draw at 0.50s and enforces 0.50s recovery lock unconditionally', () => {
    const encounter = encountersConfig.encounters.find((e) => e.nodeId === 3)!;
    const sim = createArenaSimulation({
      seed: 901,
      bowsConfig,
      crowsConfig,
      encounter: { ...encounter, interactiveHazards: [], windEnabled: false },
      initialUnlockedBows: ['hunter', 'bone'],
      initiallyUnlockDisruptor: true,
      initialOrbitGraceSec: 20,
    });
    expect(sim.selectBow('bone')).toBe(true);

    // Steel shot 1 (5 -> 3): keeps 1.55s draw and 0.50s recovery lock
    expect(sim.beginDraw()).toBe(true);
    expect(sim.getSnapshot().charge.fullDrawTimeSec).toBeCloseTo(1.55, 4);
    for (let i = 0; i < 96; i++) sim.stepFixedTick();
    expect(sim.releaseShot()).toBe(true);
    expect(sim.getSnapshot().recoveryLockRemainingSec).toBeCloseTo(0.5, 4);
    expect(sim.getSnapshot().quiver.steelArrows).toBe(3);

    // Wait out recovery, fire steel shot 2 (3 -> 1)
    for (let i = 0; i < 35; i++) sim.stepFixedTick();
    expect(sim.beginDraw()).toBe(true);
    for (let i = 0; i < 96; i++) sim.stepFixedTick();
    expect(sim.releaseShot()).toBe(true);
    expect(sim.getSnapshot().quiver.steelArrows).toBe(1);

    // Wait out recovery, fire steel shot 3 (1 -> 0) — still steel arrow!
    for (let i = 0; i < 35; i++) sim.stepFixedTick();
    expect(sim.beginDraw()).toBe(true);
    expect(sim.getSnapshot().charge.fullDrawTimeSec).toBeCloseTo(1.55, 4);
    for (let i = 0; i < 96; i++) sim.stepFixedTick();
    expect(sim.releaseShot()).toBe(true);
    expect(sim.getSnapshot().recoveryLockRemainingSec).toBeCloseTo(0.5, 4);
    expect(sim.getSnapshot().quiver.steelArrows).toBe(0);

    // Wait out recovery + twig craft time (1.1s)
    for (let i = 0; i < 90; i++) sim.stepFixedTick();
    expect(sim.getSnapshot().quiver.twigReady).toBe(true);

    // Now on 0 steel arrows (Twig Arrow): draw <= 0.50s and Bone 0.50s lock is enforced unconditionally
    expect(sim.beginDraw()).toBe(true);
    expect(sim.getSnapshot().charge.fullDrawTimeSec).toBeLessThanOrEqual(
      TWIG_MAX_DRAW_TIME_SEC,
    );
    for (let i = 0; i < 30; i++) sim.stepFixedTick();
    expect(sim.getSnapshot().charge.drawRatio).toBeCloseTo(1, 3);
    expect(sim.releaseShot()).toBe(true);
    expect(sim.getSnapshot().recoveryLockRemainingSec).toBeCloseTo(0.5, 4);
  });

  it('keeps TR typo absent ("Orayı temizleyerek" present) and maintains 1:1 TR/EN locale parity', () => {
    const trText = JSON.stringify(trLocale);
    expect(trText).not.toContain('Onayı temizleyerek');
    expect(trText).toContain('Orayı temizleyerek');
    expect(Object.keys(trLocale).sort()).toEqual(Object.keys(enLocale).sort());
  });

  it('renders unlocked relic bonus and drawback text directly inside CampaignMapUI loadout cards', () => {
    const dom = installFakeDom();
    domCleanup = dom.restore;
    setLocale('tr');

    const campaign = createCampaignState();
    campaign.recordNodeVictory(1);
    campaign.recordNodeVictory(2); // unlocks tarred_arrowhead

    const mapUI = createCampaignMapUI(dom.container as unknown as HTMLElement, {
      onEnterNode: vi.fn(),
      onOpenCamp: vi.fn(),
      onOpenNotebook: vi.fn(),
      onBackToMenu: vi.fn(),
    });
    mapUI.show(campaign.getSnapshot(), false);

    const pills = findByClass(dom.container, 'ch-map-relic-pill');
    expect(pills).toHaveLength(1);
    const bonusEl = findByClass(pills[0]!, 'ch-map-relic-bonus')[0]!;
    const drawbackEl = findByClass(pills[0]!, 'ch-map-relic-drawback')[0]!;
    expect(bonusEl.textContent).toBe(
      (trLocale as Record<string, string>)['relic.tarred_arrowhead.bonus'],
    );
    expect(drawbackEl.textContent).toBe(
      (trLocale as Record<string, string>)['relic.tarred_arrowhead.drawback'],
    );

    mapUI.dispose();
  });
});
