import { describe, expect, it } from 'vitest';
import { createArenaSimulation } from '../../src/core/ArenaSimulation';
import {
  ALL_RELIC_IDS,
  computeRelicModifiers,
} from '../../src/core/campaign/RelicSystem';
import {
  type EncounterProfile,
  parseBowsConfig,
  parseCrowsConfig,
  parseRelicsConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';
import enLocale from '../../src/data/locales/en.json';
import trLocale from '../../src/data/locales/tr.json';
import relicsRaw from '../../src/data/relics.json';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);
const relicsConfig = parseRelicsConfig(relicsRaw);

function makeTestEncounter(
  overrides: Partial<EncounterProfile> = {},
): EncounterProfile {
  return {
    nodeId: 1,
    act: 1,
    localeKey: 'node.1',
    mirrorHorizontal: false,
    maxActiveTokens: 2,
    windEnabled: false,
    fogVisibility: 1,
    interactiveHazards: [],
    waves: [
      {
        delaySec: 0,
        spawns: [{ crowId: 'carrion', count: 1, intervalSec: 0 }],
      },
    ],
    unlockDisruptor: true,
    ...overrides,
  };
}

describe('F43 — 8 Tradeoff Relics Live Integration & Thief Recovery', () => {
  it('validates all 8 relics in relics.json with full TR/EN locale keys and Black Feather upgrades', () => {
    expect(relicsConfig.relics).toHaveLength(8);
    const trDict = trLocale as Record<string, string>;
    const enDict = enLocale as Record<string, string>;

    for (const id of ALL_RELIC_IDS) {
      const profile = relicsConfig.relics.find((r) => r.id === id);
      expect(profile).toBeDefined();
      expect(trDict[`relic.${id}.name`]).toBeTruthy();
      expect(trDict[`relic.${id}.bonus`]).toBeTruthy();
      expect(trDict[`relic.${id}.drawback`]).toBeTruthy();
      expect(enDict[`relic.${id}.name`]).toBeTruthy();
      expect(enDict[`relic.${id}.bonus`]).toBeTruthy();
      expect(enDict[`relic.${id}.drawback`]).toBeTruthy();
    }

    // Black Feather +1 upgrade improves bonus / softens tradeoff
    const baseTarred = computeRelicModifiers(['tarred_arrowhead'], [], relicsConfig);
    const upTarred = computeRelicModifiers(
      ['tarred_arrowhead'],
      ['tarred_arrowhead'],
      relicsConfig,
    );
    expect(baseTarred.embeddedSlowPerArrow).toBeCloseTo(0.16, 4);
    expect(baseTarred.arrowSpeedMultiplier).toBeCloseTo(0.9, 4);
    expect(upTarred.embeddedSlowPerArrow).toBeCloseTo(0.2, 4);
    expect(upTarred.arrowSpeedMultiplier).toBeCloseTo(0.95, 4);
  });

  it('wires all 8 relics (both advantages & tradeoffs) into live ArenaSimulation state & physics', () => {
    // 1. tarred_arrowhead: slower launch (-10%) + stronger embedded slow (0.16)
    const baseSim = createArenaSimulation({
      seed: 101,
      bowsConfig,
      crowsConfig,
      encounter: makeTestEncounter(),
    });
    const tarredSim = createArenaSimulation({
      seed: 101,
      bowsConfig,
      crowsConfig,
      encounter: makeTestEncounter(),
      equippedRelicIds: ['tarred_arrowhead'],
      relicsConfig,
    });
    for (const sim of [baseSim, tarredSim]) {
      sim.setAimAngle(0);
      sim.beginDraw();
      for (let i = 0; i < 36; i++) sim.stepFixedTick();
      sim.releaseShot();
    }
    const baseSpeed = Math.hypot(
      baseSim.getSnapshot().arrows[0]!.vx,
      baseSim.getSnapshot().arrows[0]!.vy,
    );
    const tarredSpeed = Math.hypot(
      tarredSim.getSnapshot().arrows[0]!.vx,
      tarredSim.getSnapshot().arrows[0]!.vy,
    );
    expect(tarredSpeed).toBeCloseTo(baseSpeed * 0.9, 1);
    expect(tarredSim.getSnapshot().activeRelicModifiers.embeddedSlowPerArrow).toBeCloseTo(0.16, 4);

    // 2. blind_aim_charm: 2.8x parry damage + close-threat miss cracks 1 armor
    const blindSim = createArenaSimulation({
      seed: 102,
      bowsConfig,
      crowsConfig,
      encounter: makeTestEncounter(),
      equippedRelicIds: ['blind_aim_charm'],
      relicsConfig,
      hunterOrigin: { x: 0, y: -12 },
      initialArmorCharges: 2,
      diveTelegraphSec: 0.45,
      diveDurationSec: 0.6,
      initialOrbitGraceSec: 0,
    });
    let hunterDamagedEvents = 0;
    blindSim.events.on('hunter:damaged', () => {
      hunterDamagedEvents += 1;
    });
    expect(blindSim.getSnapshot().activeRelicModifiers.parryDamageMultiplier).toBe(2.8);
    // Pre-draw bow while crow telegraphs (0.45s = 27 ticks -> high-speed release), then shoot down
    blindSim.setAimAngle(-Math.PI / 2);
    blindSim.beginDraw();
    for (let i = 0; i < 30; i++) blindSim.stepFixedTick();
    expect(blindSim.getSnapshot().crows[0]?.aiState).toBe('diving');
    blindSim.releaseShot();
    // Advance until arrow leaves arena bounds (well before 0.6s crow impact)
    for (let i = 0; i < 30; i++) {
      if (blindSim.getSnapshot().arrows.length === 0) break;
      blindSim.stepFixedTick();
    }
    expect(blindSim.getSnapshot().arrows.length).toBe(0);
    expect(hunterDamagedEvents).toBe(0);
    expect(blindSim.getSnapshot().hunter.armorCharges).toBe(1);

    // 3. cracked_bell_shard: silenceShriekersSec = 5.0 + cooldown +1.0s (6.5s)
    const bellSim = createArenaSimulation({
      seed: 103,
      bowsConfig,
      crowsConfig,
      encounter: makeTestEncounter(),
      equippedRelicIds: ['cracked_bell_shard'],
      relicsConfig,
    });
    expect(bellSim.getSnapshot().disruptor.silenceShriekersSec).toBe(5.0);
    expect(bellSim.getSnapshot().disruptor.cooldownSec).toBeCloseTo(6.5, 4);

    // 4. feather_cushion: windSensitivity -50% + Bone Bow pierce disabled
    const cushionSim = createArenaSimulation({
      seed: 104,
      bowsConfig,
      crowsConfig,
      encounter: makeTestEncounter({ windEnabled: true }),
      initialUnlockedBows: ['hunter', 'bone'],
      equippedRelicIds: ['feather_cushion'],
      relicsConfig,
    });
    cushionSim.selectBow('bone');
    cushionSim.setAimAngle(0.1);
    cushionSim.beginDraw();
    for (let i = 0; i < 65; i++) cushionSim.stepFixedTick();
    cushionSim.releaseShot();
    const boneProfile = bowsConfig.bows.find((b) => b.id === 'bone')!;
    expect(cushionSim.getSnapshot().arrows[0]!.windSensitivity).toBeCloseTo(
      boneProfile.windSensitivity * 0.5,
      4,
    );
    expect(cushionSim.getSnapshot().activeRelicModifiers.disableBonePierce).toBe(true);

    // 5. three_notched_quiver: maxSteelArrows 5 -> 7 + twigCraftDurationSec +0.25s (0.65s)
    const quiverSim = createArenaSimulation({
      seed: 105,
      bowsConfig,
      crowsConfig,
      encounter: makeTestEncounter(),
      equippedRelicIds: ['three_notched_quiver'],
      relicsConfig,
    });
    expect(quiverSim.getSnapshot().quiver.maxSteelArrows).toBe(7);
    expect(quiverSim.getSnapshot().quiver.steelArrows).toBe(7);
    expect(quiverSim.getSnapshot().quiver.twigCraftDurationSec).toBeCloseTo(0.65, 4);

    // 6. scorched_cloak_cord: lantern smoke-clear 4s -> 7s
    let triggeredFogClear = 0;
    const cloakSim = createArenaSimulation({
      seed: 106,
      bowsConfig,
      crowsConfig,
      encounter: makeTestEncounter(),
      hazards: [{ id: 1, kind: 'lantern', x: 3.0, y: 1.5, hitRadius: 0.9 }],
      equippedRelicIds: ['scorched_cloak_cord'],
      relicsConfig,
    });
    cloakSim.events.on('hazard:triggered', (e) => {
      triggeredFogClear = e.fogClearDurationSec;
    });
    cloakSim.setAimAngle(0);
    cloakSim.beginDraw();
    for (let i = 0; i < 36; i++) cloakSim.stepFixedTick();
    cloakSim.releaseShot();
    for (let i = 0; i < 30; i++) cloakSim.stepFixedTick();
    expect(triggeredFogClear).toBeCloseTo(7.0, 4);

    // 7. silver_seal_ring: Pin & Shatter radius +40% (4.9m) + minArrowsForShatter = 3
    const ringSim = createArenaSimulation({
      seed: 107,
      bowsConfig,
      crowsConfig,
      encounter: makeTestEncounter(),
      equippedRelicIds: ['silver_seal_ring'],
      relicsConfig,
    });
    expect(ringSim.getSnapshot().disruptor.shatterRadiusM).toBeCloseTo(3.5 * 1.4, 4);
    expect(ringSim.getSnapshot().disruptor.minArrowsForShatter).toBe(3);

    // 8. yarim_ses_feather: funeral duration +1.0s (4.2s) + swarm speed +8% (1.08x)
    const yarimSim = createArenaSimulation({
      seed: 108,
      bowsConfig,
      crowsConfig,
      encounter: makeTestEncounter({
        waves: [
          {
            delaySec: 0,
            spawns: [{ crowId: 'carrion', count: 2, intervalSec: 0 }],
          },
        ],
      }),
      equippedRelicIds: ['yarim_ses_feather'],
      relicsConfig,
    });
    expect(yarimSim.getSnapshot().activeRelicModifiers.funeralDurationBonusSec).toBe(1.0);
    expect(yarimSim.getSnapshot().activeRelicModifiers.swarmSpeedMultiplier).toBeCloseTo(1.08, 4);
  });

  it('spawns Thief carrier for stolenRelicId and restores relic modifiers live mid-combat when Thief is hit', () => {
    const sim = createArenaSimulation({
      seed: 202,
      bowsConfig,
      crowsConfig,
      encounter: makeTestEncounter(),
      stolenRelicId: 'three_notched_quiver',
      relicsConfig,
      hunterOrigin: { x: 0, y: 4.0 },
    });

    const recoveredEvents: { relicId: string; crowId: number }[] = [];
    sim.events.on('relic:recovered', (e) => {
      recoveredEvents.push(e);
    });

    // Step 1 tick -> wave spawns carrion + dedicated Thief relic carrier at (6.5, 4.0)
    sim.stepFixedTick();
    const before = sim.getSnapshot();
    expect(before.stolenRelicId).toBe('three_notched_quiver');
    expect(before.relicCarrierCrowId).not.toBeNull();
    expect(before.quiver.maxSteelArrows).toBe(5);

    // Aim directly at the Thief carrier with gravity lead and shoot it!
    const carrier = before.crows.find((c) => c.id === before.relicCarrierCrowId)!;
    sim.beginDraw();
    for (let i = 0; i < 52; i++) sim.stepFixedTick();
    const liveCarrier = sim.getSnapshot().crows.find((c) => c.id === carrier.id)!;
    const dx = liveCarrier.x - 0;
    const dy = liveCarrier.y - 4.0;
    const flightSec = Math.hypot(dx, dy) / 21.5;
    sim.setAimAngle(Math.atan2(dy + 0.5 * 16.5 * flightSec * flightSec, dx));
    sim.releaseShot();

    for (let i = 0; i < 55; i++) {
      sim.stepFixedTick();
      if (recoveredEvents.length > 0) break;
    }

    expect(recoveredEvents).toHaveLength(1);
    expect(recoveredEvents[0]?.relicId).toBe('three_notched_quiver');
    expect(sim.getSnapshot().stolenRelicId).toBeNull();
    expect(sim.getSnapshot().quiver.maxSteelArrows).toBe(7);
  });
});
