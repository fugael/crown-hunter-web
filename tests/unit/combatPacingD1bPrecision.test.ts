import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_DIVE_DURATION_SEC,
  DEFAULT_DIVE_TELEGRAPH_SEC,
  DEFAULT_INITIAL_ORBIT_GRACE_SEC,
  DIVE_IMPACT_SEPARATION_SEC,
  ORBIT_HOVER_PAUSE_MAX_SEC,
  ORBIT_HOVER_PAUSE_MIN_SEC,
  createArenaSimulation,
} from '../../src/core/ArenaSimulation';
import { DEFAULT_GRAVITY } from '../../src/core/ballistics/BallisticsEngine';
import {
  OVERDRAW_THRESHOLD_SEC,
  SWEET_SPOT_WINDOW_SEC,
} from '../../src/core/combat/BowChargeSystem';
import {
  DEFAULT_FOCUS_MAX_DURATION_SEC,
  FOCUS_SLOW_MO_SCALE,
} from '../../src/core/combat/ParryAndFocusSystem';
import {
  type EncounterProfile,
  parseBowsConfig,
  parseCrowsConfig,
  parseEncountersConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';
import encountersRaw from '../../src/data/encounters.json';
import {
  ARCHER_AIM_HINT_MAX_LENGTH,
  ARCHER_AIM_HINT_SEGMENTS,
  computeBallisticAimHintLocalPoints,
} from '../../src/render/ArcherRig';
import { createArenaInputController } from '../../src/render/ArenaInputController';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);
const encountersConfig = parseEncountersConfig(encountersRaw);

function totalCrowsInEncounter(enc: EncounterProfile): number {
  return enc.waves.reduce(
    (sum, w) => sum + w.spawns.reduce((ws, s) => ws + s.count, 0),
    0,
  );
}

