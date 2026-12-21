import { describe, expect, it } from 'vitest';
import {
  AIM_HINT_MAX_LENGTH,
  DEFAULT_GRAVITY,
  computeAimHintSegment,
  createBallisticBody,
  resetBallisticBodyInPlace,
  stepBallisticBody,
  stepBallisticBodyInPlace,
} from '../../src/core/ballistics/BallisticsEngine';

const DT = 1 / 60;

describe('BallisticsEngine', () => {
  it('matches analytic kinematics for vertical and 45-degree frictionless launches', () => {
    const vertical = createBallisticBody({
      id: 1,
      originX: 0,
      originY: 2,
      angleRad: Math.PI / 2,
      launchSpeed: 18.5,
      windSensitivity: 1,
      drag: 0,
    });
    const noWind = { windForce: 0 };

    let sawApexCross = false;
    let prevVy = vertical.vy;
    for (let i = 0; i < 90; i++) {
      stepBallisticBodyInPlace(vertical, noWind, DT);
      if (prevVy > 0 && vertical.vy <= 0) {
        sawApexCross = true;
      }
      prevVy = vertical.vy;
    }
    expect(sawApexCross).toBe(true);

    const t = 90 * DT;
    const expectedY = 2 + 18.5 * t + 0.5 * DEFAULT_GRAVITY * t * t;
    // Semi-implicit Euler has O(dt) phase error (~0.15m over 1.5s at 60Hz)
    expect(Math.abs(vertical.y - expectedY)).toBeLessThan(0.25);

    const angled = createBallisticBody({
      id: 2,
      originX: 0,
      originY: 0,
      angleRad: Math.PI / 4,
      launchSpeed: 24,
      windSensitivity: 1,
      drag: 0,
    });
    const vx0 = angled.vx;
    const vy0 = angled.vy;
    for (let i = 0; i < 60; i++) {
      stepBallisticBodyInPlace(angled, noWind, DT);
    }
    expect(angled.x).toBeCloseTo(vx0 * 1, 6);
    expect(
      Math.abs(angled.y - (vy0 * 1 + 0.5 * DEFAULT_GRAVITY * 1 * 1)),
    ).toBeLessThan(0.2);
  });

  it('applies tailwind/headwind correctly and orders drift by bow windSensitivity', () => {
    const simulateX = (windForce: number, windSensitivity: number): number => {
      const body = createBallisticBody({
        id: 1,
        originX: 0,
        originY: 0,
        angleRad: Math.PI / 6,
        launchSpeed: 28,
        windSensitivity,
      });
      for (let i = 0; i < 60; i++) {
        stepBallisticBodyInPlace(body, { windForce }, DT);
        expect(body.angleRad).toBeCloseTo(Math.atan2(body.vy, body.vx), 9);
      }
      return body.x;
    };

    const neutral = simulateX(0, 1);
    const tailwind = simulateX(6, 1);
    const headwind = simulateX(-6, 1);

    expect(tailwind).toBeGreaterThan(neutral);
    expect(headwind).toBeLessThan(neutral);

    const boneDrift = simulateX(6, 0.35) - neutral;
    const hunterDrift = simulateX(6, 1.0) - neutral;
    const willowDrift = simulateX(6, 1.6) - neutral;
    const twigDrift = simulateX(6, 1.8) - neutral;

    expect(boneDrift).toBeLessThan(hunterDrift);
    expect(hunterDrift).toBeLessThan(willowDrift);
    expect(willowDrift).toBeLessThan(twigDrift);
  });

  it('tracks prevX/prevY accurately and resets pooled bodies in place', () => {
    const body = createBallisticBody({
      id: 10,
      originX: 1,
      originY: 2,
      angleRad: 0.4,
      launchSpeed: 25,
      windSensitivity: 1,
    });

    for (let i = 0; i < 15; i++) {
      const beforeX = body.x;
      const beforeY = body.y;
      stepBallisticBodyInPlace(body, { windForce: 2 }, DT);
      expect(body.prevX).toBe(beforeX);
      expect(body.prevY).toBe(beforeY);
    }

    const ref = body;
    resetBallisticBodyInPlace(body, {
      id: 99,
      originX: -2,
      originY: 4,
      angleRad: 0,
      launchSpeed: 30,
      windSensitivity: 0.35,
    });

    expect(body).toBe(ref);
    expect(body.id).toBe(99);
    expect(body.active).toBe(true);
    expect(body.x).toBe(-2);
    expect(body.y).toBe(4);
    expect(body.prevX).toBe(-2);
    expect(body.prevY).toBe(4);
    expect(body.ageSec).toBe(0);
    expect(body.outOfBounds).toBe(false);
    expect(body.expired).toBe(false);
  });

  it('deactivates bodies on outOfBounds or expiry and stops further motion', () => {
    const oob = createBallisticBody({
      id: 1,
      originX: 0,
      originY: 0,
      angleRad: 0,
      launchSpeed: 50,
      windSensitivity: 0,
    });
    const env = {
      windForce: 0,
      bounds: { minX: -5, maxX: 5, minY: -5, maxY: 5 },
    };

    for (let i = 0; i < 20; i++) {
      stepBallisticBodyInPlace(oob, env, DT);
    }
    expect(oob.outOfBounds).toBe(true);
    expect(oob.active).toBe(false);
    const frozenX = oob.x;
    const frozenY = oob.y;
    stepBallisticBodyInPlace(oob, env, DT);
    expect(oob.x).toBe(frozenX);
    expect(oob.y).toBe(frozenY);

    const shortLived = createBallisticBody({
      id: 2,
      originX: 0,
      originY: 0,
      angleRad: Math.PI / 2,
      launchSpeed: 5,
      windSensitivity: 0,
      maxLifetimeSec: 0.1,
    });
    for (let i = 0; i < 10; i++) {
      stepBallisticBodyInPlace(shortLived, { windForce: 0 }, DT);
    }
    expect(shortLived.expired).toBe(true);
    expect(shortLived.active).toBe(false);
  });

  it('computes short aim hint clamped to the GDD 1.2m ceiling', () => {
    const zero = computeAimHintSegment({ x: 1, y: 2 }, 0, 0);
    expect(zero.length).toBe(0);
    expect(zero.end).toEqual({ x: 1, y: 2 });

    const half = computeAimHintSegment({ x: 0, y: 0 }, 0, 0.5);
    expect(half.length).toBeCloseTo(0.6, 9);
    expect(half.end.x).toBeCloseTo(0.6, 9);

    const full = computeAimHintSegment({ x: 0, y: 0 }, Math.PI / 2, 1);
    expect(full.length).toBeCloseTo(AIM_HINT_MAX_LENGTH, 9);
    expect(full.end.y).toBeCloseTo(AIM_HINT_MAX_LENGTH, 9);

    const clamped = computeAimHintSegment({ x: 0, y: 0 }, 0, 1, 10);
    expect(clamped.length).toBe(AIM_HINT_MAX_LENGTH);
  });

  it('validates inputs and remains bit-for-bit deterministic across 180 ticks', () => {
    expect(() =>
      createBallisticBody({
        id: 1,
        originX: 0,
        originY: 0,
        angleRad: 0,
        launchSpeed: 0,
        windSensitivity: 1,
      }),
    ).toThrow();
    expect(() =>
      createBallisticBody({
        id: 1,
        originX: 0,
        originY: 0,
        angleRad: 0,
        launchSpeed: 10,
        windSensitivity: -0.1,
      }),
    ).toThrow();
    expect(() =>
      createBallisticBody({
        id: 1,
        originX: Number.NaN,
        originY: 0,
        angleRad: 0,
        launchSpeed: 10,
        windSensitivity: 1,
      }),
    ).toThrow();

    const base = createBallisticBody({
      id: 7,
      originX: 0,
      originY: 1.5,
      angleRad: 0.52,
      launchSpeed: 28,
      windSensitivity: 1,
    });
    expect(() => stepBallisticBody(base, { windForce: 0 }, 0)).toThrow();
    expect(() => stepBallisticBody(base, { windForce: Number.NaN }, DT)).toThrow();

    const run = () => {
      let body = createBallisticBody({
        id: 7,
        originX: 0,
        originY: 1.5,
        angleRad: 0.52,
        launchSpeed: 28,
        windSensitivity: 1,
      });
      for (let i = 0; i < 180; i++) {
        body = stepBallisticBody(body, { windForce: 3.25 }, DT);
      }
      return body;
    };

    expect(run()).toEqual(run());
  });
});
