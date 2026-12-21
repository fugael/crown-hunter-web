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

    // Shoot 3 direct hits with willow bow (launchSpeed=22, fullDraw=0.24s)
    // using ballistic gravity compensation so 3 arrows embed (85 - 36 = 49 HP)
    // and Pin & Shatter (>= 60 dmg) guarantees a lethal 'pin_shatter' kill.
    for (let s = 0; s < 3; s++) {
      const dx = crow.x - 0;
      const dy = crow.y - 1.5;
      const flightSec = dx / 22;
      sim.setAimAngle(Math.atan2(dy + 0.5 * 18.5 * flightSec * flightSec, dx));
      expect(sim.beginDraw()).toBe(true);
      // 40 ticks (0.67s) puts willow bow past sweet_spot into full_hold (1.0x speed)
      for (let t = 0; t < 40; t++) sim.stepFixedTick();
      expect(sim.releaseShot()).toBe(true);
      for (let t = 0; t < 45; t++) sim.stepFixedTick();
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
        expect(sim.releaseShot()).toBe(true);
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
    const crow = sim.getSnapshot().crows[0]!;
    const dx = crow.x - 0;
    const dy = crow.y - 1.5;
    // Exact ballistic gravity lead for bone bow (launchSpeed=36, fullDraw=1.05s)
    const flightSec = dx / 36;
    sim.setAimAngle(Math.atan2(dy + 0.5 * 18.5 * flightSec * flightSec, dx));
    sim.beginDraw();
    // 90 ticks (1.5s) puts bone bow past sweet_spot into full_hold (1.0x speed, 48 dmg)
    for (let t = 0; t < 90; t++) sim.stepFixedTick();
    expect(sim.releaseShot()).toBe(true);

    for (let t = 0; t < 60 && sim.getSnapshot().outcome === 'ongoing'; t++) {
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
});
