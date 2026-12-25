import {
  type CrowId,
  type CrowProfile,
  type CrowsConfig,
  parseCrowsConfig,
} from '../schemas/gameDataSchemas';

const BOUNDARY_EPSILON = 1e-9;
const FEINT_RETREAT_DURATION_SEC = 0.6;
const FEINT_TRIGGER_PROGRESS = 0.55;
const DEFAULT_DIVE_DURATION_SEC = 1.6;

export type CrowAiState =
  | 'orbit'
  | 'telegraph'
  | 'diving'
  | 'feint_retreat'
  | 'stunned'
  | 'silenced'
  | 'dead';

export type CrowDeathCause = 'normal' | 'pin_shatter' | 'parry' | 'hazard';

export interface CrowInstance {
  readonly id: number;
  readonly archetypeId: CrowId;
  readonly hp: number;
  readonly maxHp: number;
  readonly frontArmorIntact: boolean;
  readonly aiState: CrowAiState;
  readonly stateRemainingSec: number;
  readonly x: number;
  readonly y: number;
  readonly facingX: 1 | -1;
  readonly diveProgress: number;
  readonly timeToImpactSec: number;
  readonly hasAttackToken: boolean;
}

export interface CrowDamageOutcome {
  readonly died: boolean;
  readonly armorBroken: boolean;
  readonly spawnedMiniCount: number;
  readonly hpAfter: number;
}

export interface SpawnCrowParams {
  id: number;
  archetypeId: CrowId;
  x: number;
  y: number;
  facingX?: 1 | -1;
}

export interface ApplyDamageOptions {
  cause?: CrowDeathCause;
  breaksFrontArmor?: boolean;
}

export interface StepCrowOptions {
  speedMultiplier?: number;
  diveDurationSec?: number;
  triggerFeint?: boolean;
}

export interface CrowArchetypeSystem {
  getProfile(id: CrowId): CrowProfile;
  getAllProfiles(): readonly CrowProfile[];
  spawnCrow(params: SpawnCrowParams): CrowInstance;
  getCrow(id: number): CrowInstance | null;
  getActiveCrows(): readonly CrowInstance[];
  applyDamage(
    id: number,
    damage: number,
    options?: ApplyDamageOptions,
  ): CrowDamageOutcome | null;
  applyStun(id: number, durationSec: number): boolean;
  applySilence(id: number, durationSec: number): boolean;
  beginDive(id: number, telegraphDurationSec: number): boolean;
  staggerDive(
    id: number,
    retreatProgress: number,
    diveDurationSec?: number,
  ): boolean;
  stepCrow(
    id: number,
    dt: number,
    options?: StepCrowOptions,
  ): CrowInstance | null;
  removeCrow(id: number): void;
  reset(): void;
}

interface MutableCrow {
  id: number;
  archetypeId: CrowId;
  hp: number;
  maxHp: number;
  frontArmorIntact: boolean;
  aiState: CrowAiState;
  stateRemainingSec: number;
  x: number;
  y: number;
  facingX: 1 | -1;
  diveProgress: number;
  timeToImpactSec: number;
  hasAttackToken: boolean;
}

