import { describe, expect, it } from 'vitest';
import {
  EMBEDDED_ANGLE_SEPARATION_RAD,
  MAX_ALTITUDE_SAG_M,
  createEmbeddedArrowSystem,
} from '../../src/core/combat/EmbeddedArrowSystem';

function shortestAngleDiff(a: number, b: number): number {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
}

describe('EmbeddedArrowSystem', () => {
  it('caps slow ratio at 40% and dive altitude sag at 0.88m', () => {
    const sys = createEmbeddedArrowSystem();

    expect(sys.getWeightModifiers(1)).toEqual({
      arrowCount: 0,
      slowRatio: 0,
      speedMultiplier: 1,
      diveAltitudeSagM: 0,
    });

    for (let i = 1; i <= 6; i++) {
      sys.embedArrow({
        targetId: 1,
        arrowId: i,
        material: 'steel',
        localOffsetX: 0,
        localOffsetY: 0,
        impactAngleRad: 0.2,
        embeddedAtSec: i * 0.5,
      });

      const mods = sys.getWeightModifiers(1);
      if (i === 1) {
        expect(mods.slowRatio).toBeCloseTo(0.1, 9);
        expect(mods.speedMultiplier).toBeCloseTo(0.9, 9);
      } else if (i === 2) {
        expect(mods.slowRatio).toBeCloseTo(0.2, 9);
        expect(mods.speedMultiplier).toBeCloseTo(0.8, 9);
      } else if (i >= 4) {
        expect(mods.slowRatio).toBeCloseTo(0.4, 9);
        expect(mods.speedMultiplier).toBeCloseTo(0.6, 9);
        expect(mods.diveAltitudeSagM).toBeCloseTo(MAX_ALTITUDE_SAG_M, 9);
      }
    }
  });

  it('separates visual angles of arrows embedded at identical impact angles', () => {
    const sys = createEmbeddedArrowSystem();
    for (let i = 1; i <= 4; i++) {
      sys.embedArrow({
        targetId: 7,
        arrowId: i,
        material: 'steel',
        localOffsetX: 0,
        localOffsetY: 0,
        impactAngleRad: 0.35,
        embeddedAtSec: i,
      });
    }

    const arrows = sys.getArrows(7);
    expect(arrows).toHaveLength(4);
    for (let i = 0; i < arrows.length; i++) {
      for (let j = i + 1; j < arrows.length; j++) {
        expect(
          shortestAngleDiff(
            arrows[i]!.visualAngleRad,
            arrows[j]!.visualAngleRad,
          ),
        ).toBeGreaterThanOrEqual(EMBEDDED_ANGLE_SEPARATION_RAD - 1e-6);
      }
    }
  });

  it('supports Tarred Arrowhead relic slow override, extraction timing, and full consume', () => {
    const sys = createEmbeddedArrowSystem();
    sys.setSlowPerArrow(0.16);

    sys.embedArrow({
      targetId: 5,
      arrowId: 100,
      material: 'steel',
      localOffsetX: 0.1,
      localOffsetY: 0,
      impactAngleRad: 0,
      embeddedAtSec: 1.0,
    });
    sys.embedArrow({
      targetId: 5,
      arrowId: 101,
      material: 'steel',
      localOffsetX: -0.1,
      localOffsetY: 0,
      impactAngleRad: 0.5,
      embeddedAtSec: 2.0,
    });
    expect(sys.getWeightModifiers(5).slowRatio).toBeCloseTo(0.32, 9);

    sys.embedArrow({
      targetId: 5,
      arrowId: 102,
      material: 'twig',
      localOffsetX: 0,
      localOffsetY: 0.1,
      impactAngleRad: 1.0,
      embeddedAtSec: 3.0,
    });
    expect(sys.getWeightModifiers(5).slowRatio).toBeCloseTo(0.4, 9);

    // Silver Beak extraction rule (4.0s age)
    expect(sys.extractOldestArrow(5, 4.9, 4.0)).toBeNull();
    const extracted = sys.extractOldestArrow(5, 5.0, 4.0);
    expect(extracted).not.toBeNull();
    expect(extracted!.arrowId).toBe(100);
    expect(sys.getCount(5)).toBe(2);

    const consumed = sys.consumeAllArrows(5);
    expect(consumed.map((a) => a.arrowId)).toEqual([101, 102]);
    expect(sys.getCount(5)).toBe(0);
  });
});
