export const DEFAULT_GRAVITY = -18.5;
export const DEFAULT_AIR_DRAG = 0.015;
export const AIM_HINT_MAX_LENGTH = 1.2;
export const DEFAULT_ARROW_MAX_LIFETIME_SEC = 8.0;

export interface Vec2 {
  x: number;
  y: number;
}

export interface ArenaBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export const DEFAULT_ARENA_BOUNDS: Readonly<ArenaBounds> = {
  minX: -25,
  maxX: 45,
  minY: -15,
  maxY: 35,
};

export interface BallisticLaunchParams {
  id: number;
  originX: number;
  originY: number;
  angleRad: number;
  launchSpeed: number;
  windSensitivity: number;
  gravityScale?: number;
  drag?: number;
  maxLifetimeSec?: number;
}

export interface BallisticBodyState {
  id: number;
  active: boolean;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  angleRad: number;
  windSensitivity: number;
  gravityScale: number;
  drag: number;
  ageSec: number;
  maxLifetimeSec: number;
  outOfBounds: boolean;
  expired: boolean;
}

export interface BallisticEnvironment {
  gravity?: number;
  windForce: number;
  bounds?: ArenaBounds;
}

export interface AimHintSegment {
  start: Vec2;
  end: Vec2;
  length: number;
  angleRad: number;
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

function assertNonNegativeFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(
      `${name} must be a non-negative finite number, got ${value}.`,
    );
  }
  return value;
}

function validateLaunchParams(params: BallisticLaunchParams): {
  originX: number;
  originY: number;
  angleRad: number;
  launchSpeed: number;
  windSensitivity: number;
  gravityScale: number;
  drag: number;
  maxLifetimeSec: number;
} {
  return {
    originX: assertFinite(params.originX, 'originX'),
    originY: assertFinite(params.originY, 'originY'),
    angleRad: assertFinite(params.angleRad, 'angleRad'),
    launchSpeed: assertPositiveFinite(params.launchSpeed, 'launchSpeed'),
    windSensitivity: assertNonNegativeFinite(
      params.windSensitivity,
      'windSensitivity',
    ),
    gravityScale: assertFinite(params.gravityScale ?? 1, 'gravityScale'),
    drag: assertNonNegativeFinite(params.drag ?? DEFAULT_AIR_DRAG, 'drag'),
    maxLifetimeSec: assertPositiveFinite(
      params.maxLifetimeSec ?? DEFAULT_ARROW_MAX_LIFETIME_SEC,
      'maxLifetimeSec',
    ),
  };
}

export function resetBallisticBodyInPlace(
  body: BallisticBodyState,
  params: BallisticLaunchParams,
): void {
  const validated = validateLaunchParams(params);
  body.id = params.id;
  body.active = true;
  body.x = validated.originX;
  body.y = validated.originY;
  body.prevX = validated.originX;
  body.prevY = validated.originY;
  body.vx = Math.cos(validated.angleRad) * validated.launchSpeed;
  body.vy = Math.sin(validated.angleRad) * validated.launchSpeed;
  body.angleRad = validated.angleRad;
  body.windSensitivity = validated.windSensitivity;
  body.gravityScale = validated.gravityScale;
  body.drag = validated.drag;
  body.ageSec = 0;
  body.maxLifetimeSec = validated.maxLifetimeSec;
  body.outOfBounds = false;
  body.expired = false;
}

export function createBallisticBody(
  params: BallisticLaunchParams,
): BallisticBodyState {
  const body: BallisticBodyState = {
    id: 0,
    active: false,
    x: 0,
    y: 0,
    prevX: 0,
    prevY: 0,
    vx: 0,
    vy: 0,
    angleRad: 0,
    windSensitivity: 0,
    gravityScale: 1,
    drag: DEFAULT_AIR_DRAG,
    ageSec: 0,
    maxLifetimeSec: DEFAULT_ARROW_MAX_LIFETIME_SEC,
    outOfBounds: false,
    expired: false,
  };
  resetBallisticBodyInPlace(body, params);
  return body;
}

export function stepBallisticBodyInPlace(
  body: BallisticBodyState,
  env: BallisticEnvironment,
  dt: number,
): void {
  const stepDt = assertPositiveFinite(dt, 'dt');
  const windForce = assertFinite(env.windForce, 'windForce');
  const gravity = assertFinite(env.gravity ?? DEFAULT_GRAVITY, 'gravity');

  if (!body.active) return;

  body.prevX = body.x;
  body.prevY = body.y;

  const ax = windForce * body.windSensitivity - body.drag * body.vx;
  const ay = gravity * body.gravityScale - body.drag * body.vy;

  body.vx += ax * stepDt;
  body.vy += ay * stepDt;
  body.x += body.vx * stepDt;
  body.y += body.vy * stepDt;

  if (body.vx * body.vx + body.vy * body.vy > 1e-12) {
    body.angleRad = Math.atan2(body.vy, body.vx);
  }

  body.ageSec += stepDt;

  const bounds = env.bounds ?? DEFAULT_ARENA_BOUNDS;
  if (
    body.x < bounds.minX ||
    body.x > bounds.maxX ||
    body.y < bounds.minY ||
    body.y > bounds.maxY
  ) {
    body.outOfBounds = true;
    body.active = false;
  }

  if (body.ageSec >= body.maxLifetimeSec) {
    body.expired = true;
    body.active = false;
  }
}

export function stepBallisticBody(
  body: Readonly<BallisticBodyState>,
  env: BallisticEnvironment,
  dt: number,
): BallisticBodyState {
  const next: BallisticBodyState = { ...body };
  stepBallisticBodyInPlace(next, env, dt);
  return next;
}

export function computeAimHintSegment(
  origin: Vec2,
  angleRad: number,
  drawRatio: number,
  maxLength?: number,
): AimHintSegment {
  const ox = assertFinite(origin.x, 'origin.x');
  const oy = assertFinite(origin.y, 'origin.y');
  const angle = assertFinite(angleRad, 'angleRad');
  const rawRatio = assertFinite(drawRatio, 'drawRatio');
  const requestedMax = maxLength ?? AIM_HINT_MAX_LENGTH;
  assertPositiveFinite(requestedMax, 'maxLength');

  const clampedMax = Math.min(requestedMax, AIM_HINT_MAX_LENGTH);
  const ratio = Math.max(0, Math.min(1, rawRatio));
  const length = clampedMax * ratio;

  return {
    start: { x: ox, y: oy },
    end: {
      x: ox + Math.cos(angle) * length,
      y: oy + Math.sin(angle) * length,
    },
    length,
    angleRad: angle,
  };
}
