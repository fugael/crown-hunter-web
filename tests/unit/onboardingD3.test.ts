import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACT1_NODE1_CORE_LESSONS,
  CUE_MIN_COOLDOWN_SEC,
  type OnboardingFrameInput,
  createOnboardingDirector,
} from '../../src/core/onboarding/OnboardingDirector';
import {
  DEFAULT_SAVE_STORAGE_KEY,
  createDefaultSaveData,
  createMemoryStorageAdapter,
  createSaveManager,
} from '../../src/core/save/SaveManager';
import { parseCutsceneScript } from '../../src/core/schemas/gameDataSchemas';
import openingRaw from '../../src/data/cutscenes/c01_opening.json';
import { createAppShell } from '../../src/ui/AppShell';
import { createMainMenuUI } from '../../src/ui/MainMenuUI';
import { createPauseMenuUI } from '../../src/ui/PauseMenuUI';
import { createSettingsModal } from '../../src/ui/SettingsModal';
import { setLocale } from '../../src/ui/i18n';

interface FakeNode {
  tagName: string;
  className: string;
  textContent: string;
  hidden: boolean;
  disabled: boolean;
  type: string;
  min: string;
  max: string;
  value: string;
  style: Record<string, string>;
  attrs: Record<string, string>;
  children: FakeNode[];
  listeners: Map<string, ((ev?: unknown) => void)[]>;
  classList: {
    add: (...names: string[]) => void;
    remove: (...names: string[]) => void;
    toggle: (name: string, force?: boolean) => void;
    contains: (name: string) => boolean;
  };
  append: (...nodes: FakeNode[]) => void;
  appendChild: (node: FakeNode) => FakeNode;
  setAttribute: (k: string, v: string) => void;
  addEventListener: (t: string, fn: (ev?: unknown) => void) => void;
  dispatchEvent: (t: string, ev?: unknown) => void;
  remove: () => void;
  focus: () => void;
  closest: () => null;
  matches: () => boolean;
}

function makeFakeElement(tag: string): FakeNode {
  const classes = new Set<string>();
  const node: FakeNode = {
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    hidden: false,
    disabled: false,
    type: '',
    min: '',
    max: '',
    value: '',
    style: {},
    attrs: {},
    children: [],
    listeners: new Map(),
    classList: {
      add: (...names) => {
        for (const n of names) if (n) classes.add(n);
        node.className = [...classes].join(' ');
      },
      remove: (...names) => {
        for (const n of names) classes.delete(n);
        node.className = [...classes].join(' ');
      },
      toggle: (name, force) => {
        const shouldHave = force ?? !classes.has(name);
        if (shouldHave) classes.add(name);
        else classes.delete(name);
        node.className = [...classes].join(' ');
      },
      contains: (name) => classes.has(name) || node.className.split(/\s+/).includes(name),
    },
    append: (...nodes) => {
      node.children.push(...nodes);
    },
    appendChild: (child) => {
      node.children.push(child);
      return child;
    },
    setAttribute: (k, v) => {
      node.attrs[k] = v;
    },
    addEventListener: (t, fn) => {
      if (!node.listeners.has(t)) node.listeners.set(t, []);
      node.listeners.get(t)!.push(fn);
    },
    dispatchEvent: (t, ev) => {
      for (const fn of node.listeners.get(t) ?? []) fn(ev ?? { target: node });
    },
    remove: () => undefined,
    focus: () => undefined,
    closest: () => null,
    matches: () => false,
  };
  Object.defineProperty(node, 'className', {
    get: () => [...classes].join(' '),
    set: (v: string) => {
      classes.clear();
      for (const part of String(v).split(/\s+/)) {
        if (part) classes.add(part);
      }
    },
  });
  return node;
}

function findByClass(root: FakeNode, cls: string): FakeNode[] {
  const out: FakeNode[] = [];
  if (root.classList.contains(cls)) out.push(root);
  for (const child of root.children) {
    out.push(...findByClass(child, cls));
  }
  return out;
}

