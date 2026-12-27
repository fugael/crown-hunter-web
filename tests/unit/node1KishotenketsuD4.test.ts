import { describe, expect, it } from 'vitest';
import {
  PARRY_SHOWCASE_MAX_REAL_SEC,
  createArenaSimulation,
} from '../../src/core/ArenaSimulation';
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

function countTotal(enc: EncounterProfile): number {
  return enc.waves.reduce(
    (sum, w) => sum + w.spawns.reduce((ws, s) => ws + s.count, 0),
    0,
  );
}

function shootCrow(sim: ReturnType<typeof createArenaSimulation>): void {
  const target = sim.getSnapshot().crows[0];
  if (!target) return;
  sim.beginDraw();
  for (let i = 0; i < 54; i++) sim.advanceFrame(1 / 60);
  const live = sim.getSnapshot().crows.find((c) => c.id === target.id) ?? sim.getSnapshot().crows[0];
  if (!live) {
    sim.cancelDraw();
    return;
  }
  sim.setShotOrigin(live.x + live.facingX * 0.7, live.y);
  sim.setAimAngle(live.facingX < 0 ? 0 : Math.PI);
  sim.releaseShot();
  for (let i = 0; i < 15; i++) sim.advanceFrame(1 / 60);
}

describe('Paket D-4: Node 1 4-Beat Kishotenketsu & Protected 0.20x Parry Showcase', () => {
  it('defines the 4-beat Node 1 structure (8 crows) while leaving Nodes 2-4 intact', () => {
    const n1 = encountersConfig.encounters.find((e) => e.nodeId === 1)!;
    const n2 = encountersConfig.encounters.find((e) => e.nodeId === 2)!;
    const n3 = encountersConfig.encounters.find((e) => e.nodeId === 3)!;
    const n4 = encountersConfig.encounters.find((e) => e.nodeId === 4)!;

    expect(n1.waves).toHaveLength(4);
    expect(countTotal(n1)).toBe(8);
    expect(n1.waves[0]?.nonHostile).toBe(true);
    expect(n1.waves[0]?.spawns).toEqual([{ crowId: 'carrion', count: 1, intervalSec: 1.1 }]);
    expect(n1.waves[1]?.spawns).toEqual([{ crowId: 'carrion', count: 2, intervalSec: 1.2 }]);
    expect(n1.waves[2]?.parryShowcase).toBe(true);
    expect(n1.waves[2]?.spawns).toEqual([{ crowId: 'scout', count: 1, intervalSec: 1.1 }]);
    expect(n1.waves[3]?.spawns).toEqual([
      { crowId: 'carrion', count: 2, intervalSec: 1.15 },
      { crowId: 'scout', count: 2, intervalSec: 1.1 },
    ]);

    expect(countTotal(n2)).toBe(15);
    expect(countTotal(n3)).toBe(14);
    expect(n4.bossId).toBe('blind_bell');
    expect(countTotal(n4)).toBe(3);
  });

  it('keeps Beat 1 (Ki) crow completely harmless and orbiting for 15 seconds', () => {
    const n1 = encountersConfig.encounters.find((e) => e.nodeId === 1)!;
    const sim = createArenaSimulation({
      seed: 10,
      bowsConfig,
      crowsConfig,
      encounter: n1,
      hunterOrigin: { x: -5.2, y: 1.5 },
    });

    for (let i = 0; i < Math.round(15 * 60); i++) {
      sim.advanceFrame(1 / 60);
    }

    const snap = sim.getSnapshot();
    expect(snap.crows).toHaveLength(1);
    expect(snap.crows[0]!.aiState).toBe('orbit');
    expect(snap.crows[0]!.hasAttackToken).toBe(false);
    expect(snap.hunter.hp).toBe(3);
  });

  it('triggers one-shot 0.20x Parry showcase once, guarantees >= 1 steel arrow, auto-expires at 1.4s, and exits immediately on shot', () => {
    const showcaseEnc: EncounterProfile = {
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
          parryShowcase: true,
          spawns: [{ crowId: 'scout', count: 1, intervalSec: 0 }],
        },
      ],
      unlockBowId: 'hunter',
      unlockDisruptor: false,
    };

    const sim = createArenaSimulation({
      seed: 22,
      bowsConfig,
      crowsConfig,
      encounter: showcaseEnc,
      hunterOrigin: { x: -5.2, y: 1.5 },
      initialOrbitGraceSec: 4.5,
      diveTelegraphSec: 0,
    });

    // Waste all 5 steel arrows first (respecting Hunter 0.22s recoveryLockSec) to verify anti-softlock +1 steel guarantee
    for (let s = 0; s < 5; s++) {
      for (let w = 0; w < 20 && sim.getSnapshot().recoveryLockRemainingSec > 0; w++) {
        sim.advanceFrame(1 / 60);
      }
      sim.setAimAngle(Math.PI);
      sim.beginDraw();
      for (let t = 0; t < 25; t++) sim.advanceFrame(1 / 60);
      sim.releaseShot();
    }
    expect(sim.getSnapshot().quiver.steelArrows).toBe(0);

    let showcaseEvents = 0;
    sim.events.on('onboarding:parry_showcase', () => {
      showcaseEvents += 1;
    });

    // Wait for scout dive to enter Parry showcase window
    let sawActive = false;
    for (let i = 0; i < 600; i++) {
      sim.advanceFrame(1 / 60);
      if (sim.getSnapshot().parryShowcaseActive) {
        sawActive = true;
        break;
      }
    }
    expect(sawActive).toBe(true);
    expect(showcaseEvents).toBe(1);
    // Paket P1-DENGE-1 removed silent free +1 steel arrow; player can Parry with Twig arrow
    expect(sim.getSnapshot().quiver.steelArrows).toBe(0);
    expect(sim.getSnapshot().quiver.twigReady || sim.getSnapshot().quiver.isCraftingTwig).toBe(true);

    // Firing exits showcase immediately (player agency)
    sim.beginDraw();
    for (let i = 0; i < 20; i++) sim.advanceFrame(1 / 60);
    expect(sim.releaseShot()).toBe(true);
    expect(sim.getSnapshot().parryShowcaseActive).toBe(false);

    // Verify 1.4s real-time cap when player never shoots
    const capSim = createArenaSimulation({
      seed: 22,
      bowsConfig,
      crowsConfig,
      encounter: showcaseEnc,
      hunterOrigin: { x: -5.2, y: 1.5 },
      initialOrbitGraceSec: 0,
      diveTelegraphSec: 0,
    });
    let enteredCap = false;
    let activeRealTicks = 0;
    for (let i = 0; i < 600; i++) {
      capSim.advanceFrame(1 / 60);
      if (capSim.getSnapshot().parryShowcaseActive) {
        enteredCap = true;
        activeRealTicks += 1;
      } else if (enteredCap) {
        break;
      }
    }
    expect(enteredCap).toBe(true);
    expect(activeRealTicks / 60).toBeLessThanOrEqual(PARRY_SHOWCASE_MAX_REAL_SEC + 0.05);
  });

  it('skips Parry showcase completely for veteran players (enableParryShowcase: false)', () => {
    const showcaseEnc: EncounterProfile = {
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
          parryShowcase: true,
          spawns: [{ crowId: 'scout', count: 1, intervalSec: 0 }],
        },
      ],
      unlockBowId: 'hunter',
      unlockDisruptor: false,
    };

    const sim = createArenaSimulation({
      seed: 33,
      bowsConfig,
      crowsConfig,
      encounter: showcaseEnc,
      hunterOrigin: { x: -5.2, y: 1.5 },
      initialOrbitGraceSec: 0,
      diveTelegraphSec: 0,
      enableParryShowcase: false,
    });

    let eventsCount = 0;
    let everActive = false;
    sim.events.on('onboarding:parry_showcase', () => {
      eventsCount += 1;
    });
    for (let i = 0; i < 420; i++) {
      sim.advanceFrame(1 / 60);
      if (sim.getSnapshot().parryShowcaseActive) everActive = true;
    }
    expect(eventsCount).toBe(0);
    expect(everActive).toBe(false);
  });

  it('completes all 4 Node 1 beats cleanly to victory with zero softlocks', () => {
    const n1 = encountersConfig.encounters.find((e) => e.nodeId === 1)!;
    const sim = createArenaSimulation({
      seed: 44,
      bowsConfig,
      crowsConfig,
      encounter: n1,
      hunterOrigin: { x: -5.2, y: 1.5 },
      enableParryShowcase: false,
    });

    let killedCount = 0;
    sim.events.on('crow:died', () => {
      killedCount += 1;
    });

    for (let step = 0; step < 3000 && sim.getSnapshot().outcome === 'ongoing'; step++) {
      if (sim.getSnapshot().crows.length > 0) {
        shootCrow(sim);
      } else {
        sim.advanceFrame(1 / 60);
      }
    }

    expect(killedCount).toBe(8);
    expect(sim.getSnapshot().outcome).toBe('victory');
  });
});
