import type { Vec2 } from '../../ballistics/BallisticsEngine';
import {
  type CubicBezierCurve,
  createDiveCurve,
  sampleCubicBezier,
} from '../BezierFlightPath';

export const BLIND_BELL_MAX_HP = 420;
export const BLIND_BELL_PHASE2_HP_RATIO = 0.5;
export const BLIND_BELL_UNDEAFENED_DAMAGE_MULT = 0.35;
export const BLIND_BELL_PHASE1_DRAW_ALERT_RATIO = 0.7;
export const BLIND_BELL_PHASE2_DRAW_ALERT_RATIO = 0.6;
export const BLIND_BELL_SOUND_DRAW_THRESHOLD = BLIND_BELL_PHASE1_DRAW_ALERT_RATIO;
export const BLIND_BELL_DEAFENED_DURATION_SEC = 3.2;
export const BLIND_BELL_DEAFENED_DAMAGE_MULT = 2.0;
export const BLIND_BELL_DEAFENED_BURST_CAP = 120;
export const BLIND_BELL_PHASE_TRANSITION_SEC = 1.8;
export const BLIND_BELL_STUN_BREAK_RECOVER_SEC = 0.85;
export const BLIND_BELL_DOUBLE_DIVE_GAP_SEC = 0.72;
export const BLIND_BELL_DOUBLE_DIVE_PARRY_STAGGER_SEC = 1.6;
export const BLIND_BELL_PHASE2_SUMMON_COOLDOWN_SEC = 14.0;
export const BLIND_BELL_BODY_RADIUS = 1.45;
export const BLIND_BELL_BELL_RADIUS = 0.78;
export const BLIND_BELL_PIVOT_OFFSET_Y = -0.58;
export const BLIND_BELL_PENDULUM_LENGTH = 0.78;
export const BLIND_BELL_BELL_OFFSET_Y =
  BLIND_BELL_PIVOT_OFFSET_Y - BLIND_BELL_PENDULUM_LENGTH;
export const BLIND_BELL_PHASE2_MINION_COUNT = 2;
export const BLIND_BELL_PHASE2_MAX_MINIONS = 4;
export const BLIND_BELL_TOLL_INTERVAL_SEC = 4.5;
export const BLIND_BELL_PHASE2_TOLL_INTERVAL_SEC = 3.8;
export const BLIND_BELL_PHASE1_ANTISTALL_SEC = 10.5;
export const BLIND_BELL_SOUND_LOCK_SEC = 0.72;
export const BLIND_BELL_DIVE_DURATION_SEC = 0.75;
export const BLIND_BELL_PHASE2_DIVE_SPEED = 1.15;
export const BLIND_BELL_DAMAGE_TO_HUNTER = 1;

const BOUNDARY_EPSILON = 1e-9;

export type BlindBellAiState =
  | 'inactive'
  | 'searching'
  | 'bell_tolling'
  | 'sound_lock'
  | 'lightning_dive'
  | 'recovering'
  | 'deafened'
  | 'parry_staggered'
  | 'phase_transition'
  | 'dead';

export type BlindBellSoundSource = 'draw_creak' | 'shot' | 'chain_dive';

export interface BlindBellSnapshot {
  readonly bossId: 'blind_bell';
  readonly active: boolean;
  readonly state: BlindBellAiState;
  readonly phase: 1 | 2;
  readonly hp: number;
  readonly maxHp: number;
  readonly hpRatio: number;
  readonly x: number;
  readonly y: number;
  readonly facingX: 1 | -1;
  readonly bodyRadius: number;
  readonly bellX: number;
  readonly bellY: number;
  readonly bellRadius: number;
  readonly bellSwayRad: number;
  readonly isDeafened: boolean;
  readonly deafenedRemainingSec: number;
  readonly deafenedDamageCapRatio: number;
  readonly isPhaseTransition: boolean;
  readonly isParryStaggered: boolean;
  readonly diveStep: 0 | 1 | 2;
  readonly isDoubleDiveChain: boolean;
  readonly damageMultiplier: number;
  readonly soundLockTarget: Readonly<Vec2> | null;
  readonly soundLockRemainingSec: number;
  readonly timeToImpactSec: number;
  readonly diveProgress: number;
  readonly remainingDivesInChain: number;
}

