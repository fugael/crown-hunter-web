import { afterEach, describe, expect, it } from 'vitest';
import {
  type ArenaSnapshot,
  createArenaSimulation,
} from '../../src/core/ArenaSimulation';
import type { BlindBellSnapshot } from '../../src/core/ai/bosses/BlindBellBoss';
import {
  type EncounterProfile,
  parseBowsConfig,
  parseCrowsConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';
import enLocale from '../../src/data/locales/en.json';
import trLocale from '../../src/data/locales/tr.json';
import {
  computeBossHudReadoutState,
  createArenaHud,
} from '../../src/ui/ArenaHud';
import { setLocale } from '../../src/ui/i18n';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);

function makeNode4Snapshot(): ArenaSnapshot {
  const encounter: EncounterProfile = {
    nodeId: 4,
    act: 1,
    localeKey: 'node.4',
    mirrorHorizontal: false,
    maxActiveTokens: 2,
    windEnabled: false,
    fogVisibility: 0.85,
    interactiveHazards: [],
    waves: [
      {
        delaySec: 999,
        spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }],
      },
    ],
    bossId: 'blind_bell',
    unlockDisruptor: true,
    rewardRelicId: 'cracked_bell_shard',
  };
  const sim = createArenaSimulation({
    seed: 3101,
    bowsConfig,
    crowsConfig,
    encounter,
    initialUnlockedBows: ['hunter', 'bone'],
    initiallyUnlockDisruptor: true,
    spawnBossImmediately: true,
  });
  sim.stepFixedTick();
  return sim.getSnapshot();
}

function withBoss(
  base: ArenaSnapshot,
  patch: Partial<BlindBellSnapshot>,
  chargePatch?: Partial<ArenaSnapshot['charge']>,
): ArenaSnapshot {
  return {
    ...base,
    charge: chargePatch ? { ...base.charge, ...chargePatch } : base.charge,
    boss: base.boss ? { ...base.boss, ...patch } : null,
  };
}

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
  setProperty(name: string, value: string): void {
    this.props.set(name, value);
  }
}

class FakeElement {
  readonly tagName: string;
  readonly classList = new FakeClassList();
  readonly style = new FakeStyle();
  readonly dataset: Record<string, string> = {};
  readonly children: FakeElement[] = [];
  readonly attrs = new Map<string, string>();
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
  addEventListener(): void {}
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
  Object.defineProperty(globalThis, 'document', {
    value: {
      createElement: (tag: string) => new FakeElement(tag),
      createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
    },
    configurable: true,
    writable: true,
  });
  return {
    container: new FakeElement('div'),
    restore: () => {
      if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
      else Reflect.deleteProperty(globalThis, 'document');
    },
  };
}

