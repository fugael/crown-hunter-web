import { afterEach, describe, expect, it, vi } from 'vitest';
import { createArenaAudioBridge } from '../../src/audio/ArenaAudioBridge';
import type { ArenaSnapshot } from '../../src/core/ArenaSimulation';
import {
  type ArenaHazard,
  countTargetsInHazardRange,
} from '../../src/core/combat/EnvironmentHazardSystem';
import enLocale from '../../src/data/locales/en.json';
import trLocale from '../../src/data/locales/tr.json';
import {
  buildHazardVisual,
  syncHazardVisualState,
} from '../../src/render/ArenaController';
import { createArenaHud } from '../../src/ui/ArenaHud';
import { setLocale } from '../../src/ui/i18n';

interface FakeNode {
  tagName: string;
  className: string;
  textContent: string;
  hidden: boolean;
  disabled: boolean;
  type: string;
  title: string;
  style: Record<string, string> & { setProperty: (k: string, v: string) => void };
  dataset: Record<string, string>;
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
  replaceChildren: (...nodes: FakeNode[]) => void;
  setAttribute: (k: string, v: string) => void;
  addEventListener: (t: string, fn: (ev?: unknown) => void) => void;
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
    style,
    dataset: {},
    attrs: {},
    children: [],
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
    addEventListener: (t, fn) => {
      if (!node.listeners.has(t)) node.listeners.set(t, []);
      node.listeners.get(t)!.push(fn);
    },
    remove: () => undefined,
  };
  Object.defineProperty(node, 'className', {
    get: () => [...classes].join(' '),
    set: (v: string) => {
      classes.clear();
      for (const p of String(v).split(/\s+/)) if (p) classes.add(p);
    },
  });
  return node;
}

function findByClass(root: FakeNode, cls: string): FakeNode[] {
  const out: FakeNode[] = [];
  if (root.classList.contains(cls)) out.push(root);
  for (const c of root.children) out.push(...findByClass(c, cls));
  return out;
}

function makeFakeSnapshot(overrides: {
  nodeId?: number;
  waveIndex?: number;
  hp?: number;
  steelArrows?: number;
  hazards?: readonly ArenaHazard[];
  crows?: { id: number; x: number; y: number }[];
}): ArenaSnapshot {
  const hp = overrides.hp ?? 3;
  const steel = overrides.steelArrows ?? 5;
  return {
    tick: 1,
    elapsedSimTime: 1,
    outcome: 'ongoing',
    hunter: {
      hp,
      maxHp: 3,
      armorCharges: 0,
      invulnerableRemainingSec: 0,
      isInvulnerable: false,
      isLastBreath: hp === 1,
      lastBreathCritBonus: hp === 1 ? 0.25 : 0,
      isDead: false,
      deathSketchRemainingSec: 0,
      canInstantRetry: false,
      consecutiveDefeats: 0,
    },
    quiver: {
      steelArrows: steel,
      maxSteelArrows: 5,
      twigReady: steel === 0,
      isCraftingTwig: false,
      twigCraftRemainingSec: 0,
      twigCraftDurationSec: 0.4,
      nextShotMaterial: steel > 0 ? 'steel' : 'twig',
    },
    charge: {
      phase: 'idle',
      isDrawing: false,
      fullDrawTimeSec: 0.82,
      drawElapsedSec: 0,
      drawRatio: 0,
      sweetSpotActive: false,
      sweetSpotRemainingSec: 0,
      fullHoldElapsedSec: 0,
      overdrawElapsedSec: 0,
      overdrawSpreadDeg: 0,
      tremorAngleRad: 0,
      drawFrameIndex: 0,
    },
    activeBowId: 'hunter',
    activeBowAmmoCost: 1,
    hasFullAmmoForActiveBow: steel >= 1,
    recoveryLockRemainingSec: 0,
    recoveryLockRatio: 0,
    disruptor: {
      unlocked: true,
      cooldownSec: 5.5,
      cooldownRemainingSec: 0,
      ready: true,
      readyRatio: 1,
      minArrowsForShatter: 2,
      shatterRadiusM: 3.5,
      silenceShriekersSec: 0,
    },
    focusAndParry: {
      focusActive: false,
      focusRemainingSec: 3,
      focusMaxSec: 3,
      focusRatio: 1,
      recommendedTimeScale: 1,
      hitStopRemainingSec: 0,
      negativeFlashFramesRemaining: 0,
      lastBreathBonusActive: hp === 1,
    },
    wind: {
      enabled: false,
      phase: 'disabled',
      currentForce: 0,
      upcomingDirection: 1,
      phaseRemainingSec: 0,
    },
    hazards: overrides.hazards ?? [],
    arrows: [],
    crows: (overrides.crows ?? []).map((c) => ({
      id: c.id,
      archetypeId: 'carrion' as const,
      hp: 40,
      maxHp: 40,
      x: c.x,
      y: c.y,
      facingX: -1 as const,
      aiState: 'orbit' as const,
      frontArmorIntact: false,
      hasAttackToken: false,
      diveProgress: 0,
      timeToImpactSec: Infinity,
      stunRemainingSec: 0,
      silenceRemainingSec: 0,
    })),
    embeddedCounts: {},
    embeddedArrowsByCrow: {},
    funerals: [],
    flockAdaptation: {
      preferredAltitudeShift: 0,
      extraFeintChance: 0,
      diveSpeedBonusMultiplier: 1,
    },
    wave: {
      nodeId: overrides.nodeId ?? 1,
      currentWaveIndex: overrides.waveIndex ?? 0,
      totalWaves: 4,
      elapsedSec: 1,
      pendingSpawnsCount: 1,
      allWavesSpawned: false,
      isVictory: false,
    },
    activeRelicModifiers: {
      equippedRelicIds: [],
      upgradedRelicIds: [],
      maxSteelArrows: 5,
      twigCraftBonusSec: 0,
      embeddedSlowPerArrow: 0.12,
      arrowSpeedMultiplier: 1,
      windSensitivityMultiplier: 1,
      disruptorCooldownBonusSec: 0,
      pinShatterMinArrows: 2,
      pinShatterRadiusMultiplier: 1,
      disruptorSilenceShriekersSec: 0,
      lanternFogClearSec: 4,
      funeralDurationBonusSec: 0,
      swarmSpeedMultiplier: 1,
      parryDamageMultiplier: 1.5,
      disableBonePierce: false,
      crackArmorOnCloseMiss: false,
    },
    stolenRelicId: null,
    relicCarrierCrowId: null,
    boss: null,
    parryShowcaseActive: false,
  } as unknown as ArenaSnapshot;
}

