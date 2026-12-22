import { describe, expect, it } from 'vitest';
import { createArenaSimulation } from '../../src/core/ArenaSimulation';
import { createQuiverSystem } from '../../src/core/combat/QuiverSystem';
import {
  type EncounterProfile,
  parseBowsConfig,
  parseCrowsConfig,
  parseRelicsConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';
import relicsRaw from '../../src/data/relics.json';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);
const relicsConfig = parseRelicsConfig(relicsRaw);

function makeEncounter(
  spawns: EncounterProfile['waves'][number]['spawns'],
): EncounterProfile {
  return {
    nodeId: 3,
    act: 1,
    localeKey: 'node.3',
    mirrorHorizontal: false,
    maxActiveTokens: 1,
    windEnabled: false,
    fogVisibility: 1,
    interactiveHazards: [],
    waves: [{ delaySec: 0, spawns }],
    unlockBowId: 'bone',
    unlockDisruptor: true,
  };
}

function advanceSeconds(
  sim: ReturnType<typeof createArenaSimulation>,
  sec: number,
): void {
  const steps = Math.round(sec * 60);
  for (let i = 0; i < steps; i++) {
    sim.advanceFrame(1 / 60);
  }
}

function fireFullBoneShot(
  sim: ReturnType<typeof createArenaSimulation>,
  aimAngleRad: number,
): void {
  sim.setAimAngle(aimAngleRad);
  expect(sim.beginDraw()).toBe(true);
  advanceSeconds(sim, 1.42);
  expect(sim.releaseShot()).toBe(true);
}

/** Computes a slight upward pitch angle to hit target (tx, ty) from (ox, oy) at launch speed v=36, g=-18.5. */
function aimBoneAt(ox: number, oy: number, tx: number, ty: number): number {
  const dx = tx - ox;
  const dy = ty - oy;
  const g = 18.5;
  const v = 36;
  const flightT = Math.max(0.05, Math.abs(dx) / v);
  const compensatedDy = dy + 0.5 * g * flightT * flightT;
  return Math.atan2(compensatedDy, dx);
}

