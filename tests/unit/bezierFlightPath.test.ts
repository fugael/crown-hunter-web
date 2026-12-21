import { describe, expect, it } from 'vitest';
import {
  approximateArcLength,
  createDiveCurve,
  evaluateCubicBezier,
  mirrorCurveHorizontal,
  sampleCubicBezier,
} from '../../src/core/ai/BezierFlightPath';

describe('BezierFlightPath', () => {
  it('evaluates endpoints, derivatives, and facingX deterministically', () => {
    const curve = createDiveCurve({
      start: { x: 14, y: 6 },
      target: { x: 0, y: 1.5 },
      arcHeightM: 3.0,
    });

    const p0 = evaluateCubicBezier(curve, 0);
    const p1 = evaluateCubicBezier(curve, 1);
    expect(p0).toEqual(curve.p0);
    expect(p1).toEqual(curve.p3);

    const mid = sampleCubicBezier(curve, 0.5);
    expect(mid.vx).toBeLessThan(0);
    expect(mid.facingX).toBe(-1);
    expect(mid.angleRad).toBeCloseTo(Math.atan2(mid.vy, mid.vx), 9);
  });

  it('mirrors curves horizontally while preserving arc length', () => {
    const curve = createDiveCurve({
      start: { x: 12, y: 5 },
      target: { x: 2, y: 1 },
      arcHeightM: 2.5,
    });
    const mirrored = mirrorCurveHorizontal(curve, 5);

    expect(mirrored.p0).toEqual({ x: -2, y: 5 });
    expect(mirrored.p3).toEqual({ x: 8, y: 1 });
    expect(approximateArcLength(mirrored)).toBeCloseTo(
      approximateArcLength(curve),
      9,
    );
  });

  it('sags the dive curve downward when altitudeSagM > 0', () => {
    const clean = createDiveCurve({
      start: { x: 12, y: 5 },
      target: { x: 0, y: 1 },
      arcHeightM: 3.0,
      altitudeSagM: 0,
    });
    const sagged = createDiveCurve({
      start: { x: 12, y: 5 },
      target: { x: 0, y: 1 },
      arcHeightM: 3.0,
      altitudeSagM: 0.88,
    });

    const midClean = evaluateCubicBezier(clean, 0.5);
    const midSagged = evaluateCubicBezier(sagged, 0.5);
    expect(midSagged.y).toBeLessThan(midClean.y);
  });
});
