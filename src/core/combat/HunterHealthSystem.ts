export const DEFAULT_HUNTER_MAX_HP = 3;
export const DEFAULT_IFRAME_DURATION_SEC = 0.85;
export const DEATH_SKETCH_DURATION_SEC = 1.5;
export const INSTANT_RETRY_DELAY_SEC = 0.2;
export const LAST_BREATH_CRIT_BONUS = 0.25;

const BOUNDARY_EPSILON = 1e-9;

export type DefeatOutcome = 'none' | 'relic_stolen' | 'backflow_black_feather';

export interface HunterDamageResult {
  readonly applied: boolean;
  readonly absorbedByArmor: boolean;
  readonly damageTaken: number;
  readonly hpAfter: number;
  readonly armorAfter: number;
  readonly enteredLastBreath: boolean;
  readonly died: boolean;
  readonly defeatOutcome: DefeatOutcome;
}

export interface HunterHealthState {
  readonly hp: number;
  readonly maxHp: number;
  readonly armorCharges: number;
  readonly invulnerableRemainingSec: number;
  readonly isInvulnerable: boolean;
  readonly isLastBreath: boolean;
  readonly lastBreathCritBonus: number;
  readonly isDead: boolean;
  readonly deathSketchRemainingSec: number;
  readonly canInstantRetry: boolean;
  readonly consecutiveDefeats: number;
}

export interface HunterHealthOptions {
  maxHp?: number;
  initialArmorCharges?: number;
  iframeDurationSec?: number;
  initialConsecutiveDefeats?: number;
}

export interface HunterHealthSystem {
  getState(): HunterHealthState;
  takeDamage(amount: number): HunterDamageResult;
  heal(amount: number): number;
  addArmorCharges(count: number): number;
  crackArmor(count?: number): boolean;
  onNodeVictory(): void;
  step(dt: number): HunterHealthState;
  resetForRetry(options?: { armorCharges?: number }): void;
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

export function createHunterHealthSystem(
  options: HunterHealthOptions = {},
): HunterHealthSystem {
  const maxHp = assertPositiveInt(
    options.maxHp ?? DEFAULT_HUNTER_MAX_HP,
    'maxHp',
  );
  const iframeDurationSec = assertNonNegativeFinite(
    options.iframeDurationSec ?? DEFAULT_IFRAME_DURATION_SEC,
    'iframeDurationSec',
  );
  let armorCharges = assertNonNegativeInt(
    options.initialArmorCharges ?? 0,
    'initialArmorCharges',
  );
  let consecutiveDefeats = assertNonNegativeInt(
    options.initialConsecutiveDefeats ?? 0,
    'initialConsecutiveDefeats',
  );

  let hp = maxHp;
  let invulnerableRemainingSec = 0;
  let isDead = false;
  let deathSketchRemainingSec = 0;

  const getState = (): HunterHealthState => {
    const cleanInvuln =
      invulnerableRemainingSec <= BOUNDARY_EPSILON
        ? 0
        : invulnerableRemainingSec;
    const cleanSketch =
      deathSketchRemainingSec <= BOUNDARY_EPSILON ? 0 : deathSketchRemainingSec;
    const isLastBreath = !isDead && hp === 1;

    return {
      hp,
      maxHp,
      armorCharges,
      invulnerableRemainingSec: cleanInvuln,
      isInvulnerable: cleanInvuln > 0,
      isLastBreath,
      lastBreathCritBonus: isLastBreath ? LAST_BREATH_CRIT_BONUS : 0,
      isDead,
      deathSketchRemainingSec: cleanSketch,
      canInstantRetry: isDead && cleanSketch === 0,
      consecutiveDefeats,
    };
  };

  const takeDamage = (amount: number): HunterDamageResult => {
    const damage = assertPositiveInt(amount, 'amount');

    if (isDead || invulnerableRemainingSec > BOUNDARY_EPSILON) {
      return {
        applied: false,
        absorbedByArmor: false,
        damageTaken: 0,
        hpAfter: hp,
        armorAfter: armorCharges,
        enteredLastBreath: false,
        died: false,
        defeatOutcome: 'none',
      };
    }

    invulnerableRemainingSec = iframeDurationSec;

    if (armorCharges > 0) {
      armorCharges -= 1;
      return {
        applied: true,
        absorbedByArmor: true,
        damageTaken: 0,
        hpAfter: hp,
        armorAfter: armorCharges,
        enteredLastBreath: false,
        died: false,
        defeatOutcome: 'none',
      };
    }

    const prevHp = hp;
    hp = Math.max(0, hp - damage);
    const damageTaken = prevHp - hp;
    const died = hp === 0;
    const enteredLastBreath = hp === 1 && prevHp > 1;
    let defeatOutcome: DefeatOutcome = 'none';

    if (died) {
      isDead = true;
      deathSketchRemainingSec = DEATH_SKETCH_DURATION_SEC;
      consecutiveDefeats += 1;
      defeatOutcome =
        consecutiveDefeats === 1 ? 'relic_stolen' : 'backflow_black_feather';
    }

    return {
      applied: true,
      absorbedByArmor: false,
      damageTaken,
      hpAfter: hp,
      armorAfter: armorCharges,
      enteredLastBreath,
      died,
      defeatOutcome,
    };
  };

  const heal = (amount: number): number => {
    const healAmount = assertPositiveInt(amount, 'amount');
    if (isDead) return 0;

    const before = hp;
    hp = Math.min(maxHp, hp + healAmount);
    return hp - before;
  };

  const addArmorCharges = (count: number): number => {
    const added = assertPositiveInt(count, 'count');
    armorCharges += added;
    return armorCharges;
  };

  const crackArmor = (count = 1): boolean => {
    const amount = assertPositiveInt(count, 'count');
    if (armorCharges <= 0) return false;
    armorCharges = Math.max(0, armorCharges - amount);
    return true;
  };

  const onNodeVictory = (): void => {
    consecutiveDefeats = 0;
  };

  const step = (dt: number): HunterHealthState => {
    const stepDt = assertPositiveFinite(dt, 'dt');

    if (invulnerableRemainingSec > 0) {
      invulnerableRemainingSec = Math.max(0, invulnerableRemainingSec - stepDt);
      if (invulnerableRemainingSec <= BOUNDARY_EPSILON) {
        invulnerableRemainingSec = 0;
      }
    }

    if (isDead && deathSketchRemainingSec > 0) {
      deathSketchRemainingSec = Math.max(0, deathSketchRemainingSec - stepDt);
      if (deathSketchRemainingSec <= BOUNDARY_EPSILON) {
        deathSketchRemainingSec = 0;
      }
    }

    return getState();
  };

  const resetForRetry = (retryOptions?: { armorCharges?: number }): void => {
    hp = maxHp;
    isDead = false;
    deathSketchRemainingSec = 0;
    invulnerableRemainingSec = 0;
    if (retryOptions?.armorCharges !== undefined) {
      armorCharges = assertNonNegativeInt(
        retryOptions.armorCharges,
        'armorCharges',
      );
    }
  };

  return {
    getState,
    takeDamage,
    heal,
    addArmorCharges,
    crackArmor,
    onNodeVictory,
    step,
    resetForRetry,
  };
}