describe('Paket D-1b: Slow Sniper Archery Profile, Hover Pauses, Q Let-Down & Curved 1.2m Ink Arc', () => {
  it('verifies D-1b ballistic, charge, focus, and bows.json precision values', () => {
    expect(DEFAULT_GRAVITY).toBe(-16.5);
    expect(SWEET_SPOT_WINDOW_SEC).toBe(0.55);
    expect(OVERDRAW_THRESHOLD_SEC).toBe(3.4);
    expect(FOCUS_SLOW_MO_SCALE).toBe(0.22);
    expect(DEFAULT_FOCUS_MAX_DURATION_SEC).toBe(3.0);
    expect(DEFAULT_INITIAL_ORBIT_GRACE_SEC).toBe(3.6);
    expect(DEFAULT_DIVE_TELEGRAPH_SEC).toBe(1.55);
    expect(DEFAULT_DIVE_DURATION_SEC).toBe(4.2);
    expect(DIVE_IMPACT_SEPARATION_SEC).toBe(1.2);
    expect(ORBIT_HOVER_PAUSE_MIN_SEC).toBe(1.3);
    expect(ORBIT_HOVER_PAUSE_MAX_SEC).toBe(1.8);

    const hunter = bowsConfig.bows.find((b) => b.id === 'hunter')!;
    const willow = bowsConfig.bows.find((b) => b.id === 'willow')!;
    const bone = bowsConfig.bows.find((b) => b.id === 'bone')!;
    expect(hunter.fullDrawTimeSec).toBe(0.82);
    expect(hunter.launchSpeed).toBe(21.5);
    expect(willow.fullDrawTimeSec).toBe(0.32);
    expect(willow.launchSpeed).toBe(18.5);
    expect(bone.fullDrawTimeSec).toBe(1.55);
    expect(bone.launchSpeed).toBe(28);
  });

  it('pauses orbiting crow horizontally for >= 1.2s at orbit extremes (Hover-Scan Pause) then resumes', () => {
    const soloEnc: EncounterProfile = {
      nodeId: 1,
      act: 1,
      localeKey: 'node.1',
      mirrorHorizontal: false,
      maxActiveTokens: 1,
      windEnabled: false,
      fogVisibility: 1,
      interactiveHazards: [],
      waves: [
        {
          delaySec: 0,
          spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }],
        },
      ],
      unlockBowId: 'hunter',
      unlockDisruptor: false,
    };

    const sim = createArenaSimulation({
      seed: 42,
      bowsConfig,
      crowsConfig,
      encounter: soloEnc,
      hunterOrigin: { x: -5.2, y: 1.5 },
      initialOrbitGraceSec: 25,
    });

    const dt = 1 / 60;
    const xs: number[] = [];
    for (let i = 0; i < Math.round(14 * 60); i++) {
      sim.advanceFrame(dt);
      const crow = sim.getSnapshot().crows[0];
      if (crow) xs.push(crow.x);
    }

    // Track longest contiguous window where crow stays within |dx| < 0.08m
    let maxSteadyTicks = 0;
    let steadyStart = 0;
    for (let i = 1; i < xs.length; i++) {
      if (Math.abs(xs[i]! - xs[steadyStart]!) < 0.08) {
        maxSteadyTicks = Math.max(maxSteadyTicks, i - steadyStart + 1);
      } else {
        steadyStart = i;
      }
    }

    // Overall crow definitely glided horizontally across orbit (not frozen forever)
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    expect(maxX - minX).toBeGreaterThan(1.5);
    // And paused for at least ~1.2s (72 ticks) at an extremum
    expect(maxSteadyTicks * dt).toBeGreaterThanOrEqual(1.2);
  });

  it('cancels an active draw silently on KeyQ without spending steel arrows', () => {
    const fakeListeners = new Map<string, Set<EventListener>>();
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevHTMLElement = globalThis.HTMLElement;

    class MockHTMLElement {
      closest(): null {
        return null;
      }
    }

    const mockWindow = {
      innerWidth: 1280,
      innerHeight: 720,
      addEventListener(type: string, fn: EventListener) {
        if (!fakeListeners.has(type)) fakeListeners.set(type, new Set());
        fakeListeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: EventListener) {
        fakeListeners.get(type)?.delete(fn);
      },
    };

    Object.defineProperty(globalThis, 'window', {
      value: mockWindow,
      configurable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: { querySelector: () => null },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'HTMLElement', {
      value: MockHTMLElement,
      configurable: true,
    });

    try {
      const n1 = encountersConfig.encounters.find((e) => e.nodeId === 1)!;
      const sim = createArenaSimulation({
        seed: 77,
        bowsConfig,
        crowsConfig,
        encounter: n1,
        hunterOrigin: { x: -5.2, y: 1.5 },
      });

      const onDrawCancel = vi.fn(() => sim.cancelDraw());
      const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
      const fakeDom = new MockHTMLElement() as unknown as HTMLElement;
      const ctrl = createArenaInputController(fakeDom, camera, {
        onAimWorldPoint: vi.fn(),
        onParallax: vi.fn(),
        onDrawStart: () => sim.beginDraw(),
        onDrawRelease: () => sim.releaseShot(),
        onDrawCancel,
        onDisruptorFire: vi.fn(),
        onSelectBow: vi.fn(),
        onCycleBow: vi.fn(),
        onFocusChange: vi.fn(),
        onRetry: vi.fn(),
      });

      const emit = (type: string, event: unknown) => {
        for (const fn of fakeListeners.get(type) ?? []) {
          fn(event as Event);
        }
      };

      // Begin draw via left mouse down
      emit('mousedown', { button: 0, target: fakeDom });
      for (let i = 0; i < 30; i++) sim.advanceFrame(1 / 60);
      expect(sim.getSnapshot().charge.isDrawing).toBe(true);

      // Press Q to silently relax bow without spending arrows
      emit('keydown', { code: 'KeyQ', target: fakeDom, preventDefault: vi.fn() });
      expect(onDrawCancel).toHaveBeenCalledTimes(1);
      expect(sim.getSnapshot().charge.isDrawing).toBe(false);
      expect(sim.getSnapshot().quiver.steelArrows).toBe(5);

      // Pressing Q again while idle must not trigger duplicate cancel
      emit('keydown', { code: 'KeyQ', target: fakeDom, preventDefault: vi.fn() });
      expect(onDrawCancel).toHaveBeenCalledTimes(1);

      // Releasing mouse after Q cancel does not fire
      emit('mouseup', { button: 0, target: fakeDom });
      expect(sim.getSnapshot().quiver.steelArrows).toBe(5);

      ctrl.dispose();
    } finally {
      Object.defineProperty(globalThis, 'window', {
        value: prevWindow,
        configurable: true,
      });
      Object.defineProperty(globalThis, 'document', {
        value: prevDocument,
        configurable: true,
      });
      Object.defineProperty(globalThis, 'HTMLElement', {
        value: prevHTMLElement,
        configurable: true,
      });
    }
  });

  it('bends the curved 6-segment aim hint with gravity & wind and strictly clamps <= 1.2m in both facings', () => {
    const buf = new Float32Array((ARCHER_AIM_HINT_SEGMENTS + 1) * 3);
    const rigScale = 0.7;
    const muzzleLocalX = 1.22;

    for (const facingSign of [1, -1] as const) {
      const hunterRes = computeBallisticAimHintLocalPoints({
        muzzleLocalX,
        rigScale,
        facingSign,
        localAimAngleRad: 0.25,
        drawRatio: 1.0,
        launchSpeed: 21.5,
        gravity: DEFAULT_GRAVITY,
        windForce: 0,
        windSensitivity: 1.0,
      }, buf);

      expect(hunterRes.worldChordLength).toBeLessThanOrEqual(
        ARCHER_AIM_HINT_MAX_LENGTH + 1e-6,
      );
      // Every vertex stays strictly within 1.2m world distance of muzzle
      for (let i = 0; i <= ARCHER_AIM_HINT_SEGMENTS; i++) {
        const dlx = (buf[i * 3]! - muzzleLocalX) * rigScale;
        const dly = buf[i * 3 + 1]! * rigScale;
        expect(Math.hypot(dlx, dly)).toBeLessThanOrEqual(
          ARCHER_AIM_HINT_MAX_LENGTH + 1e-5,
        );
      }
      // Gravity pulls tip below the straight local aim line (tipLocalY < 0)
      expect(hunterRes.tipLocalY).toBeLessThan(0);

      // Faster Bone Bow (28 m/s) drops noticeably less than slower Willow Bow (18.5 m/s)
      const boneBuf = new Float32Array((ARCHER_AIM_HINT_SEGMENTS + 1) * 3);
      const willowBuf = new Float32Array((ARCHER_AIM_HINT_SEGMENTS + 1) * 3);
      const boneRes = computeBallisticAimHintLocalPoints({
        muzzleLocalX,
        rigScale,
        facingSign,
        localAimAngleRad: 0.1,
        drawRatio: 1.0,
        launchSpeed: 28,
        gravity: DEFAULT_GRAVITY,
        windForce: 0,
        windSensitivity: 0.35,
      }, boneBuf);
      const willowRes = computeBallisticAimHintLocalPoints({
        muzzleLocalX,
        rigScale,
        facingSign,
        localAimAngleRad: 0.1,
        drawRatio: 1.0,
        launchSpeed: 18.5,
        gravity: DEFAULT_GRAVITY,
        windForce: 0,
        windSensitivity: 1.6,
      }, willowBuf);
      expect(Math.abs(boneRes.tipLocalY)).toBeLessThan(
        Math.abs(willowRes.tipLocalY),
      );
    }

    // Wind shifts tip in the direction of the wind force along world X
    const calmBuf = new Float32Array((ARCHER_AIM_HINT_SEGMENTS + 1) * 3);
    const tailwindBuf = new Float32Array((ARCHER_AIM_HINT_SEGMENTS + 1) * 3);
    const headwindBuf = new Float32Array((ARCHER_AIM_HINT_SEGMENTS + 1) * 3);
    const calm = computeBallisticAimHintLocalPoints({
      muzzleLocalX,
      rigScale,
      facingSign: 1,
      localAimAngleRad: 0,
      drawRatio: 1.0,
      launchSpeed: 18.5,
      gravity: DEFAULT_GRAVITY,
      windForce: 0,
      windSensitivity: 1.6,
    }, calmBuf);
    const tailwind = computeBallisticAimHintLocalPoints({
      muzzleLocalX,
      rigScale,
      facingSign: 1,
      localAimAngleRad: 0,
      drawRatio: 1.0,
      launchSpeed: 18.5,
      gravity: DEFAULT_GRAVITY,
      windForce: 8,
      windSensitivity: 1.6,
    }, tailwindBuf);
    const headwind = computeBallisticAimHintLocalPoints({
      muzzleLocalX,
      rigScale,
      facingSign: 1,
      localAimAngleRad: 0,
      drawRatio: 1.0,
      launchSpeed: 18.5,
      gravity: DEFAULT_GRAVITY,
      windForce: -8,
      windSensitivity: 1.6,
    }, headwindBuf);
    expect(tailwind.tipLocalX).toBeGreaterThan(calm.tipLocalX);
    expect(headwind.tipLocalX).toBeLessThan(calm.tipLocalX);
  });

  it('preserves Act I escalation counts (8/15/14 crows, breathers, >= 1.2s intervals) and leaves Node 4 untouched', () => {
    const n1 = encountersConfig.encounters.find((e) => e.nodeId === 1)!;
    const n2 = encountersConfig.encounters.find((e) => e.nodeId === 2)!;
    const n3 = encountersConfig.encounters.find((e) => e.nodeId === 3)!;
    const n4 = encountersConfig.encounters.find((e) => e.nodeId === 4)!;

    expect(totalCrowsInEncounter(n1)).toBe(8);
    expect(totalCrowsInEncounter(n2)).toBe(15);
    expect(totalCrowsInEncounter(n3)).toBe(14);

    for (let w = 1; w < n1.waves.length; w++) {
      expect(n1.waves[w]!.delaySec).toBeGreaterThanOrEqual(2.2);
    }
    for (const enc of [n2, n3]) {
      expect(enc.waves[1]!.delaySec).toBeGreaterThanOrEqual(2.0);
      expect(enc.waves[2]!.delaySec).toBeGreaterThanOrEqual(2.0);
    }
    for (const enc of [n1, n2, n3]) {
      for (const w of enc.waves) {
        for (const s of w.spawns) {
          expect(s.intervalSec).toBeGreaterThanOrEqual(enc.nodeId === 1 ? 1.5 : 1.2);
        }
      }
    }

    expect(n4.bossId).toBe('blind_bell');
    expect(n4.waves).toHaveLength(1);
    expect(n4.waves[0]!.delaySec).toBe(0.4);
    expect(totalCrowsInEncounter(n4)).toBe(3);
  });
});