describe('Paket A-3: 2-Steel-Arrow Bone Bow Economy & Twig Limits', () => {
  it('spends 2 steel arrows on Bone Bow and refunds +1 on a single Carrion kill (5 -> 3 -> 4)', () => {
    const sim = createArenaSimulation({
      seed: 101,
      bowsConfig,
      crowsConfig,
      encounter: makeEncounter([{ crowId: 'carrion', count: 1, intervalSec: 0 }]),
      hunterOrigin: { x: 0, y: 3.0 },
      initialUnlockedBows: ['hunter', 'bone'],
      initialOrbitGraceSec: 10,
    });
    sim.selectBow('bone');
    expect(sim.getSnapshot().activeBowAmmoCost).toBe(2);
    expect(sim.getSnapshot().hasFullAmmoForActiveBow).toBe(true);
    expect(sim.getSnapshot().quiver.steelArrows).toBe(5);

    advanceSeconds(sim, 0.1);
    const crow = sim.getSnapshot().crows[0]!;
    fireFullBoneShot(sim, aimBoneAt(0, 3.0, crow.x, crow.y));
    expect(sim.getSnapshot().quiver.steelArrows).toBe(3);

    let died = false;
    sim.events.on('crow:died', () => {
      died = true;
    });
    for (let i = 0; i < 40 && !died; i++) {
      sim.advanceFrame(1 / 60);
    }
    expect(died).toBe(true);
    expect(sim.getSnapshot().quiver.steelArrows).toBe(4);
  });

  it('refunds +2 steel arrows on a double-pierce Bone Bow kill (5 -> 3 -> 5)', () => {
    const sim = createArenaSimulation({
      seed: 202,
      bowsConfig,
      crowsConfig,
      encounter: makeEncounter([{ crowId: 'carrion', count: 2, intervalSec: 0 }]),
      hunterOrigin: { x: 0, y: 3.0 },
      initialUnlockedBows: ['hunter', 'bone'],
      initialOrbitGraceSec: 10,
    });
    sim.selectBow('bone');

    // Line up both spawned carrion crows horizontally along the same shot vector by firing as soon as they sit aligned
    // Use Quiver + ArenaSimulation directly via placing shotOrigin level with the front crow & waiting up to a few frames
    // or verify exact alignment using two crows spawned at close y / aiming cleanly through both.
    let kills = 0;
    sim.events.on('crow:died', () => {
      kills += 1;
    });

    // Wait for both crows to spawn and draw to full charge, then align shotOrigin behind the front crow along the ray through both
    advanceSeconds(sim, 0.1);
    expect(sim.getSnapshot().crows.length).toBe(2);
    expect(sim.beginDraw()).toBe(true);
    advanceSeconds(sim, 1.42);
    const [c1, c2] = sim.getSnapshot().crows;
    expect(c1 && c2).toBeTruthy();
    const front = c1!.x < c2!.x ? c1! : c2!;
    const back = c1!.x < c2!.x ? c2! : c1!;
    const dx = back.x - front.x;
    const dy = back.y - front.y;
    const dist = Math.hypot(dx, dy);
    expect(dist).toBeGreaterThan(0.1);
    const ux = dx / dist;
    const uy = dy / dist;
    const ox2 = front.x - ux * 1.1;
    const oy2 = front.y - uy * 1.1;
    sim.setShotOrigin(ox2, oy2);
    sim.setAimAngle(Math.atan2(uy, ux));
    expect(sim.releaseShot()).toBe(true);
    expect(sim.getSnapshot().quiver.steelArrows).toBe(3);

    for (let i = 0; i < 30 && kills < 2; i++) {
      sim.advanceFrame(1 / 60);
    }
    expect(kills).toBe(2);
    expect(sim.getSnapshot().quiver.steelArrows).toBe(5);
  });

  it('last-1 steel arrow on Bone Bow breaks armor but limits pierceCount to 1 (does not hit 2nd crow)', () => {
    const quiver = createQuiverSystem({ maxSteelArrows: 5, initialSteelArrows: 1 });
    const partial = quiver.consumeArrowForShot(2);
    expect(partial).not.toBeNull();
    expect(partial!.material).toBe('steel');
    expect(partial!.steelSpent).toBe(1);
    expect(partial!.fullCostPaid).toBe(false);
    expect(partial!.canPierceArmor).toBe(true);
    expect(quiver.getState().steelArrows).toBe(0);
    expect(quiver.getState().isCraftingTwig).toBe(true);

    // Live ArenaSimulation: spend down to 1 steel arrow (5 -> 3 -> 1), then fire Bone Bow through armored + carrion line
    const sim = createArenaSimulation({
      seed: 303,
      bowsConfig,
      crowsConfig,
      encounter: makeEncounter([
        { crowId: 'armored', count: 1, intervalSec: 0 },
        { crowId: 'carrion', count: 1, intervalSec: 0 },
      ]),
      hunterOrigin: { x: 0, y: 3.0 },
      initialUnlockedBows: ['hunter', 'bone'],
      initialOrbitGraceSec: 10,
    });
    sim.selectBow('bone');
    // Waste 2 Bone shots into empty sky: 5 -> 3 -> 1
    fireFullBoneShot(sim, -Math.PI * 0.75);
    advanceSeconds(sim, 0.55);
    fireFullBoneShot(sim, -Math.PI * 0.75);
    advanceSeconds(sim, 0.55);

    expect(sim.getSnapshot().quiver.steelArrows).toBe(1);
    expect(sim.getSnapshot().hasFullAmmoForActiveBow).toBe(false);

    const hitTargets: { targetId: number; armorBroken: boolean }[] = [];
    sim.events.on('arrow:hit', (e) => {
      hitTargets.push({ targetId: e.targetId, armorBroken: e.armorBroken });
    });

    // Align armored in front of carrion and fire final 1 steel arrow
    expect(sim.beginDraw()).toBe(true);
    advanceSeconds(sim, 1.42);
    const armored = sim.getSnapshot().crows.find((c) => c.archetypeId === 'armored')!;
    const carrion = sim.getSnapshot().crows.find((c) => c.archetypeId === 'carrion')!;
    const dx = carrion.x - armored.x;
    const slope = (carrion.y - armored.y) / (Math.abs(dx) < 0.2 ? 0.2 : dx);
    const ox = armored.x - 1.1;
    const oy = armored.y - slope * 1.1;
    sim.setShotOrigin(ox, oy);
    sim.setAimAngle(Math.atan2(armored.y - oy, armored.x - ox));
    expect(sim.releaseShot()).toBe(true);
    expect(sim.getSnapshot().quiver.steelArrows).toBe(0);

    for (let i = 0; i < 30; i++) sim.advanceFrame(1 / 60);
    expect(hitTargets.length).toBe(1);
    expect(hitTargets[0]?.targetId).toBe(armored.id);
    expect(hitTargets[0]?.armorBroken).toBe(true);
    expect(
      sim.getSnapshot().crows.find((c) => c.id === armored.id)?.frontArmorIntact,
    ).toBe(false);
  });

  it('prevents Twig Arrow from breaking front armor even with Bone Bow selected, and refunds 1 steel arrow on normal kill', () => {
    const sim = createArenaSimulation({
      seed: 404,
      bowsConfig,
      crowsConfig,
      encounter: makeEncounter([
        { crowId: 'armored', count: 1, intervalSec: 0 },
        { crowId: 'carrion', count: 1, intervalSec: 0 },
      ]),
      hunterOrigin: { x: 0, y: 3.0 },
      initialUnlockedBows: ['hunter', 'bone'],
      initialOrbitGraceSec: 10,
    });
    sim.selectBow('bone');
    // Drain all 5 steel arrows (5 -> 3 -> 1 -> 0)
    for (let i = 0; i < 3; i++) {
      fireFullBoneShot(sim, -Math.PI * 0.75);
      advanceSeconds(sim, 0.55);
    }
    expect(sim.getSnapshot().quiver.steelArrows).toBe(0);
    expect(sim.getSnapshot().quiver.nextShotMaterial).toBe('twig');

    let armorBroken = false;
    let ricocheted = false;
    sim.events.on('arrow:hit', (e) => {
      if (e.armorBroken) armorBroken = true;
      if (e.ricocheted) ricocheted = true;
    });

    // Fire twig arrow straight into armored raven's front shield
    expect(sim.beginDraw()).toBe(true);
    advanceSeconds(sim, 1.42);
    const armored = sim.getSnapshot().crows.find((c) => c.archetypeId === 'armored')!;
    sim.setShotOrigin(armored.x - 1.1, armored.y);
    sim.setAimAngle(0);
    expect(sim.releaseShot()).toBe(true);
    for (let i = 0; i < 20; i++) sim.advanceFrame(1 / 60);

    expect(armorBroken).toBe(false);
    expect(ricocheted).toBe(true);
    expect(
      sim.getSnapshot().crows.find((c) => c.id === armored.id)?.frontArmorIntact,
    ).toBe(true);

    // Wait for twig craft + recovery lock, then kill carrion with twig -> refunds 1 steel arrow
    advanceSeconds(sim, 0.6);
    expect(sim.beginDraw()).toBe(true);
    advanceSeconds(sim, 1.42);
    const carrion = sim.getSnapshot().crows.find((c) => c.archetypeId === 'carrion')!;
    sim.setShotOrigin(carrion.x - 0.9, carrion.y);
    sim.setAimAngle(0);
    // Carrion has 40 HP; twig does 50% (23 dmg) -> 2 hits kill it
    expect(sim.releaseShot()).toBe(true);
    for (let i = 0; i < 20; i++) sim.advanceFrame(1 / 60);

    advanceSeconds(sim, 0.6);
    expect(sim.beginDraw()).toBe(true);
    advanceSeconds(sim, 1.42);
    const carrion2 = sim.getSnapshot().crows.find((c) => c.id === carrion.id)!;
    sim.setShotOrigin(carrion2.x - 0.9, carrion2.y);
    sim.setAimAngle(0);
    expect(sim.releaseShot()).toBe(true);
    for (let i = 0; i < 20; i++) sim.advanceFrame(1 / 60);

    expect(sim.getSnapshot().quiver.steelArrows).toBe(1);
  });

  it('preserves three_notched_quiver (7 arrows) and feather_cushion (Bone Bow pierce capped at 1 even on full 2-arrow shot)', () => {
    const sim = createArenaSimulation({
      seed: 505,
      bowsConfig,
      crowsConfig,
      encounter: makeEncounter([{ crowId: 'carrion', count: 2, intervalSec: 0 }]),
      hunterOrigin: { x: 0, y: 3.0 },
      initialUnlockedBows: ['hunter', 'bone'],
      equippedRelicIds: ['three_notched_quiver', 'feather_cushion'],
      relicsConfig,
      initialOrbitGraceSec: 10,
    });
    sim.selectBow('bone');
    expect(sim.getSnapshot().quiver.maxSteelArrows).toBe(7);
    expect(sim.getSnapshot().quiver.steelArrows).toBe(7);
    expect(sim.getSnapshot().activeRelicModifiers.disableBonePierce).toBe(true);

    let hits = 0;
    sim.events.on('arrow:hit', () => {
      hits += 1;
    });

    advanceSeconds(sim, 0.1);
    expect(sim.beginDraw()).toBe(true);
    advanceSeconds(sim, 1.42);
    const [c1, c2] = sim.getSnapshot().crows;
    const front = c1!.x < c2!.x ? c1! : c2!;
    const back = c1!.x < c2!.x ? c2! : c1!;
    const slope = (back.y - front.y) / Math.max(0.25, back.x - front.x);
    sim.setShotOrigin(front.x - 1.0, front.y - slope * 1.0);
    sim.setAimAngle(Math.atan2(slope, 1));
    expect(sim.releaseShot()).toBe(true);
    // Spent full 2 steel arrows (7 -> 5), yet feather_cushion caps pierce to 1
    for (let i = 0; i < 30; i++) sim.advanceFrame(1 / 60);

    expect(hits).toBe(1);
    expect(sim.getSnapshot().quiver.steelArrows).toBe(6); // 7 - 2 + 1 kill = 6
  });
});