function freezeCrow(crow: MutableCrow): CrowInstance {
  return Object.freeze({ ...crow });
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

export function createCrowArchetypeSystem(
  config: CrowsConfig,
): CrowArchetypeSystem {
  const validated = parseCrowsConfig(config);
  const profilesById = new Map<CrowId, CrowProfile>();
  for (const profile of validated.crows) {
    profilesById.set(profile.id, Object.freeze({ ...profile }));
  }

  const allProfiles: readonly CrowProfile[] = Object.freeze(
    [...profilesById.values()],
  );
  const crows = new Map<number, MutableCrow>();

  const getProfile = (id: CrowId): CrowProfile => {
    const profile = profilesById.get(id);
    if (!profile) {
      throw new Error(`Unknown crow archetype: "${id}".`);
    }
    return profile;
  };

  const spawnCrow = (params: SpawnCrowParams): CrowInstance => {
    const profile = getProfile(params.archetypeId);
    const instance: MutableCrow = {
      id: params.id,
      archetypeId: params.archetypeId,
      hp: profile.maxHp,
      maxHp: profile.maxHp,
      frontArmorIntact: profile.hasFrontArmor,
      aiState: 'orbit',
      stateRemainingSec: 0,
      x: params.x,
      y: params.y,
      facingX: params.facingX ?? -1,
      diveProgress: 0,
      timeToImpactSec: Number.POSITIVE_INFINITY,
      hasAttackToken: false,
    };
    crows.set(params.id, instance);
    return freezeCrow(instance);
  };

  const getCrow = (id: number): CrowInstance | null => {
    const crow = crows.get(id);
    return crow ? freezeCrow(crow) : null;
  };

  const getActiveCrows = (): readonly CrowInstance[] => {
    const active: CrowInstance[] = [];
    for (const crow of crows.values()) {
      if (crow.aiState !== 'dead') {
        active.push(freezeCrow(crow));
      }
    }
    active.sort((a, b) => a.id - b.id);
    return active;
  };

  const applyDamage = (
    id: number,
    damage: number,
    options: ApplyDamageOptions = {},
  ): CrowDamageOutcome | null => {
    const dmg = assertNonNegativeFinite(damage, 'damage');
    const crow = crows.get(id);
    if (!crow || crow.aiState === 'dead') return null;

    const profile = getProfile(crow.archetypeId);
    let armorBroken = false;
    if (options.breaksFrontArmor === true && crow.frontArmorIntact) {
      crow.frontArmorIntact = false;
      armorBroken = true;
    }

    crow.hp = Math.max(0, crow.hp - dmg);
    const died = crow.hp <= BOUNDARY_EPSILON;
    let spawnedMiniCount = 0;

    if (died) {
      crow.hp = 0;
      crow.aiState = 'dead';
      crow.stateRemainingSec = 0;
      crow.hasAttackToken = false;
      crow.timeToImpactSec = Number.POSITIVE_INFINITY;

      const cause = options.cause ?? 'normal';
      if (cause === 'normal' && profile.spawnsMiniOnNormalDeath > 0) {
        spawnedMiniCount = profile.spawnsMiniOnNormalDeath;
      }
    }

    return {
      died,
      armorBroken,
      spawnedMiniCount,
      hpAfter: crow.hp,
    };
  };

  const applyStun = (id: number, durationSec: number): boolean => {
    const duration = assertPositiveFinite(durationSec, 'durationSec');
    const crow = crows.get(id);
    if (!crow || crow.aiState === 'dead') return false;

    crow.aiState = 'stunned';
    crow.stateRemainingSec = duration;
    crow.hasAttackToken = false;
    crow.diveProgress = 0;
    crow.timeToImpactSec = Number.POSITIVE_INFINITY;
    return true;
  };

  const applySilence = (id: number, durationSec: number): boolean => {
    const duration = assertPositiveFinite(durationSec, 'durationSec');
    const crow = crows.get(id);
    if (!crow || crow.aiState === 'dead') return false;
    if (crow.archetypeId !== 'shrieker') return false;

    crow.aiState = 'silenced';
    crow.stateRemainingSec = duration;
    crow.hasAttackToken = false;
    crow.timeToImpactSec = Number.POSITIVE_INFINITY;
    return true;
  };

  const beginDive = (id: number, telegraphDurationSec: number): boolean => {
    const duration = assertNonNegativeFinite(
      telegraphDurationSec,
      'telegraphDurationSec',
    );
    const crow = crows.get(id);
    if (!crow || crow.aiState !== 'orbit') return false;

    crow.hasAttackToken = true;
    crow.diveProgress = 0;
    if (duration <= BOUNDARY_EPSILON) {
      crow.aiState = 'diving';
      crow.stateRemainingSec = 0;
    } else {
      crow.aiState = 'telegraph';
      crow.stateRemainingSec = duration;
    }
    return true;
  };

  const staggerDive = (
    id: number,
    retreatProgress: number,
    diveDurationSec?: number,
  ): boolean => {
    const retreat = assertNonNegativeFinite(retreatProgress, 'retreatProgress');
    const duration =
      diveDurationSec !== undefined
        ? assertPositiveFinite(diveDurationSec, 'diveDurationSec')
        : DEFAULT_DIVE_DURATION_SEC;
    const crow = crows.get(id);
    if (!crow || crow.aiState !== 'diving') return false;

    const profile = getProfile(crow.archetypeId);
    crow.diveProgress = Math.max(0, crow.diveProgress - retreat);
    crow.timeToImpactSec = Math.max(
      0,
      (1 - crow.diveProgress) * (duration / profile.tokenSpeedMultiplier),
    );
    return true;
  };

  const stepCrow = (
    id: number,
    dt: number,
    options: StepCrowOptions = {},
  ): CrowInstance | null => {
    const stepDt = assertPositiveFinite(dt, 'dt');
    const crow = crows.get(id);
    if (!crow) return null;
    if (crow.aiState === 'dead') return freezeCrow(crow);

    const profile = getProfile(crow.archetypeId);

    if (
      crow.aiState === 'stunned' ||
      crow.aiState === 'silenced' ||
      crow.aiState === 'feint_retreat'
    ) {
      crow.stateRemainingSec = Math.max(0, crow.stateRemainingSec - stepDt);
      if (crow.stateRemainingSec <= BOUNDARY_EPSILON) {
        crow.stateRemainingSec = 0;
        crow.aiState = 'orbit';
      }
      return freezeCrow(crow);
    }

    if (crow.aiState === 'telegraph') {
      crow.stateRemainingSec = Math.max(0, crow.stateRemainingSec - stepDt);
      if (crow.stateRemainingSec <= BOUNDARY_EPSILON) {
        crow.stateRemainingSec = 0;
        crow.aiState = 'diving';
        crow.diveProgress = 0;
      }
      return freezeCrow(crow);
    }

    if (crow.aiState === 'diving') {
      const speedMult = assertPositiveFinite(
        options.speedMultiplier ?? 1,
        'speedMultiplier',
      );
      const diveDurationSec = assertPositiveFinite(
        options.diveDurationSec ?? DEFAULT_DIVE_DURATION_SEC,
        'diveDurationSec',
      );
      const effectiveSpeed = profile.tokenSpeedMultiplier * speedMult;

      crow.diveProgress = Math.min(
        1,
        crow.diveProgress + (stepDt * effectiveSpeed) / diveDurationSec,
      );

      if (
        options.triggerFeint === true &&
        profile.canFeint &&
        crow.diveProgress >= FEINT_TRIGGER_PROGRESS
      ) {
        crow.aiState = 'feint_retreat';
        crow.stateRemainingSec = FEINT_RETREAT_DURATION_SEC;
        crow.hasAttackToken = false;
        crow.diveProgress = 0;
        crow.timeToImpactSec = Number.POSITIVE_INFINITY;
      } else {
        crow.timeToImpactSec = Math.max(
          0,
          (1 - crow.diveProgress) * (diveDurationSec / effectiveSpeed),
        );
      }
      return freezeCrow(crow);
    }

    return freezeCrow(crow);
  };

  const removeCrow = (id: number): void => {
    crows.delete(id);
  };

  const reset = (): void => {
    crows.clear();
  };

  return {
    getProfile,
    getAllProfiles: () => allProfiles,
    spawnCrow,
    getCrow,
    getActiveCrows,
    applyDamage,
    applyStun,
    applySilence,
    beginDive,
    staggerDive,
    stepCrow,
    removeCrow,
    reset,
  };
}
