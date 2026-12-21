import { describe, expect, it } from 'vitest';
import {
  type CrowHitboxTarget,
  findSweptArrowHits,
  intersectSegmentCircle,
  testArrowAgainstTarget,
} from '../../src/core/ballistics/CollisionSystem';

describe('CollisionSystem', () => {
  it('prevents tunneling for a 36 m/s bone arrow (0.6m/tick) against a 0.25m hitbox', () => {
    const target: CrowHitboxTarget = {
      id: 1,
      active: true,
      x: 10.3,
      y: 0,
      facingX: -1,
      bodyRadius: 0.25,
      headHitboxRatio: 0.35,
      hasFrontArmor: false,
    };

    const hit = testArrowAgainstTarget(
      { x: 10.0, y: 0 },
      { x: 10.6, y: 0 },
      target,
    );
    expect(hit).not.toBeNull();
    expect(hit!.targetId).toBe(1);
    expect(hit!.zone).toBe('body');
    expect(hit!.t).toBeGreaterThan(0);
    expect(hit!.t).toBeLessThan(1);
  });

  it('distinguishes head, body, front_armor, back attack, broken armor, and mirrored facingX', () => {
    const unarmored: CrowHitboxTarget = {
      id: 1,
      active: true,
      x: 10,
      y: 0,
      facingX: -1,
      bodyRadius: 1,
      headHitboxRatio: 0.4,
      hasFrontArmor: false,
    };

    // Head offset is (-0.55, +0.25)
    const headHit = testArrowAgainstTarget(
      { x: 8, y: 0.25 },
      { x: 10, y: 0.25 },
      unarmored,
    );
    expect(headHit!.zone).toBe('head');

    const bodyHit = testArrowAgainstTarget(
      { x: 10, y: -2 },
      { x: 10, y: 0 },
      unarmored,
    );
    expect(bodyHit!.zone).toBe('body');

    const armored: CrowHitboxTarget = { ...unarmored, hasFrontArmor: true };

    // Front approach (arrow going +X toward facingX -1 crow)
    const frontHit = testArrowAgainstTarget(
      { x: 7, y: 0 },
      { x: 10, y: 0 },
      armored,
    );
    expect(frontHit!.zone).toBe('front_armor');

    // Rear approach (arrow going -X from behind crow)
    const rearHit = testArrowAgainstTarget(
      { x: 13, y: 0 },
      { x: 10, y: 0 },
      armored,
    );
    expect(rearHit!.zone).toBe('body');

    // Armor broken -> normal head/body hit
    const brokenArmor: CrowHitboxTarget = { ...armored, hasFrontArmor: false };
    expect(
      testArrowAgainstTarget({ x: 7, y: 0 }, { x: 10, y: 0 }, brokenArmor)!
        .zone,
    ).toBe('body');

    // Mirrored front (facingX: +1, arrow going -X from right side)
    const mirroredArmored: CrowHitboxTarget = {
      ...armored,
      facingX: 1,
    };
    const mirroredFront = testArrowAgainstTarget(
      { x: 13, y: 0 },
      { x: 10, y: 0 },
      mirroredArmored,
    );
    expect(mirroredFront!.zone).toBe('front_armor');
  });

  it('orders multi-target swept hits for pierce, filters alreadyHitIds, and validates inputs', () => {
    const targets: CrowHitboxTarget[] = [
      {
        id: 30,
        active: true,
        x: 15,
        y: 0,
        facingX: -1,
        bodyRadius: 0.5,
        headHitboxRatio: 0.35,
        hasFrontArmor: false,
      },
      {
        id: 10,
        active: true,
        x: 5,
        y: 0,
        facingX: -1,
        bodyRadius: 0.5,
        headHitboxRatio: 0.35,
        hasFrontArmor: false,
      },
      {
        id: 20,
        active: true,
        x: 10,
        y: 0,
        facingX: -1,
        bodyRadius: 0.5,
        headHitboxRatio: 0.35,
        hasFrontArmor: false,
      },
    ];

    const pierceTwo = findSweptArrowHits({ x: 0, y: 0 }, { x: 20, y: 0 }, targets, {
      maxHits: 2,
    });
    expect(pierceTwo.map((h) => h.targetId)).toEqual([10, 20]);

    const skipFirst = findSweptArrowHits({ x: 0, y: 0 }, { x: 20, y: 0 }, targets, {
      alreadyHitIds: new Set([10]),
      maxHits: 2,
    });
    expect(skipFirst.map((h) => h.targetId)).toEqual([20, 30]);

    expect(
      intersectSegmentCircle(
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 0, y: 0, radius: 1 },
      )!.startedInside,
    ).toBe(true);

    expect(() =>
      intersectSegmentCircle(
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 0, y: 0, radius: 0 },
      ),
    ).toThrow();
    expect(() =>
      findSweptArrowHits({ x: 0, y: 0 }, { x: 1, y: 0 }, targets, {
        maxHits: 0,
      }),
    ).toThrow();
  });
});