export interface BlindBellStepEvents {
  readonly tolledBell: boolean;
  readonly summonMinionCount: number;
  readonly triggeredChainLock: boolean;
  readonly struckHunter: boolean;
  readonly damageToHunter: number;
}

export interface BlindBellDamageOptions {
  readonly isParry?: boolean;
}

export interface BlindBellDamageResult {
  readonly applied: boolean;
  readonly effectiveDamage: number;
  readonly hpAfter: number;
  readonly wasDeafened: boolean;
  readonly enteredPhase2: boolean;
  readonly stunBreakTriggered: boolean;
  readonly died: boolean;
}

export interface BlindBellOptions {
  anchorX?: number;
  anchorY?: number;
  facingX?: 1 | -1;
  maxHp?: number;
}

export interface BlindBellBoss {
  spawn(): BlindBellSnapshot;
  getSnapshot(): BlindBellSnapshot;
  notifySoundEvent(
    targetX: number,
    targetY: number,
    source: BlindBellSoundSource,
  ): boolean;
  triggerBellDeafen(): boolean;
  onParried(hunterOrigin?: Readonly<Vec2>): boolean;
  applyDamage(
    rawDamage: number,
    options?: BlindBellDamageOptions,
  ): BlindBellDamageResult;
  step(dt: number, hunterOrigin: Readonly<Vec2>): BlindBellStepEvents;
  reset(): void;
}

