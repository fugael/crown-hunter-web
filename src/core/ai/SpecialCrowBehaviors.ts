export const SHRIEKER_CRY_INTERVAL_SEC = 6.0;
export const SHRIEKER_BUFF_DURATION_SEC = 3.0;
export const SHRIEKER_SWARM_SPEED_MULTIPLIER = 1.25;
export const THIEF_ESCAPE_DURATION_SEC = 3.5;
export const THIEF_STEAL_ARROW_COUNT = 1;

const BOUNDARY_EPSILON = 1e-9;

export type ThiefStolenType = 'steel_arrow' | 'relic';

export interface ShriekerCryEvent {
  readonly shriekerId: number;
  readonly buffDurationSec: number;
  readonly speedMultiplier: number;
}

export interface ThiefEscapeState {
  readonly thiefId: number;
  readonly stolenType: ThiefStolenType;
  readonly stolenRelicId: string | null;
  readonly escapeRemainingSec: number;
  readonly escaped: boolean;
}

export interface SpecialBehaviorsSnapshot {
  readonly swarmBuffRemainingSec: number;
  readonly swarmSpeedMultiplier: number;
  readonly activeThiefEscapes: readonly ThiefEscapeState[];
}

export interface SpecialCrowBehaviors {
  getSnapshot(): SpecialBehaviorsSnapshot;
  registerShrieker(shriekerId: number, initialCooldownSec?: number): void;
  unregisterShrieker(shriekerId: number): void;
  stepShriekers(
    dt: number,
    activeUnsilencedIds: ReadonlySet<number>,
  ): readonly ShriekerCryEvent[];
  cancelSwarmBuff(): void;
  triggerThiefSteal(
    thiefId: number,
    stolenType: ThiefStolenType,
    stolenRelicId?: string,
  ): ThiefEscapeState;
  stepThiefEscapes(dt: number): readonly ThiefEscapeState[];
  onThiefKilled(thiefId: number): ThiefEscapeState | null;
  reset(): void;
}

interface MutableThiefEscape {
  thiefId: number;
  stolenType: ThiefStolenType;
  stolenRelicId: string | null;
  escapeRemainingSec: number;
  escaped: boolean;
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

export function createSpecialCrowBehaviors(): SpecialCrowBehaviors {
  const shriekerCooldowns = new Map<number, number>();
  const thiefEscapes = new Map<number, MutableThiefEscape>();
  let swarmBuffRemainingSec = 0;

  const getSnapshot = (): SpecialBehaviorsSnapshot => {
    const cleanBuff =
      swarmBuffRemainingSec <= BOUNDARY_EPSILON ? 0 : swarmBuffRemainingSec;
    const escapes = [...thiefEscapes.values()]
      .sort((a, b) => a.thiefId - b.thiefId)
      .map((entry) => Object.freeze({ ...entry }));

    return {
      swarmBuffRemainingSec: cleanBuff,
      swarmSpeedMultiplier:
        cleanBuff > 0 ? SHRIEKER_SWARM_SPEED_MULTIPLIER : 1.0,
      activeThiefEscapes: escapes,
    };
  };

  const registerShrieker = (
    shriekerId: number,
    initialCooldownSec: number = SHRIEKER_CRY_INTERVAL_SEC,
  ): void => {
    const cd = assertNonNegativeFinite(
      initialCooldownSec,
      'initialCooldownSec',
    );
    shriekerCooldowns.set(shriekerId, cd);
  };

  const unregisterShrieker = (shriekerId: number): void => {
    shriekerCooldowns.delete(shriekerId);
  };

  const stepShriekers = (
    dt: number,
    activeUnsilencedIds: ReadonlySet<number>,
  ): readonly ShriekerCryEvent[] => {
    const stepDt = assertPositiveFinite(dt, 'dt');

    if (swarmBuffRemainingSec > 0) {
      swarmBuffRemainingSec = Math.max(0, swarmBuffRemainingSec - stepDt);
      if (swarmBuffRemainingSec <= BOUNDARY_EPSILON) {
        swarmBuffRemainingSec = 0;
      }
    }

    const events: ShriekerCryEvent[] = [];
    const sortedIds = [...shriekerCooldowns.keys()].sort((a, b) => a - b);

    for (const shriekerId of sortedIds) {
      if (!activeUnsilencedIds.has(shriekerId)) continue;

      const current = shriekerCooldowns.get(shriekerId) ?? 0;
      const next = current - stepDt;
      if (next <= BOUNDARY_EPSILON) {
        shriekerCooldowns.set(shriekerId, SHRIEKER_CRY_INTERVAL_SEC);
        swarmBuffRemainingSec = Math.max(
          swarmBuffRemainingSec,
          SHRIEKER_BUFF_DURATION_SEC,
        );
        events.push({
          shriekerId,
          buffDurationSec: SHRIEKER_BUFF_DURATION_SEC,
          speedMultiplier: SHRIEKER_SWARM_SPEED_MULTIPLIER,
        });
      } else {
        shriekerCooldowns.set(shriekerId, next);
      }
    }

    return events;
  };

  const cancelSwarmBuff = (): void => {
    swarmBuffRemainingSec = 0;
  };

  const triggerThiefSteal = (
    thiefId: number,
    stolenType: ThiefStolenType,
    stolenRelicId?: string,
  ): ThiefEscapeState => {
    const entry: MutableThiefEscape = {
      thiefId,
      stolenType,
      stolenRelicId: stolenRelicId ?? null,
      escapeRemainingSec: THIEF_ESCAPE_DURATION_SEC,
      escaped: false,
    };
    thiefEscapes.set(thiefId, entry);
    return Object.freeze({ ...entry });
  };

  const stepThiefEscapes = (dt: number): readonly ThiefEscapeState[] => {
    const stepDt = assertPositiveFinite(dt, 'dt');
    const escapedList: ThiefEscapeState[] = [];
    const sortedIds = [...thiefEscapes.keys()].sort((a, b) => a - b);

    for (const thiefId of sortedIds) {
      const entry = thiefEscapes.get(thiefId);
      if (!entry) continue;

      entry.escapeRemainingSec = Math.max(0, entry.escapeRemainingSec - stepDt);
      if (entry.escapeRemainingSec <= BOUNDARY_EPSILON) {
        entry.escapeRemainingSec = 0;
        entry.escaped = true;
        escapedList.push(Object.freeze({ ...entry }));
        thiefEscapes.delete(thiefId);
      }
    }

    return escapedList;
  };

  const onThiefKilled = (thiefId: number): ThiefEscapeState | null => {
    const entry = thiefEscapes.get(thiefId);
    if (!entry) return null;
    thiefEscapes.delete(thiefId);
    return Object.freeze({ ...entry });
  };

  const reset = (): void => {
    shriekerCooldowns.clear();
    thiefEscapes.clear();
    swarmBuffRemainingSec = 0;
  };

  return {
    getSnapshot,
    registerShrieker,
    unregisterShrieker,
    stepShriekers,
    cancelSwarmBuff,
    triggerThiefSteal,
    stepThiefEscapes,
    onThiefKilled,
    reset,
  };
}
