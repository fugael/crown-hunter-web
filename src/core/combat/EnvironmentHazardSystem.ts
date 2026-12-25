import {
  type CircleCollider,
  intersectSegmentCircle,
} from '../ballistics/CollisionSystem';
import type { Vec2 } from '../ballistics/BallisticsEngine';
import type { SeededRng } from '../rng/SeededRng';

export const DEFAULT_WIND_BASE_FORCE = 0;
export const DEFAULT_WIND_GUST_FORCE = 4.5;
export const DEFAULT_WIND_TELEGRAPH_SEC = 1.2;
export const DEFAULT_WIND_GUST_DURATION_SEC = 3.0;
export const DEFAULT_WIND_CALM_DURATION_SEC = 4.0;
export const LANTERN_EXPLOSION_RADIUS_M = 3.5;
export const LANTERN_EXPLOSION_DAMAGE = 35;
export const LANTERN_STUN_SEC = 1.2;
export const LANTERN_FOG_CLEAR_SEC = 4.0;
export const CRACKED_ROCK_DAMAGE = 55;
export const CRACKED_ROCK_HALF_WIDTH_M = 2.2;

const BOUNDARY_EPSILON = 1e-9;

export type WindPhase = 'disabled' | 'calm' | 'telegraph' | 'gust';

export interface WindState {
  readonly enabled: boolean;
  readonly phase: WindPhase;
  readonly currentForce: number;
  readonly upcomingDirection: 1 | -1;
  readonly phaseRemainingSec: number;
}

export type ArenaHazardKind = 'lantern' | 'cracked_rock';

export interface ArenaHazard {
  readonly id: number;
  readonly kind: ArenaHazardKind;
  readonly x: number;
  readonly y: number;
  readonly hitRadius: number;
  readonly triggered: boolean;
}

export interface HazardTarget {
  id: number;
  active: boolean;
  x: number;
  y: number;
}

export interface HazardAffectedTarget {
  readonly targetId: number;
  readonly damage: number;
  readonly stunSec: number;
  readonly breaksFrontArmor: boolean;
}

export function countTargetsInHazardRange(
  hazard: Readonly<ArenaHazard>,
  targets: readonly HazardTarget[],
): number {
  if (hazard.triggered) return 0;
  let count = 0;
  if (hazard.kind === 'lantern') {
    const radiusSqr = LANTERN_EXPLOSION_RADIUS_M * LANTERN_EXPLOSION_RADIUS_M;
    for (const target of targets) {
      if (!target.active) continue;
      const dx = target.x - hazard.x;
      const dy = target.y - hazard.y;
      if (dx * dx + dy * dy <= radiusSqr + BOUNDARY_EPSILON) {
        count += 1;
      }
    }
  } else {
    for (const target of targets) {
      if (!target.active) continue;
      if (
        Math.abs(target.x - hazard.x) <=
          CRACKED_ROCK_HALF_WIDTH_M + BOUNDARY_EPSILON &&
        target.y <= hazard.y + BOUNDARY_EPSILON
      ) {
        count += 1;
      }
    }
  }
  return count;
}

export interface HazardTriggerResult {
  readonly hazardId: number;
  readonly kind: ArenaHazardKind;
  readonly affectedTargets: readonly HazardAffectedTarget[];
  readonly fogClearDurationSec: number;
}

export interface EnvironmentHazardOptions {
  windEnabled: boolean;
  rng: SeededRng;
  hazards?: readonly Omit<ArenaHazard, 'triggered'>[];
  gustForce?: number;
  calmDurationSec?: number;
  lanternFogClearSec?: number;
}

export interface EnvironmentHazardSystem {
  getWindState(): WindState;
  getHazards(): readonly ArenaHazard[];
  getFogClearRemainingSec(): number;
  setLanternFogClearSec(durationSec: number): void;
  step(dt: number): WindState;
  tryTriggerHazardBySegment(
    start: Readonly<Vec2>,
    end: Readonly<Vec2>,
    targets: readonly HazardTarget[],
  ): HazardTriggerResult | null;
  reset(): void;
}

interface MutableHazard {
  id: number;
  kind: ArenaHazardKind;
  x: number;
  y: number;
  hitRadius: number;
  triggered: boolean;
}

function assertPositiveFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number, got ${value}.`);
  }
  return value;
}

export function createEnvironmentHazardSystem(
  options: EnvironmentHazardOptions,
): EnvironmentHazardSystem {
  const windEnabled = options.windEnabled;
  const rng = options.rng;
  const gustForce = assertPositiveFinite(
    options.gustForce ?? DEFAULT_WIND_GUST_FORCE,
    'gustForce',
  );
  const calmDurationSec = assertPositiveFinite(
    options.calmDurationSec ?? DEFAULT_WIND_CALM_DURATION_SEC,
    'calmDurationSec',
  );
  let lanternFogClearSec = assertPositiveFinite(
    options.lanternFogClearSec ?? LANTERN_FOG_CLEAR_SEC,
    'lanternFogClearSec',
  );

  const initialHazards = options.hazards ?? [];
  const hazards: MutableHazard[] = initialHazards.map((h) => ({
    id: h.id,
    kind: h.kind,
    x: h.x,
    y: h.y,
    hitRadius: assertPositiveFinite(h.hitRadius, 'hazard.hitRadius'),
    triggered: false,
  }));

  let phase: WindPhase = windEnabled ? 'calm' : 'disabled';
  let phaseRemainingSec = windEnabled ? calmDurationSec : 0;
  let upcomingDirection: 1 | -1 = 1;
  let currentForce = DEFAULT_WIND_BASE_FORCE;
  let fogClearRemainingSec = 0;

  const getWindState = (): WindState => ({
    enabled: windEnabled,
    phase,
    currentForce,
    upcomingDirection,
    phaseRemainingSec:
      phaseRemainingSec <= BOUNDARY_EPSILON ? 0 : phaseRemainingSec,
  });

  const getHazards = (): readonly ArenaHazard[] =>
    hazards.map((h) => Object.freeze({ ...h }));

  const getFogClearRemainingSec = (): number =>
    fogClearRemainingSec <= BOUNDARY_EPSILON ? 0 : fogClearRemainingSec;

  const advanceWindPhase = (): void => {
    if (!windEnabled) return;
    if (phase === 'calm') {
      upcomingDirection = rng.chance(0.5) ? 1 : -1;
      phase = 'telegraph';
      phaseRemainingSec = DEFAULT_WIND_TELEGRAPH_SEC;
      currentForce = upcomingDirection * gustForce * 0.25;
    } else if (phase === 'telegraph') {
      phase = 'gust';
      phaseRemainingSec = DEFAULT_WIND_GUST_DURATION_SEC;
      currentForce = upcomingDirection * gustForce;
    } else {
      phase = 'calm';
      phaseRemainingSec = calmDurationSec;
      currentForce = DEFAULT_WIND_BASE_FORCE;
    }
  };

  const step = (dt: number): WindState => {
    const stepDt = assertPositiveFinite(dt, 'dt');

    if (fogClearRemainingSec > 0) {
      fogClearRemainingSec = Math.max(0, fogClearRemainingSec - stepDt);
      if (fogClearRemainingSec <= BOUNDARY_EPSILON) {
        fogClearRemainingSec = 0;
      }
    }

    if (windEnabled) {
      let remaining = Math.min(stepDt, 60);
      let iterations = 0;
      const MAX_WIND_STEP_ITERATIONS = 128;
      while (
        remaining > BOUNDARY_EPSILON &&
        iterations < MAX_WIND_STEP_ITERATIONS
      ) {
        iterations += 1;
        if (remaining < phaseRemainingSec - BOUNDARY_EPSILON) {
          phaseRemainingSec -= remaining;
          remaining = 0;
        } else {
          remaining -= phaseRemainingSec;
          advanceWindPhase();
        }
      }
    }

    return getWindState();
  };

  const tryTriggerHazardBySegment = (
    start: Readonly<Vec2>,
    end: Readonly<Vec2>,
    targets: readonly HazardTarget[],
  ): HazardTriggerResult | null => {
    let bestHazard: MutableHazard | null = null;
    let bestT = Number.POSITIVE_INFINITY;

    for (const hazard of hazards) {
      if (hazard.triggered) continue;
      const circle: CircleCollider = {
        x: hazard.x,
        y: hazard.y,
        radius: hazard.hitRadius,
      };
      const hit = intersectSegmentCircle(start, end, circle);
      if (!hit) continue;

      if (
        hit.t < bestT ||
        (hit.t === bestT && bestHazard && hazard.id < bestHazard.id)
      ) {
        bestT = hit.t;
        bestHazard = hazard;
      }
    }

    if (!bestHazard) {
      return null;
    }

    bestHazard.triggered = true;
    const affectedTargets: HazardAffectedTarget[] = [];
    let fogClearDurationSec = 0;

    if (bestHazard.kind === 'lantern') {
      const radiusSqr = LANTERN_EXPLOSION_RADIUS_M * LANTERN_EXPLOSION_RADIUS_M;
      for (const target of targets) {
        if (!target.active) continue;
        const dx = target.x - bestHazard.x;
        const dy = target.y - bestHazard.y;
        if (dx * dx + dy * dy <= radiusSqr + BOUNDARY_EPSILON) {
          affectedTargets.push({
            targetId: target.id,
            damage: LANTERN_EXPLOSION_DAMAGE,
            stunSec: LANTERN_STUN_SEC,
            breaksFrontArmor: false,
          });
        }
      }
      fogClearDurationSec = lanternFogClearSec;
      fogClearRemainingSec = Math.max(
        fogClearRemainingSec,
        lanternFogClearSec,
      );
    } else {
      for (const target of targets) {
        if (!target.active) continue;
        if (
          Math.abs(target.x - bestHazard.x) <=
            CRACKED_ROCK_HALF_WIDTH_M + BOUNDARY_EPSILON &&
          target.y <= bestHazard.y + BOUNDARY_EPSILON
        ) {
          affectedTargets.push({
            targetId: target.id,
            damage: CRACKED_ROCK_DAMAGE,
            stunSec: 1.5,
            breaksFrontArmor: true,
          });
        }
      }
    }

    affectedTargets.sort((a, b) => a.targetId - b.targetId);

    return {
      hazardId: bestHazard.id,
      kind: bestHazard.kind,
      affectedTargets,
      fogClearDurationSec,
    };
  };

  const reset = (): void => {
    phase = windEnabled ? 'calm' : 'disabled';
    phaseRemainingSec = windEnabled ? calmDurationSec : 0;
    upcomingDirection = 1;
    currentForce = DEFAULT_WIND_BASE_FORCE;
    fogClearRemainingSec = 0;
    for (const h of hazards) {
      h.triggered = false;
    }
  };

  return {
    getWindState,
    getHazards,
    getFogClearRemainingSec,
    setLanternFogClearSec: (durationSec: number) => {
      lanternFogClearSec = assertPositiveFinite(durationSec, 'lanternFogClearSec');
    },
    step,
    tryTriggerHazardBySegment,
    reset,
  };
}