function installDom() {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevHtml = globalThis.HTMLElement;
  const container = makeFakeElement('div');
  const winListeners = new Map<string, ((ev?: unknown) => void)[]>();

  Object.defineProperty(globalThis, 'document', {
    value: {
      createElement: (tag: string) => makeFakeElement(tag),
      createElementNS: (_ns: string, tag: string) => makeFakeElement(tag),
      querySelector: () => null,
    },
    configurable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: {
      innerWidth: 1280,
      innerHeight: 720,
      addEventListener: (t: string, fn: (ev?: unknown) => void) => {
        if (!winListeners.has(t)) winListeners.set(t, []);
        winListeners.get(t)!.push(fn);
      },
      removeEventListener: (t: string, fn: (ev?: unknown) => void) => {
        const list = winListeners.get(t);
        if (list) winListeners.set(t, list.filter((f) => f !== fn));
      },
    },
    configurable: true,
  });
  Object.defineProperty(globalThis, 'HTMLElement', {
    value: class {},
    configurable: true,
  });

  return {
    container,
    restore: () => {
      Object.defineProperty(globalThis, 'document', { value: prevDoc, configurable: true });
      Object.defineProperty(globalThis, 'window', { value: prevWin, configurable: true });
      Object.defineProperty(globalThis, 'HTMLElement', { value: prevHtml, configurable: true });
    },
  };
}

function makeFrame(overrides: Partial<OnboardingFrameInput> = {}): OnboardingFrameInput {
  return {
    nodeId: 1,
    elapsedSec: 1.0,
    isDrawing: false,
    steelArrows: 5,
    activeBowId: 'hunter',
    disruptorUnlocked: false,
    disruptorReady: false,
    crows: [],
    funerals: [],
    lantern: null,
    boss: null,
    ...overrides,
  };
}

