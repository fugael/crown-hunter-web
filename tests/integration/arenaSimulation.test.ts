import { describe, expect, it } from 'vitest';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';
import encountersRaw from '../../src/data/encounters.json';
import { createArenaSimulation } from '../../src/core/ArenaSimulation';
import {
  type EncounterProfile,
  parseBowsConfig,
  parseCrowsConfig,
  parseEncountersConfig,
} from '../../src/core/schemas/gameDataSchemas';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);
const encountersConfig = parseEncountersConfig(encountersRaw);

const singleArmoredTestEncounter: EncounterProfile = {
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
      spawns: [{ crowId: 'armored', count: 1, intervalSec: 0 }],
    },
  ],
  unlockDisruptor: true,
};

describe('ArenaSimulation (M-GATE 0 Integration)', () => {
  it('is bit-for-bit deterministic across 300 ticks with identical seed and commands', () => {
    const run = () => {
      const sim = createArenaSimulation({
        seed: 202612,
        bowsConfig,
        crowsConfig,
        encounter: encountersConfig.encounters[0]!,
      });
      for (let tick = 0; tick < 300; tick++) {
        if (tick === 10) {
          sim.setAimAngle(0.35);
          sim.beginDraw();
        }
        if (tick === 45) {
          sim.releaseShot();
        }
        if (tick === 120) {
          sim.setAimAngle(0.42);
          sim.beginDraw();
        }
        if (tick === 160) {
          sim.releaseShot();
        }
        sim.stepFixedTick();
      }
      return sim.getSnapshot();
    };

    expect(run()).toEqual(run());
  });

  it('executes full embed -> slow -> Disruptor Pin & Shatter kill loop with events', () => {
    const carrierEncounter: EncounterProfile = {
      ...singleArmoredTestEncounter,
      waves: [
        {
          delaySec: 0,
          spawns: [{ crowId: 'carrier', count: 1, intervalSec: 0 }],
        },
      ],
    };
    const sim = createArenaSimulation({
      seed: 42,
      bowsConfig,
      crowsConfig,
      encounter: carrierEncounter,
      initialUnlockedBows: ['hunter', 'willow'],
      initiallyUnlockDisruptor: true,
      diveTelegraphSec: 20,
    });
    expect(sim.selectBow('willow')).toBe(true);

    const disruptorEvents: {
      triggeredPinShatter: boolean;
      primaryDamage: number;
    }[] = [];
    const deathEvents: { cause: string }[] = [];
    sim.events.on('disruptor:impact', (e) => {
      disruptorEvents.push({
        triggeredPinShatter: e.triggeredPinShatter,
        primaryDamage: e.primaryDamage,
      });
    });
    sim.events.on('crow:died', (e) => {
      deathEvents.push({ cause: e.cause });
    });

    // Spawn the high-HP carrier crow (85 HP, no front armor)
    sim.stepFixedTick();
    const crow = sim.getSnapshot().crows[0]!;
    expect(crow).toBeDefined();

    // Shoot 3 direct hits with willow bow (launchSpeed=18.5, fullDraw=0.32s)
    // aiming at the crow's live position with ballistic gravity compensation
    // so 3 arrows embed (85 - 33 = 52 HP) and Pin & Shatter (90 dmg) kills it.
    for (let s = 0; s < 3; s++) {
      expect(sim.beginDraw()).toBe(true);
      // 60 ticks (1.0s) puts willow bow past sweet_spot into full_hold (1.0x speed)
      for (let t = 0; t < 60; t++) sim.stepFixedTick();
      const liveCrow = sim.getSnapshot().crows[0]!;
      const dx = liveCrow.x - 0;
      const dy = liveCrow.y - 1.5;
      const flightSec = dx / 18.5;
      sim.setAimAngle(Math.atan2(dy + 0.5 * 16.5 * flightSec * flightSec, dx));
      expect(sim.releaseShot()).toBe(true);
      for (let t = 0; t < 60; t++) sim.stepFixedTick();
    }

    const beforeDisruptor = sim.getSnapshot();
    const target = beforeDisruptor.crows[0];
    expect(target).toBeDefined();
    expect(beforeDisruptor.embeddedCounts[target!.id]).toBeGreaterThanOrEqual(2);

    const dx = target!.x - 0;
    const dy = target!.y - 1.5;
    expect(sim.fireDisruptor(Math.atan2(dy, dx))).toBe(true);
    for (let t = 0; t < 60; t++) sim.stepFixedTick();

    expect(disruptorEvents.length).toBeGreaterThanOrEqual(1);
    expect(disruptorEvents[0]!.triggeredPinShatter).toBe(true);
    expect(disruptorEvents[0]!.primaryDamage).toBeGreaterThanOrEqual(60);
    expect(deathEvents.some((d) => d.cause === 'pin_shatter')).toBe(true);
  });

  it('triggers Point-Blank Parry inside 0.30s diving window and grants rewards', () => {
    const encounter: EncounterProfile = {
      ...singleArmoredTestEncounter,
      waves: [
        {
          delaySec: 0,
          spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }],
        },
      ],
    };
    const sim = createArenaSimulation({
      seed: 7,
      bowsConfig,
      crowsConfig,
      encounter,
      initiallyUnlockDisruptor: true,
      diveTelegraphSec: 0.05,
      diveDurationSec: 0.5,
    });

    const parryEvents: number[] = [];
    sim.events.on('parry:triggered', (e) => {
      parryEvents.push(e.arrowRefundCount);
    });

    // Put disruptor on cooldown first so we can verify -2.0s reduction
    expect(sim.fireDisruptor(0)).toBe(true);
    const cdBefore = sim.getSnapshot().disruptor.cooldownRemainingSec;

    // Pre-draw bow while waiting for the diving crow to enter <= 0.30s parry window
    expect(sim.beginDraw()).toBe(true);

    let parried = false;
    for (let i = 0; i < 60; i++) {
      sim.stepFixedTick();
      const snap = sim.getSnapshot();
      const diving = snap.crows.find(
        (c) =>
          c.aiState === 'diving' &&
          c.timeToImpactSec > 0 &&
          c.timeToImpactSec <= 0.28,
      );
      if (diving) {
        sim.setAimAngle(Math.atan2(diving.y - 1.5, diving.x - 0));
        expect(sim.releaseShot()).toBe(true);
        // Hit-validated Parry triggers when arrow physically strikes the diving crow
        for (let f = 0; f < 16 && parryEvents.length === 0; f++) {
          sim.stepFixedTick();
        }
        parried = true;
        break;
      }
    }

    expect(parried).toBe(true);
    expect(parryEvents).toEqual([2]);
    expect(sim.getSnapshot().focusAndParry.recommendedTimeScale).toBe(0);
    expect(sim.getSnapshot().disruptor.cooldownRemainingSec).toBeLessThan(
      cdBefore - 1.5,
    );
  });

  it('transitions to defeat, preserves consecutiveDefeats on retry, and triggers victory on wave clear', () => {
    const fastDive: EncounterProfile = {
      ...singleArmoredTestEncounter,
      waves: [
        {
          delaySec: 0,
          spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }],
        },
      ],
    };
    const sim = createArenaSimulation({
      seed: 13,
      bowsConfig,
      crowsConfig,
      encounter: fastDive,
      diveTelegraphSec: 0.01,
      diveDurationSec: 0.1,
    });

    const outcomes: string[] = [];
    sim.events.on('arena:outcome', (e) => outcomes.push(e.outcome));

    // Let crow dive repeatedly until hunter dies (3 HP)
    for (let i = 0; i < 600 && sim.getSnapshot().outcome === 'ongoing'; i++) {
      sim.stepFixedTick();
    }
    expect(sim.getSnapshot().outcome).toBe('defeat');
    expect(sim.getSnapshot().hunter.consecutiveDefeats).toBe(1);
    expect(outcomes).toContain('defeat');

    // Instant retry keeps consecutiveDefeats
    sim.resetForRetry();
    expect(sim.getSnapshot().outcome).toBe('ongoing');
    expect(sim.getSnapshot().hunter.hp).toBe(3);
    expect(sim.getSnapshot().hunter.consecutiveDefeats).toBe(1);
  });

  it('emits arena:outcome victory when all spawned crows are eliminated', () => {
    const oneShotEncounter: EncounterProfile = {
      ...singleArmoredTestEncounter,
      waves: [
        {
          delaySec: 0,
          spawns: [{ crowId: 'scout', count: 1, intervalSec: 0 }],
        },
      ],
    };
    const sim = createArenaSimulation({
      seed: 99,
      bowsConfig,
      crowsConfig,
      encounter: oneShotEncounter,
      initialUnlockedBows: ['hunter', 'bone'],
      initiallyUnlockDisruptor: true,
      diveTelegraphSec: 20,
    });
    expect(sim.selectBow('bone')).toBe(true);

    const outcomes: string[] = [];
    sim.events.on('arena:outcome', (e) => outcomes.push(e.outcome));

    sim.stepFixedTick();
    sim.beginDraw();
    // 132 ticks (2.2s) puts bone bow past sweet_spot into full_hold (1.0x speed, 46 dmg)
    for (let t = 0; t < 132; t++) sim.stepFixedTick();
    const crow = sim.getSnapshot().crows[0]!;
    const dx = crow.x - 0;
    const dy = crow.y - 1.5;
    // Exact ballistic gravity lead for bone bow (launchSpeed=28)
    const flightSec = dx / 28;
    sim.setAimAngle(Math.atan2(dy + 0.5 * 16.5 * flightSec * flightSec, dx));
    expect(sim.releaseShot()).toBe(true);

    for (let t = 0; t < 75 && sim.getSnapshot().outcome === 'ongoing'; t++) {
      sim.stepFixedTick();
    }

    expect(sim.getSnapshot().outcome).toBe('victory');
    expect(outcomes).toContain('victory');
    expect(sim.getSnapshot().flockAdaptation.sampleCount).toBeGreaterThanOrEqual(
      1,
    );
  });

  it('retreats diving crow back into sky orbit after dive contact instead of sticking to hunter', () => {
    const singleCarrion: EncounterProfile = {
      ...singleArmoredTestEncounter,
      waves: [
        {
          delaySec: 0,
          spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }],
        },
      ],
    };
    const sim = createArenaSimulation({
      seed: 21,
      bowsConfig,
      crowsConfig,
      encounter: singleCarrion,
      hunterOrigin: { x: -6.4, y: -0.55 },
      diveTelegraphSec: 0.05,
      diveDurationSec: 0.35,
    });

    let sawDamage = false;
    sim.events.on('hunter:damaged', () => {
      sawDamage = true;
    });

    // Advance until first dive hits hunter
    for (let t = 0; t < 120 && !sawDamage; t++) {
      sim.stepFixedTick();
    }
    expect(sawDamage).toBe(true);

    // Advance 60 ticks (1.0s, within post-dive lockout) so crow retreats cleanly to sky orbit
    for (let t = 0; t < 60; t++) {
      sim.stepFixedTick();
    }

    const crow = sim.getSnapshot().crows[0]!;
    expect(crow).toBeDefined();
    const distFromHunter = Math.hypot(crow.x - -6.4, crow.y - -0.55);
    expect(distFromHunter).toBeGreaterThan(4.0);
    expect(crow.y).toBeGreaterThan(1.5);
  });

  it('recovers cleanly from Parry hit-stop under advanceFrame() without deadlocking and stuns the threat', () => {
    const singleCarrion: EncounterProfile = {
      ...singleArmoredTestEncounter,
      waves: [
        {
          delaySec: 0,
          spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }],
        },
      ],
    };
    const sim = createArenaSimulation({
      seed: 31,
      bowsConfig,
      crowsConfig,
      encounter: singleCarrion,
      diveTelegraphSec: 0.05,
      diveDurationSec: 0.5,
    });

    expect(sim.beginDraw()).toBe(true);
    let parriedThreatId: number | null = null;
    for (let i = 0; i < 60; i++) {
      sim.advanceFrame(1 / 60);
      const diving = sim
        .getSnapshot()
        .crows.find(
          (c) =>
            c.aiState === 'diving' &&
            c.timeToImpactSec > 0 &&
            c.timeToImpactSec <= 0.28,
        );
      if (diving) {
        sim.setAimAngle(Math.atan2(diving.y - 1.5, diving.x - 0));
        expect(sim.releaseShot()).toBe(true);
        parriedThreatId = diving.id;
        // Advance frames until the arrow physically contacts the diving crow (hit-validated Parry)
        for (let f = 0; f < 16; f++) {
          if (sim.getSnapshot().focusAndParry.recommendedTimeScale === 0) break;
          sim.advanceFrame(1 / 60);
        }
        break;
      }
    }

    expect(parriedThreatId).not.toBeNull();
    // Immediately after Parry, hit-stop is active (recommendedTimeScale === 0)
    expect(sim.getSnapshot().focusAndParry.recommendedTimeScale).toBe(0);
    const tickAtParry = sim.getSnapshot().tick;

    // Advance 10 frames via real-time advanceFrame(1/60) -> 0.167s > 0.055s hit-stop
    for (let f = 0; f < 10; f++) {
      sim.advanceFrame(1 / 60);
    }

    const afterSnap = sim.getSnapshot();
    expect(afterSnap.focusAndParry.recommendedTimeScale).toBeGreaterThan(0);
    expect(afterSnap.tick).toBeGreaterThan(tickAtParry);
    // Threat crow was stunned by the Parry and could not damage the hunter
    expect(afterSnap.hunter.hp).toBe(3);
  });

  it('does not trigger Parry when aiming away from the diving crow', () => {
    const singleCarrion: EncounterProfile = {
      ...singleArmoredTestEncounter,
      waves: [
        {
          delaySec: 0,
          spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }],
        },
      ],
    };
    const sim = createArenaSimulation({
      seed: 33,
      bowsConfig,
      crowsConfig,
      encounter: singleCarrion,
      diveTelegraphSec: 0.05,
      diveDurationSec: 0.5,
    });

    const parryEvents: number[] = [];
    sim.events.on('parry:triggered', (e) => parryEvents.push(e.threatId));

    expect(sim.beginDraw()).toBe(true);
    let fired = false;
    for (let i = 0; i < 60; i++) {
      sim.stepFixedTick();
      const diving = sim
        .getSnapshot()
        .crows.find(
          (c) =>
            c.aiState === 'diving' &&
            c.timeToImpactSec > 0 &&
            c.timeToImpactSec <= 0.28,
        );
      if (diving) {
        // Aim completely opposite (180 degrees away from crow)
        const angleToCrow = Math.atan2(diving.y - 1.5, diving.x - 0);
        sim.setAimAngle(angleToCrow + Math.PI);
        expect(sim.releaseShot()).toBe(true);
        fired = true;
        break;
      }
    }

    expect(fired).toBe(true);
    expect(parryEvents).toEqual([]);
  });

  it('auto-spawns Node 2 lantern hazard, runs thief steal/recovery, and exposes real embeddedArrowsByCrow', () => {
    // 1. Node 2 automatically spawns its interactive lantern hazard
    const node2Sim = createArenaSimulation({
      seed: 202,
      bowsConfig,
      crowsConfig,
      encounter: encountersConfig.encounters[1]!,
    });
    expect(node2Sim.getSnapshot().hazards.some((h) => h.kind === 'lantern')).toBe(
      true,
    );

    // 2. Thief dive steals 1 steel arrow and killing thief refunds it
    const thiefEncounter: EncounterProfile = {
      ...singleArmoredTestEncounter,
      waves: [
        {
          delaySec: 0,
          spawns: [{ crowId: 'thief', count: 1, intervalSec: 0 }],
        },
      ],
    };
    const thiefSim = createArenaSimulation({
      seed: 404,
      bowsConfig,
      crowsConfig,
      encounter: thiefEncounter,
      initialUnlockedBows: ['hunter', 'bone'],
      diveTelegraphSec: 0.02,
      diveDurationSec: 0.2,
    });
    expect(thiefSim.getSnapshot().quiver.steelArrows).toBe(5);

    // Let thief complete dive and steal 1 steel arrow (note: disable feint via retry loop if needed)
    for (let t = 0; t < 240 && thiefSim.getSnapshot().quiver.steelArrows === 5; t++) {
      thiefSim.stepFixedTick();
    }
    expect(thiefSim.getSnapshot().quiver.steelArrows).toBe(4);

    // Pre-draw bone bow (46 dmg, 2 steel ammo), then aim at thief's live position right before release
    thiefSim.selectBow('bone');
    thiefSim.beginDraw();
    for (let t = 0; t < 96; t++) thiefSim.stepFixedTick();
    const thiefCrow = thiefSim.getSnapshot().crows[0]!;
    expect(thiefCrow).toBeDefined();
    const dx = thiefCrow.x - 0;
    const dy = thiefCrow.y - 1.5;
    const flightSec = dx / 28;
    thiefSim.setAimAngle(Math.atan2(dy + 0.5 * 16.5 * flightSec * flightSec, dx));
    let thiefDiedByArrow = false;
    let parryBonus = 0;
    thiefSim.events.on('crow:died', (e) => {
      if (e.archetypeId === 'thief' && (e.cause === 'normal' || e.cause === 'parry')) {
        thiefDiedByArrow = true;
      }
    });
    thiefSim.events.on('parry:triggered', (e) => {
      parryBonus += e.arrowRefundCount;
    });
    expect(thiefSim.releaseShot()).toBe(true);
    const steelAfterShot = thiefSim.getSnapshot().quiver.steelArrows;
    expect(steelAfterShot).toBe(2);
    for (let t = 0; t < 40; t++) thiefSim.stepFixedTick();

    // Disruptor 1-arrow Mini-Shatter now also refunds +1 steel arrow on kill,
    // so track both arrow-kill and pin-shatter-kill refunds.
    const killedByArrowShot = thiefDiedByArrow;
    let killedByMiniShatter = false;
    thiefSim.events.on('disruptor:impact', (ev) => {
      if (ev.triggeredPinShatter) killedByMiniShatter = true;
    });
    const survivor = thiefSim.getSnapshot().crows[0];
    if (survivor) {
      const sDx = survivor.x - 0;
      const sDy = survivor.y - 1.5;
      const sFlight = Math.hypot(sDx, sDy) / 32;
      thiefSim.fireDisruptor(Math.atan2(sDy + 0.5 * 16.5 * sFlight * sFlight, sDx));
      for (let t = 0; t < 45; t++) thiefSim.stepFixedTick();
    }

    expect(thiefSim.getSnapshot().crows.length).toBe(0);
    const expectedArrows = Math.min(
      5,
      steelAfterShot +
        1 +
        (killedByArrowShot || killedByMiniShatter ? 1 : 0) +
        parryBonus,
    );
    expect(thiefSim.getSnapshot().quiver.steelArrows).toBe(expectedArrows);
    expect(thiefSim.getSnapshot().quiver.steelArrows).toBeGreaterThanOrEqual(3);

    // 3. Real embeddedArrowsByCrow records exposed in snapshot
    const carrierEncounter: EncounterProfile = {
      ...singleArmoredTestEncounter,
      waves: [
        {
          delaySec: 0,
          spawns: [{ crowId: 'carrier', count: 1, intervalSec: 0 }],
        },
      ],
    };
    const embedSim = createArenaSimulation({
      seed: 505,
      bowsConfig,
      crowsConfig,
      encounter: carrierEncounter,
      initialUnlockedBows: ['hunter', 'willow'],
      diveTelegraphSec: 20,
    });
    embedSim.selectBow('willow');
    embedSim.stepFixedTick();
    const carrier = embedSim.getSnapshot().crows[0]!;
    const cdx = carrier.x - 0;
    const cdy = carrier.y - 1.5;
    const cFlight = cdx / 18.5;
    embedSim.setAimAngle(Math.atan2(cdy + 0.5 * 16.5 * cFlight * cFlight, cdx));
    embedSim.beginDraw();
    for (let t = 0; t < 60; t++) embedSim.stepFixedTick();
    embedSim.releaseShot();
    for (let t = 0; t < 60; t++) embedSim.stepFixedTick();

    const embedSnap = embedSim.getSnapshot();
    const embeddedList = embedSnap.embeddedArrowsByCrow[carrier.id] ?? [];
    expect(embeddedList.length).toBe(1);
    expect(Number.isFinite(embeddedList[0]!.localOffsetX)).toBe(true);
    expect(Number.isFinite(embeddedList[0]!.localOffsetY)).toBe(true);
    expect(Number.isFinite(embeddedList[0]!.visualAngleRad)).toBe(true);
    expect(embeddedList[0]!.material).toBe('steel');
  });

  it('enforces single-dive pacing (maxActiveTokens=1) on Node 1 and applies knockback on arrow hits', () => {
    const node1Sim = createArenaSimulation({
      seed: 707,
      bowsConfig,
      crowsConfig,
      encounter: encountersConfig.encounters[0]!,
    });

    let maxConcurrentDivers = 0;
    for (let t = 0; t < 480; t++) {
      node1Sim.stepFixedTick();
      const snap = node1Sim.getSnapshot();
      const divingOrTelegraph = snap.crows.filter(
        (c) => c.aiState === 'telegraph' || c.aiState === 'diving',
      ).length;
      if (divingOrTelegraph > maxConcurrentDivers) {
        maxConcurrentDivers = divingOrTelegraph;
      }
    }
    expect(maxConcurrentDivers).toBeLessThanOrEqual(1);

    // Verify knockback is reported and pushes surviving target
    const kbSim = createArenaSimulation({
      seed: 808,
      bowsConfig,
      crowsConfig,
      encounter: {
        ...singleArmoredTestEncounter,
        waves: [
          {
            delaySec: 0,
            spawns: [{ crowId: 'carrier', count: 1, intervalSec: 0 }],
          },
        ],
      },
      diveTelegraphSec: 20,
      initialOrbitGraceSec: 0,
    });

    let recordedKb = 0;
    kbSim.events.on('arrow:hit', (e) => {
      recordedKb = Math.max(recordedKb, e.knockbackApplied);
    });

    kbSim.stepFixedTick();
    const target = kbSim.getSnapshot().crows[0]!;
    const dx = target.x - 0;
    const dy = target.y - 1.5;
    const flightSec = dx / 21.5;
    kbSim.setAimAngle(Math.atan2(dy + 0.5 * 16.5 * flightSec * flightSec, dx));
    kbSim.beginDraw();
    for (let t = 0; t < 60; t++) kbSim.stepFixedTick();
    kbSim.releaseShot();
    for (let t = 0; t < 60; t++) kbSim.stepFixedTick();

    expect(recordedKb).toBeGreaterThan(0);
  });
});
