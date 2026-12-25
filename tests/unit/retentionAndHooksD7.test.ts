import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCampaignState } from '../../src/core/campaign/CampaignState';
import { computeDefeatInsight } from '../../src/core/onboarding/OnboardingDirector';
import { createArenaHud } from '../../src/ui/ArenaHud';
import { createCampaignMapUI } from '../../src/ui/CampaignMapUI';
import { setLocale, t } from '../../src/ui/i18n';
import {
  buildVictoryCardModel,
  createLoreCardUI,
  resolveVictoryNextHookKey,
} from '../../src/ui/LoreCardUI';

interface FakeNode {
  tagName: string;
  className: string;
  textContent: string;
  hidden: boolean;
  disabled: boolean;
  type: string;
  title: string;
  src: string;
  alt: string;
  style: Record<string, string> & { setProperty: (k: string, v: string) => void };
  dataset: Record<string, string>;
  attrs: Record<string, string>;
  children: FakeNode[];
  classes: Set<string>;
  listeners: Map<string, ((ev?: unknown) => void)[]>;
  classList: {
    add: (...names: string[]) => void;
    remove: (...names: string[]) => void;
    toggle: (name: string, force?: boolean) => void;
    contains: (name: string) => boolean;
  };
  append: (...nodes: FakeNode[]) => void;
  appendChild: (node: FakeNode) => FakeNode;
  replaceChildren: (...nodes: FakeNode[]) => void;
  setAttribute: (k: string, v: string) => void;
  addEventListener: (type: string, fn: (ev?: unknown) => void) => void;
  remove: () => void;
}

function makeFakeElement(tag: string): FakeNode {
  const classes = new Set<string>();
  const styleProps: Record<string, string> = {};
  const style = Object.assign(styleProps, {
    setProperty: (k: string, v: string) => {
      styleProps[k] = v;
    },
  });
  const node: FakeNode = {
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    hidden: false,
    disabled: false,
    type: '',
    title: '',
    src: '',
    alt: '',
    style,
    dataset: {},
    attrs: {},
    children: [],
    classes,
    listeners: new Map(),
    classList: {
      add: (...names) => {
        for (const n of names) if (n) classes.add(n);
      },
      remove: (...names) => {
        for (const n of names) classes.delete(n);
      },
      toggle: (name, force) => {
        const next = force ?? !classes.has(name);
        if (next) classes.add(name);
        else classes.delete(name);
      },
      contains: (name) => classes.has(name),
    },
    append: (...nodes) => {
      node.children.push(...nodes);
    },
    appendChild: (child) => {
      node.children.push(child);
      return child;
    },
    replaceChildren: (...nodes) => {
      node.children = [...nodes];
    },
    setAttribute: (k, v) => {
      node.attrs[k] = v;
    },
    addEventListener: (type, fn) => {
      const list = node.listeners.get(type) ?? [];
      list.push(fn);
      node.listeners.set(type, list);
    },
    remove: () => {
      // no-op
    },
  };
  return node;
}

function findByClass(root: FakeNode, className: string): FakeNode | null {
  if (
    root.className.split(/\s+/).includes(className) ||
    root.classes.has(className)
  ) {
    return root;
  }
  for (const child of root.children) {
    const found = findByClass(child, className);
    if (found) return found;
  }
  return null;
}

function installFakeDocument(): FakeNode {
  const container = makeFakeElement('div');
  vi.stubGlobal('document', {
    createElement: (tag: string) => makeFakeElement(tag),
    createElementNS: (_ns: string, tag: string) => makeFakeElement(tag),
  });
  return container;
}

