export const DEFAULT_DISRUPTOR_COOLDOWN_SEC = 5.5;
export const DISRUPTOR_STUN_DURATION_SEC = 1.5;
export const PIN_SHATTER_DEFAULT_MIN_ARROWS = 2;
export const PIN_SHATTER_DAMAGE_PER_ARROW = 30;
export const PIN_SHATTER_BASE_RADIUS_M = 3.5;
export const PIN_SHATTER_SPLASH_DAMAGE = 20;
export const PIN_SHATTER_SPLASH_STUN_SEC = 1.0;
export const MINI_SHATTER_DAMAGE = 35;
export const MINI_SHATTER_RADIUS_M = 2.2;
export const MINI_SHATTER_SPLASH_DAMAGE = 12;
export const MINI_SHATTER_SPLASH_STUN_SEC = 0.7;
export const DISRUPTOR_BASE_DIRECT_DAMAGE = 10;
export const DISRUPTOR_PROJECTILE_SPEED = 32;

export type PinShatterTier = 'none' | 'mini' | 'full';

const BOUNDARY_EPSILON = 1e-9;

export interface DisruptorOptions {
  initiallyUnlocked?: boolean;
  cooldownSec?: number;
  minArrowsForShatter?: number;
  shatterRadiusM?: number;
  silenceShriekersSec?: number;
}

export interface DisruptorModifiersPatch {
  cooldownSec?: number;
  minArrowsForShatter?: number;
  shatterRadiusM?: number;
  silenceShriekersSec?: number;
}

export interface DisruptorState {
  readonly unlocked: boolean;
  readonly cooldownSec: number;
  readonly cooldownRemainingSec: number;
  readonly ready: boolean;
  readonly readyRatio: number;
  readonly minArrowsForShatter: number;
  readonly shatterRadiusM: number;
  readonly silenceShriekersSec: number;
}

export interface DisruptorAreaTarget {
  id: number;
  active: boolean;
  x: number;
  y: number;
  isShrieker?: boolean;
}

export interface DisruptorSplashHit {
  readonly targetId: number;
  readonly distanceM: number;
  readonly damage: number;
  readonly stunSec: number;
  readonly silencedSec: number;
}

export interface DisruptorImpactInput {
  primaryTargetId: number;
  impactX: number;
  impactY: number;
  primaryHasFrontArmor: boolean;
  embeddedArrowCount: number;
  nearbyTargets: readonly DisruptorAreaTarget[];
}

export interface DisruptorImpactResult {
  readonly primaryTargetId: number;
  readonly breaksAttackToken: true;
  readonly primaryStunSec: number;
  readonly exposesArmoredBack: boolean;
  readonly triggeredPinShatter: boolean;
  readonly shatterTier: PinShatterTier;
  readonly consumedEmbeddedArrows: number;
  readonly primaryDamage: number;
  readonly shatterRadiusM: number;
  readonly splashHits: readonly DisruptorSplashHit[];
  readonly silencedShriekerIds: readonly number[];
  readonly triggerJuiceHeavy: boolean;
}

export interface DisruptorSystem {
  getState(): DisruptorState;
  unlock(): void;
  isUnlocked(): boolean;
  canFire(): boolean;
  tryFire(): boolean;
  step(dt: number): DisruptorState;
  reduceCooldown(seconds: number): number;
  configureModifiers(patch: DisruptorModifiersPatch): void;
  resolveImpact(input: DisruptorImpactInput): DisruptorImpactResult;
  resetCooldown(): void;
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

function assertPositiveInt(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be an integer >= 1, got ${value}.`);
  }
  return value;
}

function assertNonNegativeInt(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${name} must be an integer >= 0, got ${value}.`);
  }
  return value;
}

