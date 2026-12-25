import type { Vec2 } from '../ballistics/BallisticsEngine';

export interface CubicBezierCurve {
  readonly p0: Vec2;
  readonly p1: Vec2;
  readonly p2: Vec2;
  readonly p3: Vec2;
}

export interface BezierSample {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly angleRad: number;
  readonly facingX: 1 | -1;
}

export interface DivePathParams {
  start: Vec2;
  target: Vec2;
  arcHeightM: number;
  altitudeSagM?: number;
  mirrorHorizontal?: boolean;
  mirrorAxisX?: number;
}

function assertFinite(value: number, name: string): number {
  if (!Number.isFinite(value)) {
    throw new Error(`${name} must be a finite number, got ${value}.`);
  }
  return value;
}

function clampUnitT(t: number): number {
  assertFinite(t, 't');
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t;
}

export function evaluateCubicBezier(
  curve: Readonly<CubicBezierCurve>,
  t: number,
): Vec2 {
  const u = clampUnitT(t);
  const inv = 1 - u;
  const inv2 = inv * inv;
  const u2 = u * u;

  const w0 = inv2 * inv;
  const w1 = 3 * inv2 * u;
  const w2 = 3 * inv * u2;
  const w3 = u2 * u;

  return {
    x:
      w0 * curve.p0.x + w1 * curve.p1.x + w2 * curve.p2.x + w3 * curve.p3.x,
    y:
      w0 * curve.p0.y + w1 * curve.p1.y + w2 * curve.p2.y + w3 * curve.p3.y,
  };
}

export function evaluateCubicBezierDerivative(
  curve: Readonly<CubicBezierCurve>,
  t: number,
): Vec2 {
  const u = clampUnitT(t);
  const inv = 1 - u;

  const w0 = 3 * inv * inv;
  const w1 = 6 * inv * u;
  const w2 = 3 * u * u;

  return {
    x:
      w0 * (curve.p1.x - curve.p0.x) +
      w1 * (curve.p2.x - curve.p1.x) +
      w2 * (curve.p3.x - curve.p2.x),
    y:
      w0 * (curve.p1.y - curve.p0.y) +
      w1 * (curve.p2.y - curve.p1.y) +
      w2 * (curve.p3.y - curve.p2.y),
  };
}

export function warpDiveProgressForStoopSnap(linearProgress: number): number {
  const t = clampUnitT(linearProgress);
  return 0.68 * t + 0.32 * t * t * t;
}

export function sampleCubicBezier(
  curve: Readonly<CubicBezierCurve>,
  t: number,
  fallbackFacingX: 1 | -1 = -1,
): BezierSample {
  const pos = evaluateCubicBezier(curve, t);
  const vel = evaluateCubicBezierDerivative(curve, t);
  const angleRad =
    vel.x * vel.x + vel.y * vel.y > 1e-12 ? Math.atan2(vel.y, vel.x) : 0;
  const facingX: 1 | -1 =
    Math.abs(vel.x) > 1e-6 ? (vel.x >= 0 ? 1 : -1) : fallbackFacingX;

  return {
    x: pos.x,
    y: pos.y,
    vx: vel.x,
    vy: vel.y,
    angleRad,
    facingX,
  };
}

export function mirrorCurveHorizontal(
  curve: Readonly<CubicBezierCurve>,
  axisX: number = 0,
): CubicBezierCurve {
  assertFinite(axisX, 'axisX');
  const mirrorPoint = (p: Readonly<Vec2>): Vec2 => ({
    x: 2 * axisX - p.x,
    y: p.y,
  });

  return {
    p0: mirrorPoint(curve.p0),
    p1: mirrorPoint(curve.p1),
    p2: mirrorPoint(curve.p2),
    p3: mirrorPoint(curve.p3),
  };
}

export function approximateArcLength(
  curve: Readonly<CubicBezierCurve>,
  segments: number = 24,
): number {
  if (!Number.isInteger(segments) || segments < 2) {
    throw new Error(`segments must be an integer >= 2, got ${segments}.`);
  }

  let total = 0;
  let prev = evaluateCubicBezier(curve, 0);
  for (let i = 1; i <= segments; i++) {
    const next = evaluateCubicBezier(curve, i / segments);
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    total += Math.sqrt(dx * dx + dy * dy);
    prev = next;
  }
  return total;
}

export function createDiveCurve(params: DivePathParams): CubicBezierCurve {
  const startX = assertFinite(params.start.x, 'start.x');
  const startY = assertFinite(params.start.y, 'start.y');
  const targetX = assertFinite(params.target.x, 'target.x');
  const targetY = assertFinite(params.target.y, 'target.y');
  const arcHeightM = assertFinite(params.arcHeightM, 'arcHeightM');
  const sag = Math.max(0, assertFinite(params.altitudeSagM ?? 0, 'altitudeSagM'));

  const curve: CubicBezierCurve = {
    p0: { x: startX, y: startY },
    p1: {
      x: startX + (targetX - startX) * 0.35,
      y: Math.max(startY, targetY) + arcHeightM - sag * 0.6,
    },
    p2: {
      x: startX + (targetX - startX) * 0.72,
      y: targetY + arcHeightM * 0.35 - sag,
    },
    p3: { x: targetX, y: targetY },
  };

  if (params.mirrorHorizontal === true) {
    return mirrorCurveHorizontal(curve, params.mirrorAxisX ?? 0);
  }
  return curve;
}