describe('Paket D-7: One-More-Try defeat insights, next-node hooks & notebook shimmer', () => {
  afterEach(() => {
    setLocale('tr');
    vi.unstubAllGlobals();
  });

  it('computes close-call Boss near-miss and bell-silence tip accurately', () => {
    const insight = computeDefeatInsight({
      nodeId: 4,
      currentWaveIndex: 0,
      totalWaves: 1,
      remainingCrowsInArena: 1,
      pendingWaveSpawns: 0,
      steelArrows: 2,
      hadArmorRicochet: false,
      lanternUntriggered: false,
      boss: { active: true, hp: 101, maxHp: 420, everDeafened: false },
    });
    expect(insight.nearMissKey).toBe('defeat.nearMissBoss');
    expect(insight.nearMissParams).toEqual({ pct: 24 });
    expect(insight.isCloseCall).toBe(true);
    expect(insight.tipKey).toBe('defeat.tipBossBell');
  });

  it('handles non-close boss progress and tip priority order cleanly', () => {
    expect(
      computeDefeatInsight({
        nodeId: 4,
        currentWaveIndex: 0,
        totalWaves: 1,
        remainingCrowsInArena: 0,
        pendingWaveSpawns: 0,
        steelArrows: 3,
        hadArmorRicochet: false,
        lanternUntriggered: false,
        boss: { active: true, hp: 286, maxHp: 420, everDeafened: true },
      }),
    ).toEqual({
      nearMissKey: 'defeat.progressBoss',
      nearMissParams: { pct: 68 },
      isCloseCall: false,
      tipKey: 'defeat.tipParry',
    });

    // Final wave with 2 crows left -> close call + armor tip on Node 3
    expect(
      computeDefeatInsight({
        nodeId: 3,
        currentWaveIndex: 2,
        totalWaves: 3,
        remainingCrowsInArena: 2,
        pendingWaveSpawns: 0,
        steelArrows: 1,
        hadArmorRicochet: true,
        lanternUntriggered: false,
        boss: null,
      }),
    ).toEqual({
      nearMissKey: 'defeat.nearMissCrows',
      nearMissParams: { count: 2 },
      isCloseCall: true,
      tipKey: 'defeat.tipArmorBone',
    });

    // Earlier wave -> progress + empty quiver tip
    expect(
      computeDefeatInsight({
        nodeId: 1,
        currentWaveIndex: 1,
        totalWaves: 4,
        remainingCrowsInArena: 2,
        pendingWaveSpawns: 3,
        steelArrows: 0,
        hadArmorRicochet: false,
        lanternUntriggered: false,
        boss: null,
      }),
    ).toEqual({
      nearMissKey: 'defeat.progressWave',
      nearMissParams: { wave: 2, total: 4 },
      isCloseCall: false,
      tipKey: 'defeat.tipQuiver',
    });

    // Node 2 untriggered lantern tip
    expect(
      computeDefeatInsight({
        nodeId: 2,
        currentWaveIndex: 1,
        totalWaves: 3,
        remainingCrowsInArena: 3,
        pendingWaveSpawns: 2,
        steelArrows: 3,
        hadArmorRicochet: false,
        lanternUntriggered: true,
        boss: null,
      }).tipKey,
    ).toBe('defeat.tipLantern');
  });

  it('maps next-node curiosity hooks for Act I Nodes 1-4', () => {
    expect(resolveVictoryNextHookKey(1)).toBe('loreCard.hook.node1');
    expect(resolveVictoryNextHookKey(2)).toBe('loreCard.hook.node2');
    expect(resolveVictoryNextHookKey(3)).toBe('loreCard.hook.node3');
    expect(resolveVictoryNextHookKey(4)).toBe('loreCard.hook.node4');
    expect(resolveVictoryNextHookKey(99)).toBeNull();

    const campaign = createCampaignState();
    const model = buildVictoryCardModel(campaign.recordNodeVictory(1));
    expect(model.nextHookKey).toBe('loreCard.hook.node1');
  });

  it('renders and re-localizes ArenaHud defeat near-miss & tip, and clears on null', () => {
    const container = installFakeDocument();
    const hud = createArenaHud(container as unknown as HTMLElement);
    const root = container.children[0]!;
    const nearMiss = findByClass(root, 'ch-outcome-nearmiss')!;
    const tip = findByClass(root, 'ch-outcome-tip')!;

    expect(nearMiss.hidden).toBe(true);
    expect(tip.hidden).toBe(true);

    hud.setDefeatInsight({
      nearMissKey: 'defeat.nearMissCrows',
      nearMissParams: { count: 2 },
      isCloseCall: true,
      tipKey: 'defeat.tipQuiver',
    });
    expect(nearMiss.hidden).toBe(false);
    expect(nearMiss.classList.contains('ch-outcome-nearmiss--close')).toBe(true);
    expect(nearMiss.textContent).toBe(t('defeat.nearMissCrows', { count: 2 }));
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toBe(t('defeat.tipQuiver'));

    setLocale('en');
    expect(nearMiss.textContent).toBe('Only 2 crows remained!');
    expect(tip.textContent).toBe(t('defeat.tipQuiver'));

    hud.setDefeatInsight(null);
    expect(nearMiss.hidden).toBe(true);
    expect(nearMiss.classList.contains('ch-outcome-nearmiss--close')).toBe(false);
    expect(tip.hidden).toBe(true);
    hud.dispose();
  });

  it('renders LoreCardUI next-node hook and CampaignMapUI unread notebook shimmer', () => {
    const container = installFakeDocument();
    const campaign = createCampaignState();
    const victoryResult = campaign.recordNodeVictory(1);

    const loreCard = createLoreCardUI(container as unknown as HTMLElement, {
      onReturnMap: () => {},
      onNextNode: () => {},
    });
    loreCard.showVictory(victoryResult, { nextNodeUnlocked: true });
    const hookEl = findByClass(container, 'ch-lore-next-hook')!;
    expect(hookEl.hidden).toBe(false);
    expect(hookEl.textContent).toBe(t('loreCard.hook.node1'));
    loreCard.dispose();

    const mapContainer = makeFakeElement('div');
    const mapUI = createCampaignMapUI(mapContainer as unknown as HTMLElement, {
      onEnterNode: () => {},
      onOpenCamp: () => {},
      onOpenNotebook: () => {},
      onBackToMenu: () => {},
    });
    const snap = campaign.getSnapshot();
    mapUI.show(snap, true);
    const notebookBtn = findByClass(mapContainer, 'ch-map-notebook-btn--unread')!;
    expect(notebookBtn).not.toBeNull();
    expect(notebookBtn.classList.contains('ch-map-notebook-btn--unread')).toBe(true);

    mapUI.show(snap, false);
    expect(notebookBtn.classList.contains('ch-map-notebook-btn--unread')).toBe(false);
    mapUI.dispose();
  });
});