export function createBlindBellBoss(
  options: BlindBellOptions = {},
): BlindBellBoss {
  const anchorX = options.anchorX ?? 5.6;
  const anchorY = options.anchorY ?? 3.25;
  const defaultFacingX: 1 | -1 = options.facingX ?? -1;
  const maxHp =
    options.maxHp !== undefined && Number.isFinite(options.maxHp) && options.maxHp > 0
      ? options.maxHp
      : BLIND_BELL_MAX_HP;

  let state: BlindBellAiState = 'inactive';
  let phase: 1 | 2 = 1;
  let hp = maxHp;
  let x = anchorX;
  let y = anchorY;
  let facingX: 1 | -1 = defaultFacingX;
  let searchPhaseRad = 0;
  let bellSwayRad = 0;
  let tollCooldownSec = 2.2;
  let stateTimerSec = 0;
  let deafenedRemainingSec = 0;
  let damageTakenThisDeafen = 0;
  let parryStaggerRemainingSec = 0;
  let phase2SummonCooldownSec = BLIND_BELL_PHASE2_SUMMON_COOLDOWN_SEC;
  let phase1SilentElapsedSec = 0;
  let soundLockTarget: Vec2 | null = null;
  let reboundTarget: Vec2 | null = null;
  let diveCurve: CubicBezierCurve | null = null;
  let diveProgress = 0;
  let diveStep: 0 | 1 | 2 = 0;
  let maxDiveSteps: 1 | 2 = 1;
  let isDoubleDiveChain = false;
  let remainingDivesInChain = 0;

  const computeBellPosition = (): Vec2 => ({
    x: x + Math.sin(bellSwayRad) * BLIND_BELL_PENDULUM_LENGTH,
    y:
      y +
      BLIND_BELL_PIVOT_OFFSET_Y -
      Math.cos(bellSwayRad) * BLIND_BELL_PENDULUM_LENGTH,
  });

  const getSnapshot = (): BlindBellSnapshot => {
    const bell = computeBellPosition();
    const isDeafened = state === 'deafened';
    const isPhaseTransition = state === 'phase_transition';
    const isParryStaggered = state === 'parry_staggered';
    const exposedDiveStep: 0 | 1 | 2 =
      state === 'lightning_dive' || (state === 'sound_lock' && isDoubleDiveChain)
        ? diveStep
        : 0;
    const diveSpeed = phase === 2 ? BLIND_BELL_PHASE2_DIVE_SPEED : 1.0;
    const timeToImpactSec =
      state === 'lightning_dive'
        ? Math.max(
            0,
            ((1 - diveProgress) * BLIND_BELL_DIVE_DURATION_SEC) / diveSpeed,
          )
        : 0;

    return Object.freeze({
      bossId: 'blind_bell',
      active: state !== 'inactive' && state !== 'dead',
      state,
      phase,
      hp,
      maxHp,
      hpRatio: maxHp > 0 ? hp / maxHp : 0,
      x,
      y,
      facingX,
      bodyRadius: BLIND_BELL_BODY_RADIUS,
      bellX: bell.x,
      bellY: bell.y,
      bellRadius: BLIND_BELL_BELL_RADIUS,
      bellSwayRad,
      isDeafened,
      deafenedRemainingSec,
      deafenedDamageCapRatio: isDeafened
        ? Math.max(
            0,
            Math.min(1, damageTakenThisDeafen / BLIND_BELL_DEAFENED_BURST_CAP),
          )
        : 0,
      isPhaseTransition,
      isParryStaggered,
      diveStep: exposedDiveStep,
      isDoubleDiveChain:
        (state === 'sound_lock' || state === 'lightning_dive') && isDoubleDiveChain,
      damageMultiplier: isDeafened
        ? BLIND_BELL_DEAFENED_DAMAGE_MULT
        : isPhaseTransition
          ? 0
          : isParryStaggered
            ? 1.0
            : BLIND_BELL_UNDEAFENED_DAMAGE_MULT,
      soundLockTarget: soundLockTarget
        ? Object.freeze({ x: soundLockTarget.x, y: soundLockTarget.y })
        : null,
      soundLockRemainingSec: state === 'sound_lock' ? stateTimerSec : 0,
      timeToImpactSec,
      diveProgress,
      remainingDivesInChain,
    });
  };

  const spawn = (): BlindBellSnapshot => {
    state = 'searching';
    phase = 1;
    hp = maxHp;
    x = anchorX;
    y = anchorY;
    facingX = defaultFacingX;
    searchPhaseRad = 0;
    bellSwayRad = 0;
    tollCooldownSec = 1.4;
    stateTimerSec = 0;
    deafenedRemainingSec = 0;
    damageTakenThisDeafen = 0;
    parryStaggerRemainingSec = 0;
    phase2SummonCooldownSec = BLIND_BELL_PHASE2_SUMMON_COOLDOWN_SEC;
    phase1SilentElapsedSec = 0;
    soundLockTarget = null;
    reboundTarget = null;
    diveCurve = null;
    diveProgress = 0;
    diveStep = 0;
    maxDiveSteps = 1;
    isDoubleDiveChain = false;
    remainingDivesInChain = 0;
    return getSnapshot();
  };

  const lockOntoSound = (
    targetX: number,
    targetY: number,
    chainCount: number,
    nextDiveStep: 1 | 2 = 1,
    gapSec?: number,
  ): void => {
    phase1SilentElapsedSec = 0;
    state = 'sound_lock';
    soundLockTarget = { x: targetX, y: targetY };
    diveStep = nextDiveStep;
    isDoubleDiveChain = nextDiveStep === 2;
    stateTimerSec =
      gapSec !== undefined
        ? gapSec
        : phase === 2
          ? BLIND_BELL_SOUND_LOCK_SEC * 0.82
          : BLIND_BELL_SOUND_LOCK_SEC;
    remainingDivesInChain = chainCount;
    diveCurve = null;
    diveProgress = 0;
    facingX = targetX >= x ? 1 : -1;
  };

  const notifySoundEvent = (
    targetX: number,
    targetY: number,
    source: BlindBellSoundSource,
  ): boolean => {
    if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) return false;
    // Blind Bell only reacts to sound while actively scanning/searching (never while deafened/diving/staggered/dead)
    if (state !== 'searching' && state !== 'bell_tolling') {
      return false;
    }
    maxDiveSteps = phase === 2 ? 2 : 1;
    reboundTarget = null;
    lockOntoSound(targetX, targetY, maxDiveSteps, 1);
    if (source === 'shot') {
      // Loud bow release locks slightly faster than quiet bowstring creak
      stateTimerSec *= 0.88;
    }
    return true;
  };

  const triggerBellDeafen = (): boolean => {
    if (
      state === 'inactive' ||
      state === 'dead' ||
      state === 'phase_transition' ||
      state === 'deafened'
    ) {
      return false;
    }
    state = 'deafened';
    deafenedRemainingSec = BLIND_BELL_DEAFENED_DURATION_SEC;
    damageTakenThisDeafen = 0;
    parryStaggerRemainingSec = 0;
    phase1SilentElapsedSec = 0;
    stateTimerSec = BLIND_BELL_DEAFENED_DURATION_SEC;
    soundLockTarget = null;
    reboundTarget = null;
    diveCurve = null;
    diveProgress = 0;
    diveStep = 0;
    maxDiveSteps = 1;
    isDoubleDiveChain = false;
    remainingDivesInChain = 0;
    return true;
  };

  const onParried = (hunterOrigin?: Readonly<Vec2>): boolean => {
    if (state !== 'lightning_dive') return false;
    const targetX = hunterOrigin?.x ?? soundLockTarget?.x ?? 0;
    const targetY = hunterOrigin?.y ?? soundLockTarget?.y ?? 2.5;

    if (phase === 2 && maxDiveSteps === 2 && diveStep === 1) {
      // Phase 2 Double-Dive chain: glide cleanly to opposite side during 0.72s telegraph (no instant teleport!)
      const reboundSide: 1 | -1 = x >= targetX ? -1 : 1;
      const clampedReboundX = Math.max(
        -8.2,
        Math.min(8.2, targetX + reboundSide * 5.2),
      );
      reboundTarget = { x: clampedReboundX, y: anchorY };
      lockOntoSound(targetX, targetY, 1, 2, BLIND_BELL_DOUBLE_DIVE_GAP_SEC);
      return true;
    }

    if (phase === 2 && diveStep === 2) {
      // Both dives parried -> open parry_staggered punish window (1.0x damage without resetting deafen cap)
      state = 'parry_staggered';
      parryStaggerRemainingSec = BLIND_BELL_DOUBLE_DIVE_PARRY_STAGGER_SEC;
      stateTimerSec = BLIND_BELL_DOUBLE_DIVE_PARRY_STAGGER_SEC;
      diveCurve = null;
      diveProgress = 0;
      diveStep = 0;
      maxDiveSteps = 1;
      isDoubleDiveChain = false;
      remainingDivesInChain = 0;
      soundLockTarget = null;
      reboundTarget = null;
      return true;
    }

    state = 'recovering';
    stateTimerSec = 1.05;
    diveCurve = null;
    diveProgress = 0;
    diveStep = 0;
    maxDiveSteps = 1;
    isDoubleDiveChain = false;
    remainingDivesInChain = 0;
    soundLockTarget = null;
    reboundTarget = null;
    return true;
  };

  const applyDamage = (
    rawDamage: number,
    damageOptions?: BlindBellDamageOptions,
  ): BlindBellDamageResult => {
    if (
      state === 'inactive' ||
      state === 'dead' ||
      state === 'phase_transition' ||
      !Number.isFinite(rawDamage) ||
      rawDamage <= 0
    ) {
      return {
        applied: false,
        effectiveDamage: 0,
        hpAfter: hp,
        wasDeafened: state === 'deafened',
        enteredPhase2: false,
        stunBreakTriggered: false,
        died: state === 'dead',
      };
    }

    const wasDeafened = state === 'deafened';
    const isParryStaggered = state === 'parry_staggered';
    const isParry = Boolean(damageOptions?.isParry);
    const mult = wasDeafened
      ? BLIND_BELL_DEAFENED_DAMAGE_MULT
      : isParry || isParryStaggered
        ? 1.0
        : BLIND_BELL_UNDEAFENED_DAMAGE_MULT;
    let candidateDamage = rawDamage * mult;

    if (wasDeafened) {
      const remainingCap = Math.max(
        0,
        BLIND_BELL_DEAFENED_BURST_CAP - damageTakenThisDeafen,
      );
      candidateDamage = Math.min(candidateDamage, remainingCap);
    }

    let effectiveDamage = candidateDamage;
    let enteredPhase2 = false;
    let stunBreakTriggered = false;

    const phase2Floor =
      maxHp > 1 ? Math.ceil(maxHp * BLIND_BELL_PHASE2_HP_RATIO) : 0;
    if (phase === 1 && hp - candidateDamage <= phase2Floor + BOUNDARY_EPSILON) {
      effectiveDamage = Math.max(0, hp - phase2Floor);
      hp = phase2Floor;
      phase = 2;
      enteredPhase2 = true;
      state = 'phase_transition';
      stateTimerSec = BLIND_BELL_PHASE_TRANSITION_SEC;
      deafenedRemainingSec = 0;
      damageTakenThisDeafen = 0;
      parryStaggerRemainingSec = 0;
      phase1SilentElapsedSec = 0;
      phase2SummonCooldownSec = 0.45;
      soundLockTarget = null;
      reboundTarget = null;
      diveCurve = null;
      diveProgress = 0;
      diveStep = 0;
      maxDiveSteps = 1;
      isDoubleDiveChain = false;
      remainingDivesInChain = 0;
      tollCooldownSec = Math.min(tollCooldownSec, 0.45);
    } else {
      hp = Math.max(0, hp - effectiveDamage);
    }

    const died = hp <= BOUNDARY_EPSILON;
    if (died) {
      hp = 0;
      state = 'dead';
      diveCurve = null;
      soundLockTarget = null;
      reboundTarget = null;
      diveStep = 0;
      maxDiveSteps = 1;
      isDoubleDiveChain = false;
      remainingDivesInChain = 0;
      deafenedRemainingSec = 0;
      damageTakenThisDeafen = 0;
      parryStaggerRemainingSec = 0;
    } else if (wasDeafened && !enteredPhase2) {
      damageTakenThisDeafen += effectiveDamage;
      if (damageTakenThisDeafen >= BLIND_BELL_DEAFENED_BURST_CAP - BOUNDARY_EPSILON) {
        stunBreakTriggered = true;
        deafenedRemainingSec = 0;
        damageTakenThisDeafen = 0;
        state = 'recovering';
        stateTimerSec = BLIND_BELL_STUN_BREAK_RECOVER_SEC;
      }
    }

    return {
      applied: true,
      effectiveDamage,
      hpAfter: hp,
      wasDeafened,
      enteredPhase2,
      stunBreakTriggered,
      died,
    };
  };

  const step = (dt: number, hunterOrigin: Readonly<Vec2>): BlindBellStepEvents => {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    let tolledBell = false;
    let summonMinionCount = 0;
    let triggeredChainLock = false;
    let struckHunter = false;
    let damageToHunter = 0;

    if (state === 'inactive' || state === 'dead' || safeDt <= 0) {
      return {
        tolledBell,
        summonMinionCount,
        triggeredChainLock,
        struckHunter,
        damageToHunter,
      };
    }

    if (phase === 2 && state !== 'phase_transition') {
      phase2SummonCooldownSec = Math.max(0, phase2SummonCooldownSec - safeDt);
    }

    searchPhaseRad += safeDt * (phase === 2 ? 1.15 : 0.85);
    bellSwayRad =
      state === 'deafened'
        ? Math.sin(searchPhaseRad * 18) * 0.48
        : state === 'parry_staggered'
          ? Math.sin(searchPhaseRad * 12) * 0.32
          : state === 'bell_tolling'
            ? Math.sin(searchPhaseRad * 10) * 0.36
            : Math.sin(searchPhaseRad * 2.2) * 0.14;

    switch (state) {
      case 'searching': {
        if (phase === 1) {
          phase1SilentElapsedSec += safeDt;
          if (
            phase1SilentElapsedSec >=
            BLIND_BELL_PHASE1_ANTISTALL_SEC - BOUNDARY_EPSILON
          ) {
            phase1SilentElapsedSec = 0;
            maxDiveSteps = 1;
            reboundTarget = null;
            lockOntoSound(hunterOrigin.x, hunterOrigin.y, 1, 1);
            break;
          }
        } else {
          phase1SilentElapsedSec = 0;
        }
        const targetX = anchorX + Math.cos(searchPhaseRad) * 2.4;
        const targetY = anchorY + Math.sin(searchPhaseRad * 1.3) * 0.55;
        const blend = 1 - Math.exp(-3.4 * safeDt);
        x += (targetX - x) * blend;
        y += (targetY - y) * blend;
        facingX = hunterOrigin.x >= x ? 1 : -1;

        tollCooldownSec -= safeDt;
        const summonReady =
          phase === 2 && phase2SummonCooldownSec <= BOUNDARY_EPSILON;
        if (tollCooldownSec <= BOUNDARY_EPSILON || summonReady) {
          state = 'bell_tolling';
          stateTimerSec = 0.85;
          tolledBell = true;
          if (summonReady) {
            summonMinionCount = BLIND_BELL_PHASE2_MINION_COUNT;
            phase2SummonCooldownSec = BLIND_BELL_PHASE2_SUMMON_COOLDOWN_SEC;
          } else {
            summonMinionCount = 0;
          }
          tollCooldownSec =
            phase === 2
              ? BLIND_BELL_PHASE2_TOLL_INTERVAL_SEC
              : BLIND_BELL_TOLL_INTERVAL_SEC;
        }
        break;
      }

      case 'bell_tolling': {
        if (phase === 1) {
          phase1SilentElapsedSec += safeDt;
          if (
            phase1SilentElapsedSec >=
            BLIND_BELL_PHASE1_ANTISTALL_SEC - BOUNDARY_EPSILON
          ) {
            phase1SilentElapsedSec = 0;
            maxDiveSteps = 1;
            reboundTarget = null;
            lockOntoSound(hunterOrigin.x, hunterOrigin.y, 1, 1);
            break;
          }
        } else {
          phase1SilentElapsedSec = 0;
        }
        stateTimerSec = Math.max(0, stateTimerSec - safeDt);
        if (stateTimerSec <= BOUNDARY_EPSILON) {
          state = 'searching';
        }
        break;
      }

      case 'sound_lock': {
        if (reboundTarget) {
          const blend = 1 - Math.exp(-5.0 * safeDt);
          x += (reboundTarget.x - x) * blend;
          y += (reboundTarget.y - y) * blend;
          if (soundLockTarget) {
            facingX = soundLockTarget.x >= x ? 1 : -1;
          }
        }
        stateTimerSec = Math.max(0, stateTimerSec - safeDt);
        if (stateTimerSec <= BOUNDARY_EPSILON) {
          reboundTarget = null;
          const target = soundLockTarget ?? hunterOrigin;
          diveCurve = createDiveCurve({
            start: { x, y },
            target: { x: target.x, y: target.y },
            arcHeightM: 1.6,
          });
          diveProgress = 0;
          state = 'lightning_dive';
        }
        break;
      }

      case 'lightning_dive': {
        const diveSpeed = phase === 2 ? BLIND_BELL_PHASE2_DIVE_SPEED : 1.0;
        diveProgress = Math.min(
          1,
          diveProgress + (safeDt * diveSpeed) / BLIND_BELL_DIVE_DURATION_SEC,
        );
        if (diveCurve) {
          const sample = sampleCubicBezier(diveCurve, diveProgress, facingX);
          x = sample.x;
          y = sample.y;
          facingX = sample.facingX;
        }
        if (diveProgress >= 1 - BOUNDARY_EPSILON) {
          // Check proximity to hunter at dive impact point
          const dist = Math.hypot(x - hunterOrigin.x, y - hunterOrigin.y);
          diveCurve = null;
          diveProgress = 0;
          if (dist <= 2.4) {
            struckHunter = true;
            damageToHunter = BLIND_BELL_DAMAGE_TO_HUNTER;
            // Anti-stunlock: hitting the hunter immediately cancels Dive 2!
            remainingDivesInChain = 0;
            diveStep = 0;
            maxDiveSteps = 1;
            isDoubleDiveChain = false;
            reboundTarget = null;
            soundLockTarget = null;
            state = 'recovering';
            stateTimerSec = 0.95;
          } else {
            remainingDivesInChain = Math.max(0, remainingDivesInChain - 1);
            if (remainingDivesInChain === 0) {
              diveStep = 0;
              maxDiveSteps = 1;
              isDoubleDiveChain = false;
            }
            state = 'recovering';
            stateTimerSec = remainingDivesInChain > 0 ? 0.58 : 0.95;
          }
        }
        break;
      }

      case 'recovering': {
        // Climb back up toward sky patrol perch
        const climbX = anchorX;
        const climbY = anchorY;
        const blend = 1 - Math.exp(-4.2 * safeDt);
        x += (climbX - x) * blend;
        y += (climbY - y) * blend;
        stateTimerSec = Math.max(0, stateTimerSec - safeDt);
        if (stateTimerSec <= BOUNDARY_EPSILON) {
          if (remainingDivesInChain > 0) {
            // Phase 2 aggressive double-dive follow-up after missed Dive 1
            lockOntoSound(
              hunterOrigin.x,
              hunterOrigin.y,
              remainingDivesInChain,
              2,
              BLIND_BELL_DOUBLE_DIVE_GAP_SEC,
            );
            triggeredChainLock = true;
          } else {
            diveStep = 0;
            maxDiveSteps = 1;
            isDoubleDiveChain = false;
            soundLockTarget = null;
            state = 'searching';
          }
        }
        break;
      }

      case 'parry_staggered': {
        const hoverX = anchorX * 0.65;
        const hoverY = 2.6;
        const blend = 1 - Math.exp(-4.0 * safeDt);
        x += (hoverX - x) * blend;
        y += (hoverY - y) * blend;
        parryStaggerRemainingSec = Math.max(0, parryStaggerRemainingSec - safeDt);
        stateTimerSec = parryStaggerRemainingSec;
        if (parryStaggerRemainingSec <= BOUNDARY_EPSILON) {
          parryStaggerRemainingSec = 0;
          state = 'searching';
        }
        break;
      }

      case 'deafened': {
        // Descend low & hover vulnerable while ringing with Disruptor resonance
        const lowX = anchorX * 0.55;
        const lowY = 2.05;
        const blend = 1 - Math.exp(-4.5 * safeDt);
        x += (lowX - x) * blend;
        y += (lowY - y) * blend;
        deafenedRemainingSec = Math.max(0, deafenedRemainingSec - safeDt);
        stateTimerSec = deafenedRemainingSec;
        if (deafenedRemainingSec <= BOUNDARY_EPSILON) {
          deafenedRemainingSec = 0;
          damageTakenThisDeafen = 0;
          state = 'recovering';
          stateTimerSec = 0.7;
        }
        break;
      }

      case 'phase_transition': {
        const riseX = anchorX;
        const riseY = anchorY + 0.25;
        const blend = 1 - Math.exp(-3.8 * safeDt);
        x += (riseX - x) * blend;
        y += (riseY - y) * blend;
        stateTimerSec = Math.max(0, stateTimerSec - safeDt);
        if (stateTimerSec <= BOUNDARY_EPSILON) {
          stateTimerSec = 0;
          state = 'searching';
        }
        break;
      }
    }

    return {
      tolledBell,
      summonMinionCount,
      triggeredChainLock,
      struckHunter,
      damageToHunter,
    };
  };

  const reset = (): void => {
    state = 'inactive';
    phase = 1;
    hp = maxHp;
    x = anchorX;
    y = anchorY;
    facingX = defaultFacingX;
    searchPhaseRad = 0;
    bellSwayRad = 0;
    tollCooldownSec = 2.2;
    stateTimerSec = 0;
    deafenedRemainingSec = 0;
    damageTakenThisDeafen = 0;
    parryStaggerRemainingSec = 0;
    phase2SummonCooldownSec = BLIND_BELL_PHASE2_SUMMON_COOLDOWN_SEC;
    phase1SilentElapsedSec = 0;
    soundLockTarget = null;
    reboundTarget = null;
    diveCurve = null;
    diveProgress = 0;
    diveStep = 0;
    maxDiveSteps = 1;
    isDoubleDiveChain = false;
    remainingDivesInChain = 0;
  };

  return {
    spawn,
    getSnapshot,
    notifySoundEvent,
    triggerBellDeafen,
    onParried,
    applyDamage,
    step,
    reset,
  };
}
