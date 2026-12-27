import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DIVE_DURATION_SEC,
  DEFAULT_DIVE_TELEGRAPH_SEC,
  DEFAULT_INITIAL_ORBIT_GRACE_SEC,
  DIVE_BODY_HIT_BRAKE_PROGRESS,
  DIVE_IMPACT_SEPARATION_SEC,
  createArenaSimulation,
} from '../../src/core/ArenaSimulation';
import {
  ANTI_STALL_MAX_IDLE_SEC,
  DEFAULT_GLOBAL_DIVE_COOLDOWN_SEC,
  DEFAULT_POST_RELEASE_LOCKOUT_SEC,
  TOKEN_GRANT_STAGGER_SEC,
} from '../../src/core/ai/AttackTokenCoordinator';
import { createCrowArchetypeSystem } from '../../src/core/ai/CrowArchetypeSystem';
import {
  DEFAULT_FOCUS_MAX_DURATION_SEC,
  FOCUS_SLOW_MO_SCALE,
  PARRY_WINDOW_SEC,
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

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);
const encountersConfig = parseEncountersConfig(encountersRaw);

describe('Paket D-1: Deliberate Archery Pacing, Wave Breathers & Dive-Hit Braking', () => {
  it('exports the calibrated heavy-gothic D-1/D-1b pacing constants', () => {
    expect(DEFAULT_INITIAL_ORBIT_GRACE_SEC).toBe(3.6);
    expect(DEFAULT_DIVE_TELEGRAPH_SEC).toBe(1.55);
    expect(DEFAULT_DIVE_DURATION_SEC).toBe(4.2);
    expect(DIVE_IMPACT_SEPARATION_SEC).toBe(1.2);
    expect(DIVE_BODY_HIT_BRAKE_PROGRESS).toBe(0.1);

    expect(DEFAULT_GLOBAL_DIVE_COOLDOWN_SEC).toBe(2.8);
    expect(TOKEN_GRANT_STAGGER_SEC).toBe(1.6);
    expect(ANTI_STALL_MAX_IDLE_SEC).toBe(4.2);
    expect(DEFAULT_POST_RELEASE_LOCKOUT_SEC).toBe(3.8);

    expect(FOCUS_SLOW_MO_SCALE).toBe(0.22);
    expect(DEFAULT_FOCUS_MAX_DURATION_SEC).toBe(3.0);
    expect(PARRY_WINDOW_SEC).toBe(0.28);
  });

  it('strictly gates Node 1 waves until 0 crows remain before starting Wave 2 breather', () => {
    for (const nodeId of [1] as const) {
      const enc = encountersConfig.encounters.find((e) => e.nodeId === nodeId)!;
      const singleWaveEnc: EncounterProfile = {
        ...enc,
        waves: [
          {
            delaySec: 0,
            spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }],
          },
          {
            delaySec: 2.2,
            spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }],
          },
        ],
      };

      const sim = createArenaSimulation({
        seed: 500 + nodeId,
        bowsConfig,
        crowsConfig,
        encounter: singleWaveEnc,
        hunterOrigin: { x: -5.2, y: 1.5 },
        initialOrbitGraceSec: 99,
      });

      // First crow spawns immediately
      sim.advanceFrame(1 / 60);
      expect(sim.getSnapshot().crows).toHaveLength(1);
      const firstCrowId = sim.getSnapshot().crows[0]!.id;

      // With 1 crow still alive, Wave 2 must NOT spawn even after 6 seconds
      for (let i = 0; i < 360; i++) {
        sim.advanceFrame(1 / 60);
      }
      expect(sim.getSnapshot().crows).toHaveLength(1);
      expect(sim.getSnapshot().crows[0]!.id).toBe(firstCrowId);

      // Kill the lone crow via aimed shots with ballistic gravity compensation
      let shotCount = 0;
      while (sim.getSnapshot().crows.length > 0 && shotCount < 10) {
        sim.beginDraw();
        for (let t = 0; t < 54; t++) sim.advanceFrame(1 / 60);
        const liveTarget = sim.getSnapshot().crows[0];
        if (!liveTarget) break;
        const dx = liveTarget.x - -5.2;
        const dy = liveTarget.y - 1.5;
        const flightSec = Math.hypot(dx, dy) / 21.5;
        sim.setAimAngle(Math.atan2(dy + 0.5 * 16.5 * flightSec * flightSec, dx));
        sim.releaseShot();
        for (let t = 0; t < 55; t++) sim.advanceFrame(1 / 60);
        shotCount += 1;
      }
      expect(sim.getSnapshot().crows).toHaveLength(0);

      // Immediately after killing the last crow, Wave 2 still waits its 2.2s breather
      for (let i = 0; i < 60; i++) sim.advanceFrame(1 / 60);
      expect(sim.getSnapshot().crows).toHaveLength(0);

      // After breather elapses, Wave 2 spawns
      for (let i = 0; i < 120; i++) sim.advanceFrame(1 / 60);
      expect(sim.getSnapshot().crows).toHaveLength(1);
      expect(sim.getSnapshot().crows[0]!.id).not.toBe(firstCrowId);
    }
  });

  it('sets Node 1 (4-beat Kishotenketsu) and Node 2-3 tightened P1-DENGE-1 breather delays while preserving Node 4', () => {
    for (const nodeId of [1, 2, 3] as const) {
      const enc = encountersConfig.encounters.find((e) => e.nodeId === nodeId)!;
      expect(enc.waves).toHaveLength(nodeId === 1 ? 4 : 3);
      for (let w = 0; w < enc.waves.length; w++) {
        const wave = enc.waves[w]!;
        if (w >= 1) {
          expect(wave.delaySec).toBeGreaterThanOrEqual(0.85);
          expect(wave.delaySec).toBeLessThanOrEqual(1.3);
        }
        for (const group of wave.spawns) {
          expect(group.intervalSec).toBeGreaterThanOrEqual(0.9);
        }
      }
    }

    const n4 = encountersConfig.encounters.find((e) => e.nodeId === 4)!;
    expect(n4.bossId).toBe('blind_bell');
    expect(n4.waves).toHaveLength(1);
    expect(n4.waves[0]!.delaySec).toBe(0.4);
    expect(n4.waves[0]!.spawns).toEqual([
      { crowId: 'carrion', count: 2, intervalSec: 1.2 },
      { crowId: 'armored', count: 1, intervalSec: 0.0 },
    ]);
  });

  it('brakes diving unarmored crows via staggerDive and body hits, but not armored front ricochets', () => {
    const crows = createCrowArchetypeSystem(crowsConfig);
    crows.spawnCrow({ id: 1, archetypeId: 'carrion', x: 5, y: 3, facingX: -1 });

    // Orbiting crow is unaffected
    expect(crows.staggerDive(1, DIVE_BODY_HIT_BRAKE_PROGRESS, DEFAULT_DIVE_DURATION_SEC)).toBe(false);

    // Diving crow pulls back progress and extends timeToImpactSec
    expect(crows.beginDive(1, 0)).toBe(true);
    for (let i = 0; i < 60; i++) {
      crows.stepCrow(1, 1 / 60, { diveDurationSec: DEFAULT_DIVE_DURATION_SEC });
    }
    const before = crows.getCrow(1)!;
    expect(before.aiState).toBe('diving');
    expect(before.diveProgress).toBeGreaterThan(0.2);

    expect(crows.staggerDive(1, DIVE_BODY_HIT_BRAKE_PROGRESS, DEFAULT_DIVE_DURATION_SEC)).toBe(true);
    const after = crows.getCrow(1)!;
    expect(after.diveProgress).toBeCloseTo(before.diveProgress - DIVE_BODY_HIT_BRAKE_PROGRESS, 6);
    expect(after.timeToImpactSec).toBeGreaterThan(before.timeToImpactSec);

    // Live simulation: unarmored diving body hit reduces diveProgress; armored front ricochet does not
    const makeSoloSim = (crowId: 'carrion' | 'armored') =>
      createArenaSimulation({
        seed: 707,
        bowsConfig,
        crowsConfig,
        encounter: {
          nodeId: 3,
          act: 1,
          localeKey: 'node.3',
          mirrorHorizontal: false,
          maxActiveTokens: 1,
          windEnabled: false,
          fogVisibility: 1,
          interactiveHazards: [],
          waves: [
            {
              delaySec: 0,
              spawns: [{ crowId, count: 1, intervalSec: 0 }],
            },
          ],
          unlockBowId: 'hunter',
          unlockDisruptor: false,
        },
        hunterOrigin: { x: -5.2, y: 1.5 },
        initialOrbitGraceSec: 0,
        diveTelegraphSec: 0,
      });

    const carrionSim = makeSoloSim('carrion');
    for (let i = 0; i < 60; i++) carrionSim.advanceFrame(1 / 60);
    const cBeforeHit = carrionSim.getSnapshot().crows[0]!;
    expect(cBeforeHit.aiState).toBe('diving');
    let hitSawBrake = false;
    const prevProgMap = new Map<number, number>();
    carrionSim.events.on('arrow:hit', (e) => {
      if (!e.ricocheted && !e.died && e.zone === 'body') {
        const afterSnap = carrionSim.getSnapshot().crows[0];
        const prev = prevProgMap.get(e.targetId) ?? 0;
        if (afterSnap && afterSnap.diveProgress < prev) {
          hitSawBrake = true;
        }
      }
    });
    // Use low-damage quick draw (~40% draw) aimed slightly below head center so it hits body & survives
    carrionSim.beginDraw();
    for (let i = 0; i < 20; i++) carrionSim.advanceFrame(1 / 60);
    const cAim = carrionSim.getSnapshot().crows[0]!;
    const cDx = cAim.x - -5.2;
    const cDy = cAim.y - 0.12 - 1.5;
    const cDraw = carrionSim.getSnapshot().charge.drawRatio;
    const cSpeed = 21.5 * (0.45 + 0.55 * ((cDraw - 0.25) / 0.75));
    const cFlight = Math.hypot(cDx, cDy) / cSpeed;
    carrionSim.setAimAngle(Math.atan2(cDy + 0.5 * 16.5 * cFlight * cFlight, cDx));
    carrionSim.releaseShot();
    for (let i = 0; i < 75; i++) {
      const pre = carrionSim.getSnapshot().crows[0];
      if (pre) prevProgMap.set(pre.id, pre.diveProgress);
      carrionSim.advanceFrame(1 / 60);
    }
    expect(hitSawBrake).toBe(true);

    const armoredSim = makeSoloSim('armored');
    for (let i = 0; i < 45; i++) armoredSim.advanceFrame(1 / 60);
    let armoredRicocheted = false;
    let armoredBraked = false;
    const armPrevMap = new Map<number, number>();
    armoredSim.events.on('arrow:hit', (e) => {
      if (e.ricocheted) {
        armoredRicocheted = true;
        const afterSnap = armoredSim.getSnapshot().crows[0];
        const prev = armPrevMap.get(e.targetId) ?? 0;
        if (afterSnap && afterSnap.diveProgress < prev) {
          armoredBraked = true;
        }
      }
    });
    armoredSim.beginDraw();
    for (let i = 0; i < 52; i++) armoredSim.advanceFrame(1 / 60);
    const aTarget = armoredSim.getSnapshot().crows[0]!;
    const aDx = aTarget.x - -5.2;
    const aDy = aTarget.y - 1.5;
    const aFlight = Math.hypot(aDx, aDy) / 21.5;
    armoredSim.setAimAngle(Math.atan2(aDy + 0.5 * 16.5 * aFlight * aFlight, aDx));
    armoredSim.releaseShot();
    for (let i = 0; i < 65; i++) {
      const pre = armoredSim.getSnapshot().crows[0];
      if (pre) armPrevMap.set(pre.id, pre.diveProgress);
      armoredSim.advanceFrame(1 / 60);
    }
    expect(armoredRicocheted).toBe(true);
    expect(armoredBraked).toBe(false);
  });

  it('maintains >= 1.2s impact-time separation between concurrent dives on Node 2', () => {
    const n2 = encountersConfig.encounters.find((e) => e.nodeId === 2)!;
    const sim = createArenaSimulation({
      seed: 909,
      bowsConfig,
      crowsConfig,
      encounter: n2,
      hunterOrigin: { x: -5.2, y: 1.5 },
    });

    const seenStartIds = new Set<number>();
    let observedDualDives = 0;

    for (let i = 0; i < 18 * 60; i++) {
      sim.advanceFrame(1 / 60);
      const snap = sim.getSnapshot();
      const activeDivers = snap.crows.filter(
        (c) => c.aiState === 'telegraph' || c.aiState === 'diving',
      );
      if (activeDivers.length >= 2) {
        observedDualDives += 1;
        // Whenever both are actively diving with finite ETAs, verify separation on spawn tick
        const [a, b] = activeDivers;
        if (
          a &&
          b &&
          (!seenStartIds.has(a.id) || !seenStartIds.has(b.id)) &&
          Number.isFinite(a.timeToImpactSec) &&
          Number.isFinite(b.timeToImpactSec)
        ) {
          expect(Math.abs(a.timeToImpactSec - b.timeToImpactSec)).toBeGreaterThanOrEqual(
            DIVE_IMPACT_SEPARATION_SEC - 0.1,
          );
        }
      }
      for (const d of activeDivers) seenStartIds.add(d.id);
    }

    expect(observedDualDives).toBeGreaterThan(0);
  });
});