describe('Paket D-3: OnboardingDirector, 17s Opening, Primary CTA, Controls Card & Tutorial Settings', () => {
  let restoreDom: (() => void) | null = null;
  afterEach(() => {
    restoreDom?.();
    restoreDom = null;
  });

  it('shows at most one cue at a time, dismisses instantly on valid action, and enforces cooldown', () => {
    const completed: string[] = [];
    const director = createOnboardingDirector({
      onLessonCompleted: (id) => completed.push(id),
    });
    director.beginNode(1);

    // Weak tap triggers draw_release immediately anchored to reticle
    expect(director.step(0.1, makeFrame())).toBeNull();
    director.recordAction('weak_tap');
    const cue1 = director.step(0.1, makeFrame());
    expect(cue1?.lessonId).toBe('draw_release');
    expect(cue1?.anchor).toBe('reticle');
    expect(cue1?.keyBadge).toBe('LMB');

    // Valid shot dismisses instantly and completes lesson
    director.recordAction('valid_shot');
    expect(director.isLessonCompleted('draw_release')).toBe(true);
    expect(completed).toEqual(['draw_release']);
    expect(director.getActiveCue()).toBeNull();

    // Non-urgent cue (sweet_spot_headshot) respects 1.6s cooldown
    expect(
      director.step(0.2, makeFrame({ elapsedSec: 7.0, isDrawing: true })),
    ).toBeNull();
    const afterCooldown = director.step(
      CUE_MIN_COOLDOWN_SEC,
      makeFrame({ elapsedSec: 9.0, isDrawing: true }),
    );
    expect(afterCooldown?.lessonId).toBe('sweet_spot_headshot');
  });

  it('suppresses all cues when tutorialsEnabled=false and resets cleanly', () => {
    const director = createOnboardingDirector({ tutorialsEnabled: false });
    director.beginNode(1);
    director.recordAction('weak_tap');
    expect(director.step(5.0, makeFrame({ elapsedSec: 5.0 }))).toBeNull();

    director.setEnabled(true);
    expect(director.step(0.1, makeFrame())).not.toBeNull();
    director.recordAction('valid_shot');
    expect(director.isLessonCompleted('draw_release')).toBe(true);

    director.resetLessons();
    expect(director.getCompletedLessons()).toEqual([]);
  });

  it('anchors Node 2/3/4 contextual cues to world objects and dismisses on completion', () => {
    const d = createOnboardingDirector({
      completedLessons: ACT1_NODE1_CORE_LESSONS,
    });

    // Node 2 lantern
    d.beginNode(2);
    const lanternCue = d.step(
      0.1,
      makeFrame({
        nodeId: 2,
        elapsedSec: 3.0,
        disruptorUnlocked: true,
        disruptorReady: true,
        lantern: { x: 2.6, y: 3.4, triggered: false },
      }),
    );
    expect(lanternCue?.lessonId).toBe('oil_lantern');
    expect(lanternCue?.anchor).toBe('world');
    expect(lanternCue?.worldX).toBe(2.6);
    d.recordAction('lantern_triggered');

    // Node 2 Disruptor Mini-Shatter on pinned crow
    const shatterCue = d.step(
      CUE_MIN_COOLDOWN_SEC + 0.1,
      makeFrame({
        nodeId: 2,
        elapsedSec: 5.0,
        disruptorUnlocked: true,
        disruptorReady: true,
        crows: [{ id: 1, x: 4.1, y: 3.2, aiState: 'orbit', timeToImpactSec: Infinity, embeddedCount: 1 }],
      }),
    );
    expect(shatterCue?.lessonId).toBe('disruptor_shatter');
    expect(shatterCue?.keyBadge).toBe('RMB');
    d.recordAction('pin_shatter');

    // Node 3 Armored ricochet -> Bone Bow [3]
    d.beginNode(3);
    d.recordAction('armor_ricochet');
    const armorCue = d.step(0.1, makeFrame({ nodeId: 3, activeBowId: 'hunter' }));
    expect(armorCue?.lessonId).toBe('armor_bone_bow');
    expect(armorCue?.keyBadge).toBe('3');
    d.recordAction('bone_selected');

    // Node 4 Boss I bell silence after 2 resisted hits
    d.beginNode(4);
    d.recordAction('boss_resisted_hit');
    expect(
      d.step(
        0.1,
        makeFrame({
          nodeId: 4,
          boss: { active: true, isDeafened: false, bellX: 5.6, bellY: 3.2 },
        }),
      ),
    ).toBeNull();
    d.recordAction('boss_resisted_hit');
    const bellCue = d.step(
      0.1,
      makeFrame({
        nodeId: 4,
        boss: { active: true, isDeafened: false, bellX: 5.6, bellY: 3.2 },
      }),
    );
    expect(bellCue?.lessonId).toBe('boss_bell_silence');
    expect(bellCue?.worldX).toBe(5.6);
    expect(bellCue?.worldY).toBeCloseTo(4.1, 4);
    d.recordAction('boss_deafened');
    expect(d.isLessonCompleted('boss_bell_silence')).toBe(true);
  });

  it('auto-seeds Node 1 lessons for legacy saves that cleared Node 1 and resets lessons without erasing campaign progress', () => {
    const storage = createMemoryStorageAdapter();
    const legacy = createDefaultSaveData();
    const preD3 = {
      ...legacy,
      clearedNodeIds: [1],
      unlockedNodeIds: [1, 2],
      unlockedRelicIds: ['tarred_arrowhead'],
    } as Record<string, unknown>;
    delete preD3['completedLessons'];
    storage.write(DEFAULT_SAVE_STORAGE_KEY, JSON.stringify(preD3));

    const mgr = createSaveManager(storage);
    const loaded = mgr.load();
    expect(loaded.ok).toBe(true);
    expect(loaded.data.completedLessons).toEqual(ACT1_NODE1_CORE_LESSONS);
    expect(loaded.data.audioAndDisplaySettings.tutorialsEnabled).toBe(true);

    const shell = createAppShell(storage);
    expect(shell.getCompletedLessons()).toEqual(ACT1_NODE1_CORE_LESSONS);
    shell.applySettings({ ...shell.getSettings(), tutorialsEnabled: false });
    shell.resetTutorialLessons();

    expect(shell.getCompletedLessons()).toEqual([]);
    expect(shell.getSettings().tutorialsEnabled).toBe(true);
    expect(shell.getCampaignSnapshot().clearedNodeIds).toEqual([1]);
    expect(shell.getCampaignSnapshot().unlockedRelicIds).toEqual(['tarred_arrowhead']);
  });

  it('tightens c01_opening.json to <= 20s TTFA while preserving dryWet=1.0 voice and Node 1 handoff', () => {
    const parsed = parseCutsceneScript(openingRaw);
    let totalSec = 0;
    let voiceDryWet = -1;
    let handoffNodeId: number | null = null;
    for (const cmd of parsed.commands) {
      if ('durationSec' in cmd && typeof cmd.durationSec === 'number') {
        totalSec += cmd.durationSec;
      }
      if (cmd.type === 'playVoice') voiceDryWet = cmd.dryWet;
      if (cmd.type === 'handoffToGameplay') handoffNodeId = cmd.targetNodeId ?? null;
    }
    expect(totalSec).toBeLessThanOrEqual(20.0);
    expect(totalSec).toBeGreaterThanOrEqual(14.0);
    expect(voiceDryWet).toBe(1.0);
    expect(handoffNodeId).toBe(1);
  });

  it('promotes New Expedition as sole gold primary CTA when no save exists, and Continue when a save exists', () => {
    const dom = installDom();
    restoreDom = dom.restore;
    setLocale('tr');

    const menu = createMainMenuUI(dom.container as unknown as HTMLElement, {
      onContinue: vi.fn(),
      onNewGame: vi.fn(),
      onPlayPrelude: vi.fn(),
      onOpenSettings: vi.fn(),
    });
    const nav = findByClass(dom.container, 'ch-menu-nav')[0]!;
    const continueBtn = nav.children[0]!;
    const newGameBtn = nav.children[1]!;

    menu.show({ hasSave: false, unlockedIronQuiverMode: false });
    expect(continueBtn.hidden).toBe(true);
    expect(newGameBtn.classList.contains('ch-btn--gold')).toBe(true);
    expect(newGameBtn.classList.contains('ch-btn--primary-cta')).toBe(true);

    menu.show({ hasSave: true, unlockedIronQuiverMode: false });
    expect(continueBtn.hidden).toBe(false);
    expect(continueBtn.classList.contains('ch-btn--primary-cta')).toBe(true);
    expect(newGameBtn.classList.contains('ch-btn--primary-cta')).toBe(false);

    menu.dispose();
  });

  it('renders 8-row Hunter Controls card in PauseMenuUI and tutorial toggle/reset in SettingsModal', () => {
    const dom = installDom();
    restoreDom = dom.restore;
    setLocale('tr');

    const pause = createPauseMenuUI(dom.container as unknown as HTMLElement, {
      onResume: vi.fn(),
      onOpenSettings: vi.fn(),
      onOpenNotebook: vi.fn(),
      onReturnMap: vi.fn(),
      onMainMenu: vi.fn(),
    });
    pause.open();
    const controlRows = findByClass(dom.container, 'ch-controls-row');
    expect(controlRows).toHaveLength(8);
    expect(controlRows.some((r) => r.children[0]?.textContent === 'Q')).toBe(true);
    pause.dispose();

    const onChange = vi.fn();
    const onResetTutorials = vi.fn();
    const settings = createSettingsModal(dom.container as unknown as HTMLElement, {
      onChange,
      onResetTutorials,
    });
    settings.open({
      locale: 'tr',
      masterVolume: 0.85,
      sfxVolume: 0.9,
      ambienceVolume: 0.72,
      voiceVolume: 0.92,
      muted: false,
      shaderEnabled: true,
      shaderIntensity: 1,
      screenShakeIntensity: 1,
      tutorialsEnabled: true,
    });

    const rows = findByClass(dom.container, 'ch-settings-row');
    const toggleRow = rows[rows.length - 2]!;
    const resetRow = rows[rows.length - 1]!;
    toggleRow.children[1]!.dispatchEvent('click');
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ tutorialsEnabled: false }),
    );
    resetRow.children[1]!.dispatchEvent('click');
    expect(onResetTutorials).toHaveBeenCalledTimes(1);
    settings.dispose();
  });
});