describe('Paket B-3a: Gothic Boss I HUD Readability & Sound Tension', () => {
  let domCleanup: (() => void) | null = null;

  afterEach(() => {
    domCleanup?.();
    domCleanup = null;
    setLocale('tr');
  });

  it('hides Boss HUD when no boss is active and exposes 50% Phase II notch and hpRatio when active', () => {
    const base = makeNode4Snapshot();
    expect(computeBossHudReadoutState({ ...base, boss: null }).visible).toBe(false);

    const active = computeBossHudReadoutState(
      withBoss(base, { hp: 315, maxHp: 420, hpRatio: 0.75, phase: 1 }),
    );
    expect(active.visible).toBe(true);
    expect(active.showPhase2Notch).toBe(true);
    expect(active.phase2NotchBroken).toBe(false);
    expect(active.hpRatio).toBeCloseTo(0.75, 4);
    expect(active.statusMode).toBe('armored_idle');
  });

  it('resolves strict status priority and sub-bar modes across transition, double-dive, deafened and parry-staggered', () => {
    const base = makeNode4Snapshot();

    const trans = computeBossHudReadoutState(
      withBoss(base, {
        phase: 2,
        isPhaseTransition: true,
        isDoubleDiveChain: true,
        isDeafened: true,
        isParryStaggered: true,
      }),
    );
    expect(trans.statusMode).toBe('phase_transition');
    expect(trans.subBarMode).toBe('phase_lock');

    const dbl = computeBossHudReadoutState(
      withBoss(base, {
        phase: 2,
        isPhaseTransition: false,
        isDoubleDiveChain: true,
        isDeafened: true,
      }),
    );
    expect(dbl.statusMode).toBe('double_dive');

    const deaf = computeBossHudReadoutState(
      withBoss(base, {
        state: 'deafened',
        isDeafened: true,
        deafenedDamageCapRatio: 0.65,
      }),
    );
    expect(deaf.statusMode).toBe('deafened');
    expect(deaf.subBarMode).toBe('deafen_cap');
    expect(deaf.subBarRatio).toBeCloseTo(0.65, 4);

    const stag = computeBossHudReadoutState(
      withBoss(base, {
        state: 'parry_staggered',
        isParryStaggered: true,
      }),
    );
    expect(stag.statusMode).toBe('parry_staggered');
    expect(stag.subBarMode).toBe('parry_stagger');
  });

  it('reports warning at 0.63 draw in Phase 1 (0.70 threshold), triggered in Phase 2 (0.60), and quiet while deafened', () => {
    const base = makeNode4Snapshot();

    const p1 = computeBossHudReadoutState(
      withBoss(base, { phase: 1, state: 'searching' }, { isDrawing: true, drawRatio: 0.63 }),
    );
    expect(p1.soundTension).toBe('warning');

    const p2 = computeBossHudReadoutState(
      withBoss(base, { phase: 2, state: 'searching' }, { isDrawing: true, drawRatio: 0.63 }),
    );
    expect(p2.soundTension).toBe('triggered');

    const deaf = computeBossHudReadoutState(
      withBoss(base, { phase: 2, state: 'deafened', isDeafened: true }, { isDrawing: true, drawRatio: 0.95 }),
    );
    expect(deaf.soundTension).toBe('quiet');
  });

  it('renders Phase II notch, status badge and deafen cap sub-bar in ArenaHud DOM and hides cleanly without boss', () => {
    const dom = installFakeDom();
    domCleanup = dom.restore;
    setLocale('tr');

    const hud = createArenaHud(dom.container as unknown as HTMLElement);
    const base = makeNode4Snapshot();
    const bossBar = findByClass(dom.container, 'ch-boss-bar')[0]!;
    const notch = findByClass(dom.container, 'ch-boss-phase-notch')[0]!;
    const status = findByClass(dom.container, 'ch-boss-status')[0]!;
    const subTrack = findByClass(dom.container, 'ch-boss-subtrack')[0]!;
    const subFill = findByClass(dom.container, 'ch-boss-subfill')[0]!;

    hud.update(
      withBoss(base, {
        phase: 2,
        state: 'deafened',
        isDeafened: true,
        deafenedDamageCapRatio: 0.5,
      }),
    );
    expect(bossBar.hidden).toBe(false);
    expect(notch.hidden).toBe(false);
    expect(notch.classList.contains('ch-boss-phase-notch--broken')).toBe(true);
    expect(bossBar.classList.contains('ch-boss-bar--deafened')).toBe(true);
    expect(status.textContent).toBe('SAĞIRLAŞTI · 2X HASAR');
    expect(subTrack.hidden).toBe(false);
    expect(subTrack.classList.contains('ch-boss-subtrack--deafen-cap')).toBe(true);
    expect(subFill.style.width).toBe('50%');

    hud.update({ ...base, boss: null });
    expect(bossBar.hidden).toBe(true);
    expect(subTrack.hidden).toBe(true);

    hud.dispose();
  });

  it('keeps all new Boss I HUD TR and EN locale keys in 1:1 parity', () => {
    const tr = trLocale as Record<string, string>;
    const en = enLocale as Record<string, string>;
    for (const key of [
      'boss.blindBell.phase1',
      'boss.blindBell.phase2',
      'boss.blindBell.soundLock',
      'boss.blindBell.deafened',
      'boss.blindBell.phaseTransition',
      'boss.blindBell.doubleDive',
      'boss.blindBell.parryStaggered',
    ]) {
      expect(tr[key], `Missing tr key ${key}`).toBeTruthy();
      expect(en[key], `Missing en key ${key}`).toBeTruthy();
    }
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
  });
});