describe('Paket D-6: Dynamic Trap Signals, Jargon-Free Microcopy, Wave Ribbon & Last Breath Drama', () => {
  let restoreDom: (() => void) | null = null;
  afterEach(() => {
    restoreDom?.();
    restoreDom = null;
  });

  it('counts active targets inside lantern 3.5m radius and cracked rock 2.2m drop corridor', () => {
    const lantern: ArenaHazard = {
      id: 1,
      kind: 'lantern',
      x: 2.6,
      y: 3.4,
      hitRadius: 0.72,
      triggered: false,
    };
    expect(
      countTargetsInHazardRange(lantern, [
        { id: 1, active: true, x: 4.5, y: 3.4 }, // dist 1.9 <= 3.5
        { id: 2, active: true, x: 8.0, y: 3.4 }, // dist 5.4 > 3.5
        { id: 3, active: false, x: 2.6, y: 3.4 }, // inactive
      ]),
    ).toBe(1);
    expect(
      countTargetsInHazardRange({ ...lantern, triggered: true }, [
        { id: 1, active: true, x: 2.6, y: 3.4 },
      ]),
    ).toBe(0);

    const rock: ArenaHazard = {
      id: 2,
      kind: 'cracked_rock',
      x: 4.2,
      y: 5.4,
      hitRadius: 0.85,
      triggered: false,
    };
    expect(
      countTargetsInHazardRange(rock, [
        { id: 1, active: true, x: 4.8, y: 3.2 }, // under corridor
        { id: 2, active: true, x: 4.2, y: 6.2 }, // above rock
        { id: 3, active: true, x: 7.5, y: 2.0 }, // outside half-width 2.2
      ]),
    ).toBe(1);
  });

  it('toggles pre-allocated golden targetSignalRing and rock tremor when crows enter trap range', () => {
    const lantern: ArenaHazard = {
      id: 1,
      kind: 'lantern',
      x: 2.6,
      y: 3.4,
      hitRadius: 0.72,
      triggered: false,
    };
    const lEntry = buildHazardVisual(lantern);
    expect(lEntry.targetSignalRing).toBeDefined();
    expect(lEntry.targetSignalRing!.material.depthWrite).toBe(false);

    syncHazardVisualState(lEntry, lantern, 1.0, 0, false, 0);
    expect(lEntry.targetSignalRing!.visible).toBe(false);

    syncHazardVisualState(lEntry, lantern, 1.0, 0, false, 2);
    expect(lEntry.targetSignalRing!.visible).toBe(true);
    expect(lEntry.targetSignalRing!.material.opacity).toBeGreaterThan(0.3);

    const rock: ArenaHazard = {
      id: 2,
      kind: 'cracked_rock',
      x: 4.2,
      y: 5.4,
      hitRadius: 0.85,
      triggered: false,
    };
    const rEntry = buildHazardVisual(rock);
    syncHazardVisualState(rEntry, rock, 0.2, 0, false, 1);
    expect(rEntry.targetSignalRing!.visible).toBe(true);
    expect(rEntry.propMesh.position.x).not.toBe(0);

    syncHazardVisualState(rEntry, { ...rock, triggered: true }, 0.2, 0, false, 1);
    expect(rEntry.targetSignalRing!.visible).toBe(false);
  });

  it('plays stereo-panned trap alert sound once per entry with 3.5s cooldown', () => {
    const bridge = createArenaAudioBridge();
    const playSpy = vi.spyOn(bridge.sfx, 'play');
    const lantern: ArenaHazard = {
      id: 1,
      kind: 'lantern',
      x: 2.6,
      y: 3.4,
      hitRadius: 0.72,
      triggered: false,
    };

    const snapIn = makeFakeSnapshot({
      hazards: [lantern],
      crows: [{ id: 10, x: 3.0, y: 3.4 }],
    });
    const snapOut = makeFakeSnapshot({
      hazards: [lantern],
      crows: [{ id: 10, x: 10.0, y: 3.4 }],
    });

    bridge.syncFrame(snapIn, 0.016);
    bridge.syncFrame(snapIn, 0.016);
    bridge.syncFrame(snapOut, 0.5);
    bridge.syncFrame(snapIn, 0.5); // still inside 3.5s cooldown
    const firstBatch = playSpy.mock.calls.filter(([id]) => id === 'sweet_spot_chime');
    expect(firstBatch).toHaveLength(1);

    // After 3.5s cooldown expires (syncFrame clamps dt to 0.25s), re-entry fires once more
    for (let i = 0; i < 20; i++) {
      bridge.syncFrame(snapOut, 0.2);
    }
    bridge.syncFrame(snapIn, 0.016);
    const secondBatch = playSpy.mock.calls.filter(([id]) => id === 'sweet_spot_chime');
    expect(secondBatch).toHaveLength(2);
    bridge.dispose();
  });

  it('uses plain, jargon-free action microcopy in both TR and EN locales', () => {
    const tr = trLocale as Record<string, string>;
    const en = enLocale as Record<string, string>;
    const required = [
      'cue.focusParry',
      'cue.crowFuneral',
      'cue.disruptorShatter',
      'cue.oilLantern',
      'hud.waveBanner',
      'hud.waveBannerParry',
    ];
    for (const key of required) {
      expect(tr[key], `missing tr ${key}`).toBeTruthy();
      expect(en[key], `missing en ${key}`).toBeTruthy();
    }
    expect(tr['cue.focusParry']!.toLowerCase()).not.toContain('parry');
    expect(tr['cue.crowFuneral']!.toLowerCase()).not.toContain('cenaze');
    expect(tr['cue.disruptorShatter']!.toLowerCase()).not.toContain('shatter');
  });

  it('shows wave ribbon on wave advance, Last Breath vignette at 1 HP, and last-steel / empty quiver states', () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const container = makeFakeElement('div');
    Object.defineProperty(globalThis, 'document', {
      value: {
        createElement: (tag: string) => makeFakeElement(tag),
        createElementNS: (_ns: string, tag: string) => makeFakeElement(tag),
      },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: { innerWidth: 1280, innerHeight: 720 },
      configurable: true,
    });
    restoreDom = () => {
      Object.defineProperty(globalThis, 'document', { value: prevDoc, configurable: true });
      Object.defineProperty(globalThis, 'window', { value: prevWin, configurable: true });
    };

    setLocale('tr');
    const hud = createArenaHud(container as unknown as HTMLElement);
    const waveBanner = findByClass(container, 'ch-wave-banner')[0]!;
    const vignette = findByClass(container, 'ch-last-breath-vignette')[0]!;
    const quiverRow = findByClass(container, 'ch-hud-quiver-row')[0]!;

    hud.update(makeFakeSnapshot({ nodeId: 1, waveIndex: 0, hp: 3, steelArrows: 5 }));
    expect(waveBanner.hidden).toBe(true);
    expect(vignette.hidden).toBe(true);

    // Advance into Node 1 Beat 3 (index 2) -> shows Parry-action ribbon
    hud.update(makeFakeSnapshot({ nodeId: 1, waveIndex: 2, hp: 1, steelArrows: 1 }));
    expect(waveBanner.hidden).toBe(false);
    expect(waveBanner.textContent).toContain('DALIŞTA YÜZÜNE OK BIRAK');
    expect(vignette.hidden).toBe(false);
    expect(quiverRow.children[0]!.classList.contains('ch-arrow-slot--last-steel')).toBe(true);

    // Empty quiver drama
    hud.update(makeFakeSnapshot({ nodeId: 1, waveIndex: 2, hp: 1, steelArrows: 0 }));
    expect(quiverRow.classList.contains('ch-quiver--empty')).toBe(true);
    hud.dispose();
  });
});