export function createDisruptorSystem(
  options: DisruptorOptions = {},
): DisruptorSystem {
  let unlocked = options.initiallyUnlocked ?? false;
  let cooldownSec = assertPositiveFinite(
    options.cooldownSec ?? DEFAULT_DISRUPTOR_COOLDOWN_SEC,
    'cooldownSec',
  );
  let minArrowsForShatter = assertPositiveInt(
    options.minArrowsForShatter ?? PIN_SHATTER_DEFAULT_MIN_ARROWS,
    'minArrowsForShatter',
  );
  let shatterRadiusM = assertPositiveFinite(
    options.shatterRadiusM ?? PIN_SHATTER_BASE_RADIUS_M,
    'shatterRadiusM',
  );
  let silenceShriekersSec = assertNonNegativeFinite(
    options.silenceShriekersSec ?? 0,
    'silenceShriekersSec',
  );

  let cooldownRemainingSec = 0;

  const isReady = (): boolean =>
    unlocked && cooldownRemainingSec <= BOUNDARY_EPSILON;

  const getState = (): DisruptorState => {
    const remaining =
      cooldownRemainingSec <= BOUNDARY_EPSILON ? 0 : cooldownRemainingSec;
    const readyRatio = Math.max(0, Math.min(1, 1 - remaining / cooldownSec));
    return {
      unlocked,
      cooldownSec,
      cooldownRemainingSec: remaining,
      ready: unlocked && remaining === 0,
      readyRatio,
      minArrowsForShatter,
      shatterRadiusM,
      silenceShriekersSec,
    };
  };

  const unlock = (): void => {
    unlocked = true;
  };

  const tryFire = (): boolean => {
    if (!isReady()) return false;
    cooldownRemainingSec = cooldownSec;
    return true;
  };

  const step = (dt: number): DisruptorState => {
    const stepDt = assertPositiveFinite(dt, 'dt');
    if (cooldownRemainingSec > 0) {
      cooldownRemainingSec = Math.max(0, cooldownRemainingSec - stepDt);
      if (cooldownRemainingSec <= BOUNDARY_EPSILON) {
        cooldownRemainingSec = 0;
      }
    }
    return getState();
  };

  const reduceCooldown = (seconds: number): number => {
    const amount = assertNonNegativeFinite(seconds, 'seconds');
    cooldownRemainingSec = Math.max(0, cooldownRemainingSec - amount);
    if (cooldownRemainingSec <= BOUNDARY_EPSILON) {
      cooldownRemainingSec = 0;
    }
    return cooldownRemainingSec;
  };

  const configureModifiers = (patch: DisruptorModifiersPatch): void => {
    if (patch.cooldownSec !== undefined) {
      cooldownSec = assertPositiveFinite(patch.cooldownSec, 'cooldownSec');
      if (cooldownRemainingSec > cooldownSec) {
        cooldownRemainingSec = cooldownSec;
      }
    }
    if (patch.minArrowsForShatter !== undefined) {
      minArrowsForShatter = assertPositiveInt(
        patch.minArrowsForShatter,
        'minArrowsForShatter',
      );
    }
    if (patch.shatterRadiusM !== undefined) {
      shatterRadiusM = assertPositiveFinite(
        patch.shatterRadiusM,
        'shatterRadiusM',
      );
    }
    if (patch.silenceShriekersSec !== undefined) {
      silenceShriekersSec = assertNonNegativeFinite(
        patch.silenceShriekersSec,
        'silenceShriekersSec',
      );
    }
  };

  const resolveImpact = (
    input: DisruptorImpactInput,
  ): DisruptorImpactResult => {
    const impactX = assertFinite(input.impactX, 'impactX');
    const impactY = assertFinite(input.impactY, 'impactY');
    const embeddedCount = assertNonNegativeInt(
      input.embeddedArrowCount,
      'embeddedArrowCount',
    );

    const isFullShatter = embeddedCount >= minArrowsForShatter;
    const isMiniShatter =
      !isFullShatter &&
      embeddedCount === 1 &&
      minArrowsForShatter <= PIN_SHATTER_DEFAULT_MIN_ARROWS;
    const triggeredPinShatter = isFullShatter || isMiniShatter;
    const shatterTier: PinShatterTier = isFullShatter
      ? 'full'
      : isMiniShatter
        ? 'mini'
        : 'none';
    const activeRadiusM = isFullShatter
      ? shatterRadiusM
      : isMiniShatter
        ? MINI_SHATTER_RADIUS_M
        : 0;
    const splashDmg = isFullShatter
      ? PIN_SHATTER_SPLASH_DAMAGE
      : MINI_SHATTER_SPLASH_DAMAGE;
    const splashStun = isFullShatter
      ? PIN_SHATTER_SPLASH_STUN_SEC
      : MINI_SHATTER_SPLASH_STUN_SEC;
    const splashHits: DisruptorSplashHit[] = [];
    const silencedShriekerIds: number[] = [];

    if (triggeredPinShatter) {
      const radiusSqr = activeRadiusM * activeRadiusM;

      for (const target of input.nearbyTargets) {
        if (!target.active) continue;

        if (silenceShriekersSec > 0 && target.isShrieker === true) {
          silencedShriekerIds.push(target.id);
        }

        if (target.id === input.primaryTargetId) continue;

        const dx = target.x - impactX;
        const dy = target.y - impactY;
        const distSqr = dx * dx + dy * dy;
        if (distSqr <= radiusSqr + BOUNDARY_EPSILON) {
          splashHits.push({
            targetId: target.id,
            distanceM: Math.sqrt(distSqr),
            damage: splashDmg,
            stunSec: splashStun,
            silencedSec:
              silenceShriekersSec > 0 && target.isShrieker === true
                ? silenceShriekersSec
                : 0,
          });
        }
      }

      splashHits.sort((a, b) =>
        a.distanceM !== b.distanceM
          ? a.distanceM - b.distanceM
          : a.targetId - b.targetId,
      );
      silencedShriekerIds.sort((a, b) => a - b);
    }

    return {
      primaryTargetId: input.primaryTargetId,
      breaksAttackToken: true,
      primaryStunSec: DISRUPTOR_STUN_DURATION_SEC,
      exposesArmoredBack: input.primaryHasFrontArmor,
      triggeredPinShatter,
      shatterTier,
      consumedEmbeddedArrows: triggeredPinShatter ? embeddedCount : 0,
      primaryDamage: isFullShatter
        ? embeddedCount * PIN_SHATTER_DAMAGE_PER_ARROW
        : isMiniShatter
          ? MINI_SHATTER_DAMAGE
          : DISRUPTOR_BASE_DIRECT_DAMAGE,
      shatterRadiusM: activeRadiusM,
      splashHits,
      silencedShriekerIds,
      triggerJuiceHeavy: triggeredPinShatter,
    };
  };

  const resetCooldown = (): void => {
    cooldownRemainingSec = 0;
  };

  return {
    getState,
    unlock,
    isUnlocked: () => unlocked,
    canFire: isReady,
    tryFire,
    step,
    reduceCooldown,
    configureModifiers,
    resolveImpact,
    resetCooldown,
  };
}
