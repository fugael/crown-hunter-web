import { describe, expect, it } from 'vitest';
import { createArenaSimulation } from '../../src/core/ArenaSimulation';
import {
  parseBowsConfig,
  parseCrowsConfig,
  parseEncountersConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';
import encountersRaw from '../../src/data/encounters.json';
import { computeAimAngleFromPoints } from '../../src/render/ArenaInputController';

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);
const encountersConfig = parseEncountersConfig(encountersRaw);

describe('ArenaInputController & M-GATE 1 smoke', () => {
  it('computes normal and horizontally mirrored aim angles symmetrically', () => {
    const rightFacingAngle = computeAimAngleFromPoints(0, 0, 5, 5, 1);
    const leftFacingAngle = computeAimAngleFromPoints(0, 0, -5, 5, -1);

    expect(rightFacingAngle).toBeCloseTo(Math.PI / 4, 6);
    expect(leftFacingAngle).toBeCloseTo(Math.PI / 4, 6);

    const downwardRight = computeAimAngleFromPoints(0, 2, 4, -2, 1);
    const downwardLeft = computeAimAngleFromPoints(0, 2, -4, -2, -1);
    expect(downwardRight).toBeCloseTo(-Math.PI / 4, 6);
    expect(downwardLeft).toBeCloseTo(-Math.PI / 4, 6);
  });

  it('initializes and advances all 4 Act I encounters cleanly for 60 ticks', () => {
    expect(encountersConfig.encounters.length).toBe(4);

    for (const encounter of encountersConfig.encounters) {
      const sim = createArenaSimulation({
        seed: 1000 + encounter.nodeId * 137,
        bowsConfig,
        crowsConfig,
        encounter,
        hunterOrigin: {
          x: encounter.mirrorHorizontal ? 5.2 : -5.2,
          y: 1.15,
        },
        initialUnlockedBows: ['hunter', 'willow', 'bone'],
        initiallyUnlockDisruptor: true,
      });

      for (let tick = 0; tick < 60; tick++) {
        sim.stepFixedTick();
      }

      const snap = sim.getSnapshot();
      expect(snap.wave.nodeId).toBe(encounter.nodeId);
      expect(snap.tick).toBe(60);
      expect(snap.hunter.hp).toBeGreaterThanOrEqual(0);
    }
  });
});
