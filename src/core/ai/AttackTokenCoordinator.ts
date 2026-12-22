export const DEFAULT_MAX_ACTIVE_TOKENS = 2;
export const DEFAULT_GLOBAL_DIVE_COOLDOWN_SEC = 0.65;
export const DEFAULT_POST_RELEASE_LOCKOUT_SEC = 1.2;
export const TOKEN_GRANT_STAGGER_SEC = 0.45;
export const ANTI_STALL_MAX_IDLE_SEC = 0.9;

const BOUNDARY_EPSILON = 1e-9;

export interface AttackTokenCoordinatorOptions {
  maxActiveTokens?: number;
  globalDiveCooldownSec?: number;
  postReleaseLockoutSec?: number;
  grantStaggerSec?: number;
  antiStallIdleSec?: number;
}

export interface AttackTokenStepOptions {
  hasEligibleDivingCrow?: boolean;
  speedMultiplier?: number;
}

export interface AttackTokenState {
  readonly maxActiveTokens: number;
  readonly activeHolders: readonly number[];
  readonly availableTokens: number;
  readonly globalCooldownRemainingSec: number;
  readonly staggerCooldownRemainingSec: number;
}

export interface AttackTokenCoordinator {
  getState(): AttackTokenState;
  hasToken(crowId: number): boolean;
  canRequestToken(crowId: number): boolean;
  requestToken(crowId: number): boolean;
  releaseToken(crowId: number, applyLockout?: boolean): boolean;
  forceBreakToken(crowId: number, extraLockoutSec?: number): boolean;
  setMaxActiveTokens(maxTokens: number): void;
  step(dt: number, options?: AttackTokenStepOptions): AttackTokenState;
  reset(): void;
}

