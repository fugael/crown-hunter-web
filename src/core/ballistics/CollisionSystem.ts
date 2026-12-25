import type { Vec2 } from './BallisticsEngine';

export const HEAD_OFFSET_X_RATIO = 0.55;
export const HEAD_OFFSET_Y_RATIO = 0.25;
export const HEAD_PRIORITY_EPSILON = 0.02;
export const FRONT_ARMOR_APPROACH_TOLERANCE = 0.15;

const ZERO_LENGTH_EPSILON_SQR = 1e-12;

export type HitZone = 'head' | 'front_armor' | 'body';

export interface CircleCollider {
  x: number;
  y: number;
  radius: number;
}

export interface SegmentCircleHit {
  t: number;
  point: Vec2;
  normal: Vec2;
  startedInside: boolean;
}

export interface CrowHitboxTarget {
  id: number;
  active: boolean;
  x: number;
  y: number;
  facingX: 1 | -1;
  bodyRadius: number;
  headHitboxRatio: number;
  hasFrontArmor: boolean;
}

export interface ArrowTargetHit {
  targetId: number;
  zone: HitZone;
  t: number;
  point: Vec2;
  normal: Vec2;
  impactAngleRad: number;
}

export interface SweptArrowHitOptions {
  alreadyHitIds?: ReadonlySet<number>;
  maxHits?: number;
  fallbackAngleRad?: number;
  bodyRadiusPadding?: number;
  headRadiusPadding?: number;
}

function assertFinite(value: number, name: string): number {
  if (!Number.isFinite(value)) {
    throw new Error(`${name} must be a finite number, got ${value}.`);
  }
  return value;
}

function assertPositiveFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number, got ${value}.`);
  }
  return value;
}

function validateTarget(target: Readonly<CrowHitboxTarget>): void {
  assertFinite(target.x, 'target.x');
  assertFinite(target.y, 'target.y');
  assertPositiveFinite(target.bodyRadius, 'target.bodyRadius');
  if (
    !Number.isFinite(target.headHitboxRatio) ||
    target.headHitboxRatio <= 0 ||
    target.headHitboxRatio > 1
  ) {
    throw new Error(
      `target.headHitboxRatio must be in (0, 1], got ${target.headHitboxRatio}.`,
    );
  }
}

export function intersectSegmentCircle(
  start: Readonly<Vec2>,
  end: Readonly<Vec2>,
  circle: Readonly<CircleCollider>,
): SegmentCircleHit | null {
  const sx = assertFinite(start.x, 'start.x');
  const sy = assertFinite(start.y, 'start.y');
  const ex = assertFinite(end.x, 'end.x');
  const ey = assertFinite(end.y, 'end.y');
  const cx = assertFinite(circle.x, 'circle.x');
  const cy = assertFinite(circle.y, 'circle.y');
  const r = assertPositiveFinite(circle.radius, 'circle.radius');

  const fx = sx - cx;
  const fy = sy - cy;
  const distStartSqr = fx * fx + fy * fy;
  const rSqr = r * r;

  if (distStartSqr <= rSqr) {
    const dist = Math.sqrt(distStartSqr);
    const normal =
      dist > 1e-6 ? { x: fx / dist, y: fy / dist } : { x: 1, y: 0 };
    return {
      t: 0,
      point: { x: sx, y: sy },
      normal,
      startedInside: true,
    };
  }

  const dx = ex - sx;
  const dy = ey - sy;
  const a = dx * dx + dy * dy;
  if (a <= ZERO_LENGTH_EPSILON_SQR) {
    return null;
  }

  const b = 2 * (fx * dx + fy * dy);
  const c = distStartSqr - rSqr;
  const disc = b * b - 4 * a * c;
  if (disc < 0) {
    return null;
  }

  const t = (-b - Math.sqrt(disc)) / (2 * a);
  if (t < 0 || t > 1) {
    return null;
  }

  const px = sx + t * dx;
  const py = sy + t * dy;
  const nx = px - cx;
  const ny = py - cy;
  const nLen = Math.sqrt(nx * nx + ny * ny);
  const normal = nLen > 1e-6 ? { x: nx / nLen, y: ny / nLen } : { x: 1, y: 0 };

  return {
    t,
    point: { x: px, y: py },
    normal,
    startedInside: false,
  };
}

export function computeCrowHeadCircle(
  target: Readonly<CrowHitboxTarget>,
): CircleCollider {
  validateTarget(target);
  return {
    x: target.x + target.facingX * target.bodyRadius * HEAD_OFFSET_X_RATIO,
    y: target.y + target.bodyRadius * HEAD_OFFSET_Y_RATIO,
    radius: target.bodyRadius * target.headHitboxRatio,
  };
}

export function isFrontArmorImpact(
  target: Readonly<CrowHitboxTarget>,
  impactPoint: Readonly<Vec2>,
  travelDir: Readonly<Vec2>,
): boolean {
  if (!target.hasFrontArmor) return false;
  const onFrontHalf = (impactPoint.x - target.x) * target.facingX >= -1e-6;
  const approachingFromFront =
    travelDir.x * target.facingX <= FRONT_ARMOR_APPROACH_TOLERANCE;
  return onFrontHalf && approachingFromFront;
}

export function testArrowAgainstTarget(
  start: Readonly<Vec2>,
  end: Readonly<Vec2>,
  target: Readonly<CrowHitboxTarget>,
  fallbackAngleRad: number = 0,
  bodyRadiusPadding: number = 0,
  headRadiusPadding: number = 0,
): ArrowTargetHit | null {
  validateTarget(target);
  assertFinite(fallbackAngleRad, 'fallbackAngleRad');
  const bodyPad = Math.max(0, assertFinite(bodyRadiusPadding, 'bodyRadiusPadding'));
  const headPad = Math.max(0, assertFinite(headRadiusPadding, 'headRadiusPadding'));
  if (!target.active) return null;

  const baseHead = computeCrowHeadCircle(target);
  const headCircle: CircleCollider = {
    x: baseHead.x,
    y: baseHead.y,
    radius: baseHead.radius + headPad,
  };
  const bodyCircle: CircleCollider = {
    x: target.x,
    y: target.y,
    radius: target.bodyRadius + bodyPad,
  };

  const headHit = intersectSegmentCircle(start, end, headCircle);
  const bodyHit = intersectSegmentCircle(start, end, bodyCircle);
  if (!headHit && !bodyHit) {
    return null;
  }

  let zone: HitZone;
  let chosen: SegmentCircleHit;
  if (headHit && (!bodyHit || headHit.t <= bodyHit.t + HEAD_PRIORITY_EPSILON)) {
    zone = 'head';
    chosen = headHit;
  } else {
    zone = 'body';
    chosen = bodyHit!;
  }

  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lenSqr = dx * dx + dy * dy;
  const travelDir: Vec2 =
    lenSqr > ZERO_LENGTH_EPSILON_SQR
      ? { x: dx / Math.sqrt(lenSqr), y: dy / Math.sqrt(lenSqr) }
      : { x: Math.cos(fallbackAngleRad), y: Math.sin(fallbackAngleRad) };

  if (isFrontArmorImpact(target, chosen.point, travelDir)) {
    zone = 'front_armor';
  }

  const impactAngleRad =
    lenSqr > ZERO_LENGTH_EPSILON_SQR ? Math.atan2(dy, dx) : fallbackAngleRad;

  return {
    targetId: target.id,
    zone,
    t: chosen.t,
    point: chosen.point,
    normal: chosen.normal,
    impactAngleRad,
  };
}

export function findSweptArrowHits(
  start: Readonly<Vec2>,
  end: Readonly<Vec2>,
  targets: readonly CrowHitboxTarget[],
  options: SweptArrowHitOptions = {},
): ArrowTargetHit[] {
  const maxHits = options.maxHits;
  if (maxHits !== undefined && (!Number.isInteger(maxHits) || maxHits < 1)) {
    throw new Error(`maxHits must be an integer >= 1, got ${maxHits}.`);
  }
  const alreadyHitIds = options.alreadyHitIds;
  const fallbackAngleRad = options.fallbackAngleRad ?? 0;
  const bodyRadiusPadding = options.bodyRadiusPadding ?? 0;
  const headRadiusPadding = options.headRadiusPadding ?? 0;

  const hits: ArrowTargetHit[] = [];
  for (const target of targets) {
    if (!target.active) continue;
    if (alreadyHitIds?.has(target.id)) continue;

    const hit = testArrowAgainstTarget(
      start,
      end,
      target,
      fallbackAngleRad,
      bodyRadiusPadding,
      headRadiusPadding,
    );
    if (hit) {
      hits.push(hit);
    }
  }

  hits.sort((a, b) => (a.t !== b.t ? a.t - b.t : a.targetId - b.targetId));

  if (maxHits !== undefined && hits.length > maxHits) {
    return hits.slice(0, maxHits);
  }
  return hits;
}
