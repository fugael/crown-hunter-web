import { afterEach, describe, expect, it } from 'vitest';
import {
  CROW_ORBIT_MAX_Y,
  createArenaSimulation,
} from '../../src/core/ArenaSimulation';
import {
  BLIND_BELL_PHASE1_ANTISTALL_SEC,
  createBlindBellBoss,
} from '../../src/core/ai/bosses/BlindBellBoss';
import { createWaveEncounterManager } from '../../src/core/campaign/WaveEncounterManager';
import {
  parseBowsConfig,
  parseCrowsConfig,
  parseEncountersConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';
import encountersRaw from '../../src/data/encounters.json';
import {
  clampMicroCuePosition,
  createArenaHud,
} from '../../src/ui/ArenaHud';
import { setLocale, t } from '../../src/ui/i18n';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);
const encountersConfig = parseEncountersConfig(encountersRaw);

type Listener = (event?: unknown) => void;

class FakeClassList {
  private readonly set = new Set<string>();
  add(...tokens: string[]): void {
    for (const tok of tokens) this.set.add(tok);
  }
  remove(...tokens: string[]): void {
    for (const tok of tokens) this.set.delete(tok);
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
  left = '';
  top = '';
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
  offsetWidth = 0;
  offsetHeight = 0;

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
    if (val === '') this.children.length = 0;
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
  addEventListener(event: string, cb: Listener): void {
    const arr = this.listeners.get(event) ?? [];
    arr.push(cb);
    this.listeners.set(event, arr);
  }
  removeEventListener(event: string, cb: Listener): void {
    const arr = this.listeners.get(event);
    if (!arr) return;
    const idx = arr.indexOf(cb);
    if (idx >= 0) arr.splice(idx, 1);
  }
}

function findByClass(root: FakeElement, cls: string): FakeElement[] {
  const out: FakeElement[] = [];
  const walk = (node: FakeElement): void => {
    if (node.classList.contains(cls)) out.push(node);
    for (const child of node.children) walk(child);
  };
  walk(root);
  return out;
}

function installFakeDom(): { container: FakeElement; restore: () => void } {
  const prevDoc = (globalThis as Record<string, unknown>).document;
  const prevWin = (globalThis as Record<string, unknown>).window;
  const container = new FakeElement('div');
  const fakeDoc = {
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
    body: container,
  };
  Object.defineProperty(globalThis, 'document', {
    value: fakeDoc,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: { innerWidth: 1280, innerHeight: 720 },
    configurable: true,
  });
  return {
    container,
    restore: () => {
      Object.defineProperty(globalThis, 'document', {
        value: prevDoc,
        configurable: true,
      });
      Object.defineProperty(globalThis, 'window', {
        value: prevWin,
        configurable: true,
      });
    },
  };
}

let restoreDom: (() => void) | null = null;

afterEach(() => {
  if (restoreDom) {
    restoreDom();
    restoreDom = null;
  }
  setLocale('tr');
});

describe('Paket D-1 QA fixes', () => {
  it('keeps Node 1 wave counter on 1/4 while first crow is alive and advances to 2/4 only after clear', () => {
    const node1 = encountersConfig.encounters.find((e) => e.nodeId === 1)!;
    const mgr = createWaveEncounterManager(node1, {
      maxRemainingToAdvanceWave: 0,
    });

    let alive = 0;
    for (let i = 0; i < 30; i++) {
      const spawned = mgr.step(0.1, alive);
      alive += spawned.length;
    }
    expect(alive).toBe(1);
    expect(mgr.getState(alive).currentWaveIndex).toBe(0);
    expect(mgr.getState(alive).totalWaves).toBe(4);

    // Waiting 5s with Wave 1 crow still alive must remain on Wave 1 (never 2/4)
    for (let i = 0; i < 50; i++) {
      expect(mgr.step(0.1, alive)).toEqual([]);
      expect(mgr.getState(alive).currentWaveIndex).toBe(0);
    }

    // Once Wave 1 crow dies (alive = 0), gate opens and wave index advances to 1 (2/4)
    mgr.step(0.1, 0);
    expect(mgr.getState(0).currentWaveIndex).toBe(1);

    // End-to-end check with ArenaSimulation + HUD text
    const dom = installFakeDom();
    restoreDom = dom.restore;
    setLocale('tr');
    const sim = createArenaSimulation({
      seed: 101,
      bowsConfig,
      crowsConfig,
      encounter: node1,
      initialUnlockedBows: ['hunter'],
      initiallyUnlockDisruptor: false,
    });
    for (let i = 0; i < 180; i++) sim.stepFixedTick(1 / 60);
    const snap = sim.getSnapshot();
    expect(snap.crows.length).toBe(1);
    expect(snap.wave.currentWaveIndex).toBe(0);

    const hud = createArenaHud(dom.container as unknown as HTMLElement);
    hud.update(snap, {
      unlockedBowIds: ['hunter'],
      disruptorUnlocked: false,
      ironSealCount: 0,
    });
    const waveEl = findByClass(dom.container, 'ch-hud-wave')[0]!;
    expect(waveEl.textContent).toContain('Dalga 1/4');
    expect(waveEl.textContent).not.toContain('Dalga 2/4');
    hud.dispose();
  });

  it('triggers a deterministic Blind Bell Phase-1 impatience dive after 12+ seconds of silence', () => {
    const boss = createBlindBellBoss();
    const spawned = boss.spawn();
    expect(spawned.y).toBeCloseTo(3.25, 3);

    const hunterPos = { x: -6.0, y: -0.5 };
    let sawSoundLock = false;
    let sawDive = false;
    let diveStartSec = -1;

    // 14 seconds of total silence (no draw, no shot, no disruptor)
    for (let i = 0; i < 280; i++) {
      const tSec = (i + 1) * 0.05;
      boss.step(0.05, hunterPos);
      const state = boss.getSnapshot().state;
      if (state === 'sound_lock') sawSoundLock = true;
      if (state === 'lightning_dive' && !sawDive) {
        sawDive = true;
        diveStartSec = tSec;
        break;
      }
      if (tSec < 6.0) {
        expect(state).not.toBe('lightning_dive');
      }
    }

    expect(BLIND_BELL_PHASE1_ANTISTALL_SEC).toBeGreaterThanOrEqual(7.5);
    expect(BLIND_BELL_PHASE1_ANTISTALL_SEC).toBeLessThanOrEqual(12);
    expect(sawSoundLock).toBe(true);
    expect(sawDive).toBe(true);
    expect(diveStartSec).toBeGreaterThanOrEqual(BLIND_BELL_PHASE1_ANTISTALL_SEC);
    expect(diveStartSec).toBeLessThanOrEqual(12.2);
  });

  it('clamps crow spawn and orbit Y strictly below the top HUD safety ceiling', () => {
    for (const nodeId of [1, 2, 3]) {
      const encounter = encountersConfig.encounters.find(
        (e) => e.nodeId === nodeId,
      )!;
      const sim = createArenaSimulation({
        seed: 202 + nodeId,
        bowsConfig,
        crowsConfig,
        encounter,
      });

      let maxObservedY = -Infinity;
      for (let i = 0; i < 600; i++) {
        sim.stepFixedTick(1 / 60);
        for (const crow of sim.getSnapshot().crows) {
          if (crow.y > maxObservedY) maxObservedY = crow.y;
          expect(crow.y).toBeLessThanOrEqual(CROW_ORBIT_MAX_Y + 1e-6);
        }
      }
      expect(maxObservedY).toBeGreaterThan(1.5);
    }
  });

  it('displays Boss label instead of Wave 1/1 in top-left HUD, ×2 Ok badge, and defeat-only retry label', () => {
    const dom = installFakeDom();
    restoreDom = dom.restore;
    setLocale('tr');

    const node4 = encountersConfig.encounters.find((e) => e.nodeId === 4)!;
    const sim = createArenaSimulation({
      seed: 404,
      bowsConfig,
      crowsConfig,
      encounter: node4,
      initialUnlockedBows: ['hunter', 'bone'],
      initiallyUnlockDisruptor: true,
      spawnBossImmediately: true,
    });
    sim.stepFixedTick(1 / 60);
    const bossSnap = sim.getSnapshot();
    expect(bossSnap.boss?.active).toBe(true);
    expect(bossSnap.boss?.y).toBeCloseTo(3.25, 2);

    const hud = createArenaHud(dom.container as unknown as HTMLElement);
    hud.update(bossSnap, {
      unlockedBowIds: ['hunter', 'bone'],
      disruptorUnlocked: true,
      ironSealCount: 0,
    });

    const waveEl = findByClass(dom.container, 'ch-hud-wave')[0]!;
    expect(waveEl.textContent).toBe('Baş Düşman · Faz I');
    expect(waveEl.textContent).not.toContain('Dalga 1/1');

    const waveBanner = findByClass(dom.container, 'ch-wave-banner')[0]!;
    expect(waveBanner.hidden).toBe(true);

    const boneAmmoBadge = findByClass(dom.container, 'ch-bow-ammo-badge')[0]!;
    expect(boneAmmoBadge.textContent).toBe('×2 Ok');
    expect(t('controls.retry')).toBe('Hızlı Tekrar (Yenilgide)');

    setLocale('en');
    expect(waveEl.textContent).toBe('Boss · Phase I');
    expect(boneAmmoBadge.textContent).toBe('×2 Arrows');
    expect(t('controls.retry')).toBe('Fast Retry (On Defeat)');

    hud.dispose();
  });

  it('clamps world-anchored micro-cues away from the right edge and top-right HUD band', () => {
    const viewportW = 1280;
    const viewportH = 720;
    const cueW = 300;
    const cueH = 40;

    // Right-edge overflow case
    const rightClamped = clampMicroCuePosition(
      1265,
      360,
      viewportW,
      viewportH,
      cueW,
      cueH,
    );
    expect(rightClamped.x + cueW * 0.5).toBeLessThanOrEqual(viewportW - 12);
    expect(rightClamped.x - cueW * 0.5).toBeGreaterThanOrEqual(12);

    // Top-right HUD collision case (Mute [M] / Iron Seals / Relics zone)
    const topRightClamped = clampMicroCuePosition(
      1220,
      60,
      viewportW,
      viewportH,
      cueW,
      cueH,
    );
    expect(topRightClamped.x + cueW * 0.5).toBeLessThanOrEqual(viewportW - 12);
    expect(topRightClamped.y - cueH).toBeGreaterThanOrEqual(116);

    // Left-edge overflow guard
    const leftClamped = clampMicroCuePosition(
      10,
      360,
      viewportW,
      viewportH,
      cueW,
      cueH,
    );
    expect(leftClamped.x - cueW * 0.5).toBeGreaterThanOrEqual(12);
  });
});