function assertTokenLimit(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 3) {
    throw new Error(
      `maxActiveTokens must be an integer in [1, 3], got ${value}.`,
    );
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

function assertPositiveFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number, got ${value}.`);
  }
  return value;
}

export function createAttackTokenCoordinator(
  options: AttackTokenCoordinatorOptions = {},
): AttackTokenCoordinator {
  let maxActiveTokens = assertTokenLimit(
    options.maxActiveTokens ?? DEFAULT_MAX_ACTIVE_TOKENS,
  );
  const globalDiveCooldownSec = assertNonNegativeFinite(
    options.globalDiveCooldownSec ?? DEFAULT_GLOBAL_DIVE_COOLDOWN_SEC,
    'globalDiveCooldownSec',
  );
  const postReleaseLockoutSec = assertNonNegativeFinite(
    options.postReleaseLockoutSec ?? DEFAULT_POST_RELEASE_LOCKOUT_SEC,
    'postReleaseLockoutSec',
  );
  const grantStaggerSec = assertNonNegativeFinite(
    options.grantStaggerSec ?? TOKEN_GRANT_STAGGER_SEC,
    'grantStaggerSec',
  );
  const antiStallIdleSec = assertPositiveFinite(
    options.antiStallIdleSec ?? ANTI_STALL_MAX_IDLE_SEC,
    'antiStallIdleSec',
  );

  const activeHolders = new Set<number>();
  const lockoutByCrow = new Map<number, number>();
  let globalCooldownRemainingSec = 0;
  let staggerCooldownRemainingSec = 0;
  let idleWithNoHoldersSec = 0;

  const isLockedOut = (crowId: number): boolean =>
    (lockoutByCrow.get(crowId) ?? 0) > BOUNDARY_EPSILON;

  const getState = (): AttackTokenState => {
    const cleanGlobal =
      globalCooldownRemainingSec <= BOUNDARY_EPSILON
        ? 0
        : globalCooldownRemainingSec;
    const cleanStagger =
      staggerCooldownRemainingSec <= BOUNDARY_EPSILON
        ? 0
        : staggerCooldownRemainingSec;
    const sorted = [...activeHolders].sort((a, b) => a - b);
    return {
      maxActiveTokens,
      activeHolders: sorted,
      availableTokens: Math.max(0, maxActiveTokens - activeHolders.size),
      globalCooldownRemainingSec: cleanGlobal,
      staggerCooldownRemainingSec: cleanStagger,
    };
  };

  const hasToken = (crowId: number): boolean => activeHolders.has(crowId);

  const canRequestToken = (crowId: number): boolean =>
    !activeHolders.has(crowId) &&
    activeHolders.size < maxActiveTokens &&
    globalCooldownRemainingSec <= BOUNDARY_EPSILON &&
    staggerCooldownRemainingSec <= BOUNDARY_EPSILON &&
    !isLockedOut(crowId);

  const requestToken = (crowId: number): boolean => {
    if (!canRequestToken(crowId)) return false;
    activeHolders.add(crowId);
    globalCooldownRemainingSec = globalDiveCooldownSec;
    if (maxActiveTokens >= 2 && grantStaggerSec > 0) {
      staggerCooldownRemainingSec = Math.max(
        staggerCooldownRemainingSec,
        grantStaggerSec,
      );
    }
    idleWithNoHoldersSec = 0;
    return true;
  };

  const releaseToken = (
    crowId: number,
    applyLockout: boolean = true,
  ): boolean => {
    if (!activeHolders.delete(crowId)) return false;
    if (applyLockout && postReleaseLockoutSec > 0) {
      lockoutByCrow.set(crowId, postReleaseLockoutSec);
    }
    return true;
  };

  const forceBreakToken = (
    crowId: number,
    extraLockoutSec: number = 0,
  ): boolean => {
    const extra = assertNonNegativeFinite(extraLockoutSec, 'extraLockoutSec');
    const hadToken = activeHolders.delete(crowId);
    const totalLockout = postReleaseLockoutSec + extra;
    if (totalLockout > 0) {
      const existing = lockoutByCrow.get(crowId) ?? 0;
      lockoutByCrow.set(crowId, Math.max(existing, totalLockout));
    }
    return hadToken;
  };

  const setMaxActiveTokens = (maxTokens: number): void => {
    maxActiveTokens = assertTokenLimit(maxTokens);
  };

  const step = (
    dt: number,
    stepOptions?: AttackTokenStepOptions,
  ): AttackTokenState => {
    const stepDt = assertPositiveFinite(dt, 'dt');

    if (globalCooldownRemainingSec > 0) {
      globalCooldownRemainingSec = Math.max(
        0,
        globalCooldownRemainingSec - stepDt,
      );
      if (globalCooldownRemainingSec <= BOUNDARY_EPSILON) {
        globalCooldownRemainingSec = 0;
      }
    }

    if (staggerCooldownRemainingSec > 0) {
      staggerCooldownRemainingSec = Math.max(
        0,
        staggerCooldownRemainingSec - stepDt,
      );
      if (staggerCooldownRemainingSec <= BOUNDARY_EPSILON) {
        staggerCooldownRemainingSec = 0;
      }
    }

    for (const [crowId, remaining] of lockoutByCrow.entries()) {
      const next = Math.max(0, remaining - stepDt);
      if (next <= BOUNDARY_EPSILON) {
        lockoutByCrow.delete(crowId);
      } else {
        lockoutByCrow.set(crowId, next);
      }
    }

    if (activeHolders.size === 0 && stepOptions?.hasEligibleDivingCrow) {
      const speedMult =
        stepOptions.speedMultiplier !== undefined &&
        Number.isFinite(stepOptions.speedMultiplier)
          ? Math.max(1, stepOptions.speedMultiplier)
          : 1;
      idleWithNoHoldersSec += stepDt * speedMult;
      if (idleWithNoHoldersSec >= antiStallIdleSec - BOUNDARY_EPSILON) {
        globalCooldownRemainingSec = 0;
        staggerCooldownRemainingSec = 0;
        lockoutByCrow.clear();
        idleWithNoHoldersSec = 0;
      }
    } else {
      idleWithNoHoldersSec = 0;
    }

    return getState();
  };

  const reset = (): void => {
    activeHolders.clear();
    lockoutByCrow.clear();
    globalCooldownRemainingSec = 0;
    staggerCooldownRemainingSec = 0;
    idleWithNoHoldersSec = 0;
  };

  return {
    getState,
    hasToken,
    canRequestToken,
    requestToken,
    releaseToken,
    forceBreakToken,
    setMaxActiveTokens,
    step,
    reset,
  };
}
