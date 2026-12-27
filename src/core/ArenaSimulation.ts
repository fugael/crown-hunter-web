import {
  type BossEventMap,
  type EventBus,
  createEventBus,
} from './EventBus';
import {
  type ClockAdvanceResult,
  DEFAULT_FIXED_DT,
  DEFAULT_MAX_FRAME_DELTA,
  createSimulationClock,
} from './SimulationClock';
import { createAttackTokenCoordinator } from './ai/AttackTokenCoordinator';
import {
  type CubicBezierCurve,
  createDiveCurve,
  sampleCubicBezier,
  warpDiveProgressForStoopSnap,
} from './ai/BezierFlightPath';
import {
  type CrowDeathCause,
  type CrowInstance,
  createCrowArchetypeSystem,
} from './ai/CrowArchetypeSystem';
import {
  FUNERAL_DURATION_SEC,
  type FuneralSite,
  createCrowFuneralSystem,
} from './ai/CrowFuneralSystem';
import {
  type AimAltitudeBand,
  type FlockAdaptationProfile,
  createFlockMemorySystem,
} from './ai/FlockMemorySystem';
import { createSpecialCrowBehaviors } from './ai/SpecialCrowBehaviors';
import {
  BLIND_BELL_DOUBLE_DIVE_GAP_SEC,
  BLIND_BELL_PHASE1_DRAW_ALERT_RATIO,
  BLIND_BELL_PHASE2_DRAW_ALERT_RATIO,
  BLIND_BELL_PHASE2_MAX_MINIONS,
  type BlindBellBoss,
  type BlindBellSnapshot,
  type BlindBellSoundSource,
  createBlindBellBoss,
} from './ai/bosses/BlindBellBoss';
import {
  type BallisticBodyState,
  type Vec2,
  createBallisticBody,
  stepBallisticBodyInPlace,
} from './ballistics/BallisticsEngine';
import {
  type CrowHitboxTarget,
  type HitZone,
  findSweptArrowHits,
  intersectSegmentCircle,
} from './ballistics/CollisionSystem';
import {
  type BowChargeState,
  type BowReleaseQuality,
  createBowChargeSystem,
} from './combat/BowChargeSystem';
import {
  createBowInventory,
  resolveArmorInteraction,
} from './combat/BowInventory';
import {
  DEFAULT_DISRUPTOR_COOLDOWN_SEC,
  DISRUPTOR_PROJECTILE_SPEED,
  PIN_SHATTER_BASE_RADIUS_M,
  type DisruptorState,
  createDisruptorSystem,
} from './combat/DisruptorSystem';
import {
  type EmbeddedArrowRecord,
  createEmbeddedArrowSystem,
} from './combat/EmbeddedArrowSystem';
import {
  type ArenaHazard,
  type ArenaHazardKind,
  CRACKED_ROCK_DAMAGE,
  CRACKED_ROCK_HALF_WIDTH_M,
  LANTERN_EXPLOSION_DAMAGE,
  LANTERN_EXPLOSION_RADIUS_M,
  type WindState,
  createEnvironmentHazardSystem,
} from './combat/EnvironmentHazardSystem';
import {
  type HunterHealthState,
  createHunterHealthSystem,
} from './combat/HunterHealthSystem';
import {
  type FocusAndParryState,
  PARRY_WINDOW_SEC,
  createParryAndFocusSystem,
} from './combat/ParryAndFocusSystem';
import {
  type ArrowMaterial,
  DEFAULT_TWIG_CRAFT_DURATION_SEC,
  type QuiverState,
  createQuiverSystem,
  sampleTwigWobbleRad,
} from './combat/QuiverSystem';
import {
  DEFAULT_RELIC_MODIFIERS,
  type RelicModifiers,
  computeRelicModifiers,
} from './campaign/RelicSystem';
import {
  type WaveManagerState,
  createWaveEncounterManager,
} from './campaign/WaveEncounterManager';
import { createSeededRng } from './rng/SeededRng';
import type {
  BowId,
  BowsConfig,
  CrowId,
  CrowsConfig,
  EncounterProfile,
  RelicsConfig,
} from './schemas/gameDataSchemas';

export const BOSS_PARRY_THREAT_ID = -999;
export const QUICK_SWAP_RECOVERY_CAP_SEC = 0.15;
export const TWIG_MAX_DRAW_TIME_SEC = 0.5;
export const PARRY_SHOWCASE_TIME_SCALE = 0.2;
export const PARRY_SHOWCASE_MAX_REAL_SEC = 1.4;

export type ArenaOutcome = 'ongoing' | 'victory' | 'defeat';

export type ArenaEventMap = BossEventMap & {
  'draw:weak_cancel': {
    bowId: BowId;
    drawRatio: number;
  };
  'arrow:fired': {
    arrowId: number;
    bowId: BowId;
    material: ArrowMaterial;
    isParryShot: boolean;
    quality: BowReleaseQuality;
  };
  'arrow:hit': {
    arrowId: number;
    targetId: number;
    zone: HitZone;
    damage: number;
    isCrit: boolean;
    ricocheted: boolean;
    knockbackApplied: number;
    died: boolean;
    armorBroken: boolean;
    embeddedCount: number;
  };
  'disruptor:impact': {
    primaryTargetId: number;
    triggeredPinShatter: boolean;
    primaryDamage: number;
    splashCount: number;
  };
  'hazard:triggered': {
    hazardId: number;
    kind: ArenaHazardKind;
    x: number;
    y: number;
    affectedCount: number;
    fogClearDurationSec: number;
  };
  'parry:triggered': {
    threatId: number;
    arrowRefundCount: number;
  };
  'onboarding:parry_showcase': {
    crowId: number;
    x: number;
    y: number;
  };
  'crow:spawned': {
    crowId: number;
    archetypeId: CrowId;
    x: number;
    y: number;
  };
  'crow:died': {
    crowId: number;
    archetypeId: CrowId;
    cause: CrowDeathCause;
    spawnedMiniCount: number;
  };
  'hunter:damaged': {
    damageTaken: number;
    absorbedByArmor: boolean;
    hpAfter: number;
    died: boolean;
  };
  'arena:outcome': {
    outcome: 'victory' | 'defeat';
    tick: number;
  };
  'relic:recovered': {
    relicId: string;
    crowId: number;
  };
  'boss:spawned': {
    bossId: 'blind_bell';
    maxHp: number;
    x: number;
    y: number;
  };
  'boss:bell_toll': {
    bossId: 'blind_bell';
    phase: 1 | 2;
    summonedMinions: number;
  };
  'boss:sound_lock': {
    bossId: 'blind_bell';
    source: BlindBellSoundSource;
    targetX: number;
    targetY: number;
  };
  'boss:deafened': {
    bossId: 'blind_bell';
    durationSec: number;
    x: number;
    y: number;
  };
  'boss:phase_changed': {
    bossId: 'blind_bell';
    phase: 2;
  };
  'boss:died': {
    bossId: 'blind_bell';
    x: number;
    y: number;
  };
};

export interface ArenaSnapshot {
  readonly tick: number;
  readonly elapsedSimTime: number;
  readonly outcome: ArenaOutcome;
  readonly hunter: HunterHealthState;
  readonly quiver: QuiverState;
  readonly charge: BowChargeState;
  readonly activeBowId: BowId;
  readonly activeBowAmmoCost: number;
  readonly hasFullAmmoForActiveBow: boolean;
  readonly recoveryLockRemainingSec: number;
  readonly recoveryLockRatio: number;
  readonly disruptor: DisruptorState;
  readonly focusAndParry: FocusAndParryState;
  readonly wind: WindState;
  readonly hazards: readonly ArenaHazard[];
  readonly arrows: readonly BallisticBodyState[];
  readonly crows: readonly CrowInstance[];
  readonly embeddedCounts: Readonly<Record<number, number>>;
  readonly embeddedArrowsByCrow: Readonly<
    Record<number, readonly EmbeddedArrowRecord[]>
  >;
  readonly funerals: readonly FuneralSite[];
  readonly flockAdaptation: FlockAdaptationProfile;
  readonly wave: WaveManagerState;
  readonly activeRelicModifiers: RelicModifiers;
  readonly stolenRelicId: string | null;
  readonly relicCarrierCrowId: number | null;
  readonly boss: BlindBellSnapshot | null;
  readonly parryShowcaseActive: boolean;
}

export interface ArenaSimulationOptions {
  seed: number;
  bowsConfig: BowsConfig;
  crowsConfig: CrowsConfig;
  encounter: EncounterProfile;
  hunterOrigin?: Vec2;
  hazards?: readonly Omit<ArenaHazard, 'triggered'>[];
  initialUnlockedBows?: readonly BowId[];
  initiallyUnlockDisruptor?: boolean;
  diveTelegraphSec?: number;
  diveDurationSec?: number;
  initialOrbitGraceSec?: number;
  relicModifiers?: RelicModifiers;
  equippedRelicIds?: readonly string[];
  upgradedRelicIds?: readonly string[];
  relicsConfig?: RelicsConfig;
  stolenRelicId?: string | null;
  initialArmorCharges?: number;
  spawnBossImmediately?: boolean;
  consecutiveNodeLosses?: number;
  enableParryShowcase?: boolean;
}

export interface ArenaSimulation {
  readonly events: EventBus<ArenaEventMap>;
  getSnapshot(): ArenaSnapshot;
  setAimAngle(angleRad: number): void;
  setShotOrigin(originX: number, originY: number): void;
  beginDraw(): boolean;
  cancelDraw(): void;
  releaseShot(): boolean;
  fireDisruptor(angleRad?: number): boolean;
  selectBow(id: BowId): boolean;
  setFocusActive(active: boolean): boolean;
  advanceFrame(rawDeltaSec: number): ClockAdvanceResult;
  stepFixedTick(dt?: number): void;
  resetForRetry(): void;
}

interface ActiveArrow {
  body: BallisticBodyState;
  isDisruptor: boolean;
  bowId: BowId;
  material: ArrowMaterial;
  damage: number;
  isCrit: boolean;
  headshotMultiplier: number;
  canPierceArmor: boolean;
  maxHits: number;
  isParryShot: boolean;
  parryCandidateIds: Set<number> | null;
  firedWithCloseThreat: boolean;
  aimAltitudeBand: AimAltitudeBand;
  recordedShotOutcome: boolean;
  alreadyHitIds: Set<number>;
}

interface CrowOrbitState {
  centerX: number;
  centerY: number;
  radiusX: number;
  radiusY: number;
  phaseRad: number;
  angularSpeed: number;
  hoverPauseRemainingSec: number;
  hoverBreathPhaseRad: number;
  hoverArmed: boolean;
}

const DEFAULT_HUNTER_ORIGIN: Vec2 = { x: 0, y: 1.5 };
export const DEFAULT_DIVE_TELEGRAPH_SEC = 1.55;
export const DEFAULT_DIVE_DURATION_SEC = 4.2;
export const DEFAULT_INITIAL_ORBIT_GRACE_SEC = 3.6;
export const DIVE_IMPACT_SEPARATION_SEC = 1.2;
export const ORBIT_HOVER_PAUSE_MIN_SEC = 1.3;
export const ORBIT_HOVER_PAUSE_MAX_SEC = 1.8;
export const SCOUT_HOVER_PAUSE_MULTIPLIER = 0.75;
export const DIVE_BODY_HIT_BRAKE_PROGRESS = 0.1;
export const ARROW_BODY_PADDING_NORMAL_M = 0.03;
export const ARROW_BODY_PADDING_BONE_M = 0.05;
export const ARROW_BODY_PADDING_PARRY_M = 0.1;
export const ARROW_HEAD_PADDING_M = 0.025;
export const HEADSHOT_HIT_STOP_SEC = 0.038;
export const HEADSHOT_FOCUS_REFUND_SEC = 0.45;
export const CROW_ORBIT_MAX_Y = 4.9;

export interface InvisibleMercyModifiers {
  readonly active: boolean;
  readonly diveDurationMultiplier: number;
  readonly extraOrbitGraceSec: number;
  readonly extraArrowRefundOnKill: boolean;
}

export interface NodePacingProfile {
  readonly orbitGraceSec: number;
  readonly telegraphSec: number;
  readonly diveDurationSec: number;
  readonly globalCooldownSec: number;
  readonly grantStaggerSec: number;
  readonly postReleaseLockoutSec: number;
  readonly maxRemainingToAdvanceWave: number;
  readonly windGustForce: number;
  readonly windCalmDurationSec: number;
  readonly shriekerFirstCrySec: number;
  readonly scoutBaseFeintChance: number;
}

export function computeNodePacingProfile(nodeId: number): NodePacingProfile {
  if (nodeId <= 1) {
    return {
      orbitGraceSec: 2.1,
      telegraphSec: 1.22,
      diveDurationSec: 2.85,
      globalCooldownSec: 1.85,
      grantStaggerSec: 1.15,
      postReleaseLockoutSec: 2.7,
      maxRemainingToAdvanceWave: 0,
      windGustForce: 4.5,
      windCalmDurationSec: 4.0,
      shriekerFirstCrySec: 4.5,
      scoutBaseFeintChance: 0.25,
    };
  }
  if (nodeId === 2) {
    return {
      orbitGraceSec: 1.55,
      telegraphSec: 1.06,
      diveDurationSec: 2.3,
      globalCooldownSec: 1.38,
      grantStaggerSec: 0.85,
      postReleaseLockoutSec: 2.15,
      maxRemainingToAdvanceWave: 1,
      windGustForce: 5.5,
      windCalmDurationSec: 2.8,
      shriekerFirstCrySec: 3.0,
      scoutBaseFeintChance: 0.32,
    };
  }
  if (nodeId === 3) {
    return {
      orbitGraceSec: 1.4,
      telegraphSec: 0.98,
      diveDurationSec: 2.15,
      globalCooldownSec: 1.28,
      grantStaggerSec: 0.78,
      postReleaseLockoutSec: 2.0,
      maxRemainingToAdvanceWave: 1,
      windGustForce: 6.1,
      windCalmDurationSec: 2.4,
      shriekerFirstCrySec: 2.7,
      scoutBaseFeintChance: 0.36,
    };
  }
  // Keep Node 4+ (Boss I) minion/wind pacing untouched
  return {
    orbitGraceSec: DEFAULT_INITIAL_ORBIT_GRACE_SEC,
    telegraphSec: DEFAULT_DIVE_TELEGRAPH_SEC,
    diveDurationSec: DEFAULT_DIVE_DURATION_SEC,
    globalCooldownSec: 2.8,
    grantStaggerSec: 1.6,
    postReleaseLockoutSec: 3.8,
    maxRemainingToAdvanceWave: 1,
    windGustForce: 4.5,
    windCalmDurationSec: 4.0,
    shriekerFirstCrySec: 6.0,
    scoutBaseFeintChance: 0.25,
  };
}

export function computeNodeHoverPauseRange(
  nodeId: number,
  archetypeId: CrowId,
): { minSec: number; maxSec: number } {
  let minSec = ORBIT_HOVER_PAUSE_MIN_SEC;
  let maxSec = ORBIT_HOVER_PAUSE_MAX_SEC;
  if (nodeId === 2) {
    minSec = 1.0;
    maxSec = 1.4;
  } else if (nodeId >= 3) {
    minSec = 0.85;
    maxSec = 1.2;
  }
  if (archetypeId === 'scout') {
    minSec *= SCOUT_HOVER_PAUSE_MULTIPLIER;
    maxSec *= SCOUT_HOVER_PAUSE_MULTIPLIER;
  }
  return { minSec, maxSec };
}

export function computeInvisibleMercyModifiers(
  consecutiveNodeLosses: number,
): InvisibleMercyModifiers {
  if (!Number.isFinite(consecutiveNodeLosses) || consecutiveNodeLosses < 2) {
    return {
      active: false,
      diveDurationMultiplier: 1.0,
      extraOrbitGraceSec: 0,
      extraArrowRefundOnKill: false,
    };
  }
  const losses = Math.floor(consecutiveNodeLosses);
  return {
    active: true,
    diveDurationMultiplier: Math.min(1.18, 1.1 + (losses - 2) * 0.04),
    extraOrbitGraceSec: 0.6,
    extraArrowRefundOnKill: losses >= 3,
  };
}
const MICRO_HIT_STOP_SEC = 0.022;
const PIN_SHATTER_HIT_STOP_SEC = 0.055;
const PARRY_MAX_AIM_COS = Math.cos(Math.PI / 10); // <= 18 deg precision cone
const CRIT_DAMAGE_MULTIPLIER = 1.5;

function buildDefaultHazards(
  encounter: Readonly<EncounterProfile>,
): readonly Omit<ArenaHazard, 'triggered'>[] {
  const mirrorSign = encounter.mirrorHorizontal ? -1 : 1;
  const list: Omit<ArenaHazard, 'triggered'>[] = [];
  let nextId = 1;

  for (const kind of encounter.interactiveHazards) {
    if (kind === 'lantern') {
      list.push({
        id: nextId++,
        kind: 'lantern',
        x: 2.6 * mirrorSign,
        y: encounter.bossId === 'blind_bell' ? 4.0 : 3.4,
        hitRadius: 0.72,
      });
    } else if (kind === 'cracked_rock') {
      list.push({
        id: nextId++,
        kind: 'cracked_rock',
        x: 4.2 * mirrorSign,
        y: 5.4,
        hitRadius: 0.85,
      });
    }
  }

  return list;
}

export function createArenaSimulation(
  options: ArenaSimulationOptions,
): ArenaSimulation {
  const rng = createSeededRng(options.seed);
  const events = createEventBus<ArenaEventMap>();
  const clock = createSimulationClock({ fixedDt: DEFAULT_FIXED_DT });
  const encounter = options.encounter;
  const hunterOrigin: Vec2 = options.hunterOrigin
    ? { x: options.hunterOrigin.x, y: options.hunterOrigin.y }
    : { ...DEFAULT_HUNTER_ORIGIN };
  const shotOrigin: Vec2 = { x: hunterOrigin.x, y: hunterOrigin.y };
  const nodePacing = computeNodePacingProfile(encounter.nodeId);
  const mercy = encounter.bossId
    ? computeInvisibleMercyModifiers(0)
    : computeInvisibleMercyModifiers(options.consecutiveNodeLosses ?? 0);
  const diveTelegraphSec = options.diveTelegraphSec ?? nodePacing.telegraphSec;
  const diveDurationSec =
    (options.diveDurationSec ?? nodePacing.diveDurationSec) *
    mercy.diveDurationMultiplier;
  const baseInitialOrbitGraceSec =
    options.initialOrbitGraceSec ??
    (options.diveTelegraphSec !== undefined && options.diveTelegraphSec < 0.2
      ? 0
      : nodePacing.orbitGraceSec);
  const initialOrbitGraceSec =
    options.initialOrbitGraceSec === undefined && baseInitialOrbitGraceSec > 0
      ? baseInitialOrbitGraceSec + mercy.extraOrbitGraceSec
      : baseInitialOrbitGraceSec;

  const baseEquippedIds = options.equippedRelicIds
    ? [...options.equippedRelicIds]
    : options.relicModifiers
      ? [...options.relicModifiers.equippedRelicIds]
      : [];
  const baseUpgradedIds = options.upgradedRelicIds
    ? [...options.upgradedRelicIds]
    : options.relicModifiers
      ? [...options.relicModifiers.upgradedRelicIds]
      : [];

  let activeRelicModifiers: RelicModifiers =
    options.relicModifiers ??
    (baseEquippedIds.length > 0
      ? computeRelicModifiers(baseEquippedIds, baseUpgradedIds, options.relicsConfig)
      : DEFAULT_RELIC_MODIFIERS);
  const initialRelicModifiers: RelicModifiers = activeRelicModifiers;
  const initialStolenRelicId: string | null = options.stolenRelicId ?? null;
  const initialArmorCharges = options.initialArmorCharges ?? 0;

  let pendingStolenRelicId: string | null = initialStolenRelicId;
  let relicCarrierCrowId: number | null = null;
  let spawnedDedicatedRelicCarrier = false;

  const bowInventory = createBowInventory(
    options.bowsConfig,
    options.initialUnlockedBows ??
      (encounter.unlockBowId ? ['hunter', encounter.unlockBowId] : ['hunter']),
  );
  const initialActiveBowId: BowId = bowInventory.getActiveBowId();
  const bowCharge = createBowChargeSystem();
  const quiver = createQuiverSystem({
    maxSteelArrows: activeRelicModifiers.maxSteelArrows,
    initialSteelArrows: activeRelicModifiers.maxSteelArrows,
    twigCraftDurationSec:
      DEFAULT_TWIG_CRAFT_DURATION_SEC + activeRelicModifiers.twigCraftBonusSec,
  });
  const embeddedArrows = createEmbeddedArrowSystem({
    slowPerArrow: activeRelicModifiers.embeddedSlowPerArrow,
  });
  const disruptor = createDisruptorSystem({
    initiallyUnlocked:
      options.initiallyUnlockDisruptor ?? encounter.unlockDisruptor,
    cooldownSec:
      DEFAULT_DISRUPTOR_COOLDOWN_SEC +
      activeRelicModifiers.disruptorCooldownBonusSec,
    minArrowsForShatter: activeRelicModifiers.pinShatterMinArrows,
    shatterRadiusM:
      PIN_SHATTER_BASE_RADIUS_M * activeRelicModifiers.pinShatterRadiusMultiplier,
    silenceShriekersSec: activeRelicModifiers.disruptorSilenceShriekersSec,
  });
  const parryAndFocus = createParryAndFocusSystem();
  const hunterHealth = createHunterHealthSystem({
    initialArmorCharges: options.initialArmorCharges ?? 0,
  });
  const resolvedHazards =
    options.hazards !== undefined
      ? options.hazards
      : buildDefaultHazards(encounter);
  const hazardSystem = createEnvironmentHazardSystem({
    windEnabled: encounter.windEnabled,
    rng,
    hazards: resolvedHazards,
    gustForce: nodePacing.windGustForce,
    calmDurationSec: nodePacing.windCalmDurationSec,
    lanternFogClearSec: activeRelicModifiers.lanternFogClearSec,
  });
  const tokenCoordinator = createAttackTokenCoordinator({
    maxActiveTokens: encounter.maxActiveTokens,
    globalDiveCooldownSec: nodePacing.globalCooldownSec,
    grantStaggerSec: nodePacing.grantStaggerSec,
    postReleaseLockoutSec: nodePacing.postReleaseLockoutSec,
  });
  const crowSystem = createCrowArchetypeSystem(options.crowsConfig);
  const specialBehaviors = createSpecialCrowBehaviors();
  const funeralSystem = createCrowFuneralSystem({
    durationSec:
      FUNERAL_DURATION_SEC + activeRelicModifiers.funeralDurationBonusSec,
  });
  const flockMemory = createFlockMemorySystem();
  const waveManager = createWaveEncounterManager(encounter, {
    maxRemainingToAdvanceWave: nodePacing.maxRemainingToAdvanceWave,
  });
  const blindBellBoss: BlindBellBoss | null =
    encounter.bossId === 'blind_bell'
      ? createBlindBellBoss({
          anchorX: encounter.mirrorHorizontal ? -5.6 : 5.6,
          anchorY: 3.25,
          facingX: encounter.mirrorHorizontal ? 1 : -1,
        })
      : null;
  let bossHasSpawned = false;
  let notifiedDrawSoundThisDraw = false;
  let globalRecoveryRemainingSec = 0;
  let recoveryLockTotalSec = 0;
  let queuedDraw = false;
  const bowSpecificLockSec: Record<BowId, number> = {
    hunter: 0,
    willow: 0,
    bone: 0,
  };

  const getEffectiveRecoveryLockSec = (): number => {
    const activeId = bowInventory.getActiveBowId();
    const raw = Math.max(globalRecoveryRemainingSec, bowSpecificLockSec[activeId]);
    return raw > 1e-9 ? raw : 0;
  };

  const getRecoveryLockRatio = (): number => {
    const rem = getEffectiveRecoveryLockSec();
    if (rem <= 0 || recoveryLockTotalSec <= 1e-9) return 0;
    return Math.max(0, Math.min(1, rem / recoveryLockTotalSec));
  };

  const notifyBossSound = (source: BlindBellSoundSource): void => {
    if (!blindBellBoss || !bossHasSpawned) return;
    const locked = blindBellBoss.notifySoundEvent(
      hunterOrigin.x,
      hunterOrigin.y,
      source,
    );
    if (locked) {
      events.emit('boss:sound_lock', {
        bossId: 'blind_bell',
        source,
        targetX: hunterOrigin.x,
        targetY: hunterOrigin.y,
      });
    }
  };

  const applyRelicModifiersLive = (mods: RelicModifiers): void => {
    activeRelicModifiers = mods;
    quiver.setCapacity(
      mods.maxSteelArrows,
      DEFAULT_TWIG_CRAFT_DURATION_SEC + mods.twigCraftBonusSec,
    );
    embeddedArrows.setSlowPerArrow(mods.embeddedSlowPerArrow);
    disruptor.configureModifiers({
      cooldownSec:
        DEFAULT_DISRUPTOR_COOLDOWN_SEC + mods.disruptorCooldownBonusSec,
      minArrowsForShatter: mods.pinShatterMinArrows,
      shatterRadiusM: PIN_SHATTER_BASE_RADIUS_M * mods.pinShatterRadiusMultiplier,
      silenceShriekersSec: mods.disruptorSilenceShriekersSec,
    });
    hazardSystem.setLanternFogClearSec(mods.lanternFogClearSec);
    funeralSystem.setDurationSec(
      FUNERAL_DURATION_SEC + mods.funeralDurationBonusSec,
    );
  };

  const recoverStolenRelicFromCrow = (crowId: number): void => {
    if (pendingStolenRelicId === null || relicCarrierCrowId !== crowId) return;
    const recoveredId = pendingStolenRelicId;
    pendingStolenRelicId = null;
    relicCarrierCrowId = null;
    const mergedIds = activeRelicModifiers.equippedRelicIds.includes(recoveredId)
      ? [...activeRelicModifiers.equippedRelicIds]
      : [...activeRelicModifiers.equippedRelicIds, recoveredId];
    applyRelicModifiersLive(
      computeRelicModifiers(mergedIds, baseUpgradedIds, options.relicsConfig),
    );
    events.emit('relic:recovered', { relicId: recoveredId, crowId });
  };

  let aimAngleRad = 0;
  let outcome: ArenaOutcome = 'ongoing';
  let manualTickCount = 0;
  let elapsedSimTimeSec = 0;
  let nextArrowId = 1;
  let nextCrowId = 1;
  let inAdvanceFrame = false;
  let resetEpoch = 0;
  let drawStartedAsTwig = false;

  const activeArrows: ActiveArrow[] = [];
  const diveCurves = new Map<number, CubicBezierCurve>();
  const crowPositions = new Map<number, Vec2>();
  const crowOrbits = new Map<number, CrowOrbitState>();
  const crowOrbitGraceRemaining = new Map<number, number>();
  const retreatingCrowIds = new Set<number>();
  const crowFeintFlags = new Map<number, boolean>();
  const nonHostileCrowIds = new Set<number>();
  const parryShowcaseCrowIds = new Set<number>();
  const enableParryShowcase = options.enableParryShowcase ?? true;
  let parryShowcaseTriggered = false;
  let parryShowcaseRemainingRealSec = 0;

  const setOutcome = (nextOutcome: 'victory' | 'defeat'): void => {
    if (outcome !== 'ongoing') return;
    outcome = nextOutcome;
    events.emit('arena:outcome', {
      outcome: nextOutcome,
      tick: Math.max(clock.getTickCount(), manualTickCount),
    });
  };

  const spawnCrowAt = (archetypeId: CrowId, x: number, y: number): CrowInstance => {
    const facingX: 1 | -1 = encounter.mirrorHorizontal ? 1 : -1;
    const spawnY = Math.min(CROW_ORBIT_MAX_Y, y);
    const crowId = nextCrowId++;
    const spawned = crowSystem.spawnCrow({
      id: crowId,
      archetypeId,
      x,
      y: spawnY,
      facingX,
    });
    crowPositions.set(crowId, { x, y: spawnY });
    crowOrbits.set(crowId, {
      centerX: x,
      centerY: Math.min(CROW_ORBIT_MAX_Y - 0.4, spawnY),
      radiusX: rng.nextRange(1.2, 2.3),
      radiusY: rng.nextRange(0.45, 0.95),
      phaseRad: rng.nextRange(0, Math.PI * 2),
      angularSpeed: rng.nextRange(0.22, 0.42),
      hoverPauseRemainingSec: 0,
      hoverBreathPhaseRad: 0,
      hoverArmed: true,
    });
    if (initialOrbitGraceSec > 0) {
      crowOrbitGraceRemaining.set(crowId, initialOrbitGraceSec);
    }
    if (archetypeId === 'shrieker') {
      specialBehaviors.registerShrieker(crowId, nodePacing.shriekerFirstCrySec);
    }
    if (
      archetypeId === 'thief' &&
      pendingStolenRelicId !== null &&
      relicCarrierCrowId === null
    ) {
      relicCarrierCrowId = crowId;
    }
    events.emit('crow:spawned', { crowId, archetypeId, x, y });
    return spawned;
  };

  const handleCrowDeath = (
    crowId: number,
    archetypeId: CrowId,
    x: number,
    y: number,
    cause: CrowDeathCause,
    spawnedMiniCount: number,
  ): void => {
    tokenCoordinator.forceBreakToken(crowId);
    diveCurves.delete(crowId);
    crowPositions.delete(crowId);
    crowOrbits.delete(crowId);
    crowOrbitGraceRemaining.delete(crowId);
    retreatingCrowIds.delete(crowId);
    crowFeintFlags.delete(crowId);
    nonHostileCrowIds.delete(crowId);
    if (parryShowcaseCrowIds.delete(crowId)) {
      parryShowcaseRemainingRealSec = 0;
    }
    embeddedArrows.consumeAllArrows(crowId);
    specialBehaviors.unregisterShrieker(crowId);
    crowSystem.removeCrow(crowId);

    const hasRemainingUnsilencedShrieker = crowSystem
      .getActiveCrows()
      .some((c) => c.archetypeId === 'shrieker' && c.aiState !== 'silenced');
    if (!hasRemainingUnsilencedShrieker) {
      specialBehaviors.cancelSwarmBuff();
    }

    const recovered = specialBehaviors.onThiefKilled(crowId);
    if (recovered && recovered.stolenType === 'steel_arrow') {
      quiver.refundArrows(1);
    }
    recoverStolenRelicFromCrow(crowId);

    funeralSystem.disruptSiteByCrow(crowId);

    const activeAfter = crowSystem.getActiveCrows();
    funeralSystem.registerDeathSite(
      x,
      y,
      activeAfter.map((c) => {
        const pos = crowPositions.get(c.id) ?? { x: c.x, y: c.y };
        return {
          id: c.id,
          x: pos.x,
          y: pos.y,
          aiState: c.aiState,
          hasAttackToken: c.hasAttackToken,
        };
      }),
    );

    events.emit('crow:died', {
      crowId,
      archetypeId,
      cause,
      spawnedMiniCount,
    });

    for (let i = 0; i < spawnedMiniCount; i++) {
      spawnCrowAt('carrion', x + (i === 0 ? -0.6 : 0.6), y + 0.4);
    }
  };

  const setAimAngle = (angleRad: number): void => {
    if (!Number.isFinite(angleRad)) {
      throw new Error(`aimAngleRad must be finite, got ${angleRad}.`);
    }
    aimAngleRad = angleRad;
  };

  const setShotOrigin = (originX: number, originY: number): void => {
    if (!Number.isFinite(originX) || !Number.isFinite(originY)) {
      throw new Error(
        `shotOrigin must be finite, got (${originX}, ${originY}).`,
      );
    }
    shotOrigin.x = originX;
    shotOrigin.y = originY;
  };

  const getEffectiveFullDrawTimeSec = (): number => {
    const baseDrawSec = bowInventory.getActiveBow().fullDrawTimeSec;
    return quiver.getState().steelArrows === 0
      ? Math.min(baseDrawSec, TWIG_MAX_DRAW_TIME_SEC)
      : baseDrawSec;
  };

  const beginDraw = (): boolean => {
    if (outcome !== 'ongoing' || hunterHealth.getState().isDead) return false;
    if (!quiver.canShootNow()) return false;
    if (getEffectiveRecoveryLockSec() > 0) {
      queuedDraw = true;
      return false;
    }
    queuedDraw = false;
    notifiedDrawSoundThisDraw = false;
    drawStartedAsTwig = quiver.getState().steelArrows === 0;
    bowCharge.beginDraw(getEffectiveFullDrawTimeSec());
    return true;
  };

  const cancelDraw = (): void => {
    queuedDraw = false;
    notifiedDrawSoundThisDraw = false;
    drawStartedAsTwig = false;
    bowCharge.cancelDraw();
  };

  const releaseShot = (): boolean => {
    queuedDraw = false;
    if (outcome !== 'ongoing' || hunterHealth.getState().isDead) return false;
    const releaseResult = bowCharge.release();
    if (!releaseResult) return false;

    const lockedTwigDraw = drawStartedAsTwig;
    drawStartedAsTwig = false;

    const bow = bowInventory.getActiveBow();
    if (releaseResult.quality === 'weak') {
      // Zero-arrow weak-click spam blocked: dry cancel with no projectile, ammo spend, parry, or boss sound.
      notifiedDrawSoundThisDraw = false;
      events.emit('draw:weak_cancel', {
        bowId: bow.id,
        drawRatio: releaseResult.drawRatio,
      });
      return false;
    }

    if (parryShowcaseRemainingRealSec > 0) {
      parryShowcaseRemainingRealSec = 0;
    }
    const shotSpec = quiver.consumeArrowForShot(
      bow.steelAmmoCost,
      lockedTwigDraw,
    );
    if (!shotSpec) return false;

    const aimDirX = Math.cos(aimAngleRad);
    const aimDirY = Math.sin(aimAngleRad);
    const activeCrowList = crowSystem.getActiveCrows();
    // Mark candidate diving threats inside 18° cone & PARRY_WINDOW_SEC.
    // Parry ONLY triggers when this arrow physically strikes that threat's hitbox!
    let parryCandidateIds: Set<number> | null = null;
    for (const c of activeCrowList) {
      if (c.aiState !== 'diving') continue;
      if (c.timeToImpactSec <= 0 || c.timeToImpactSec > PARRY_WINDOW_SEC) {
        continue;
      }
      const pos = crowPositions.get(c.id) ?? { x: c.x, y: c.y };
      const dx = pos.x - shotOrigin.x;
      const dy = pos.y - shotOrigin.y;
      const dist = Math.hypot(dx, dy);
      const dot = dist <= 1e-4 ? 1 : (dx / dist) * aimDirX + (dy / dist) * aimDirY;
      if (dot >= PARRY_MAX_AIM_COS) {
        if (!parryCandidateIds) parryCandidateIds = new Set();
        parryCandidateIds.add(c.id);
      }
    }
    if (blindBellBoss && bossHasSpawned) {
      const bSnap = blindBellBoss.getSnapshot();
      if (
        bSnap.state === 'lightning_dive' &&
        bSnap.timeToImpactSec > 0 &&
        bSnap.timeToImpactSec <= PARRY_WINDOW_SEC
      ) {
        const dx = bSnap.x - shotOrigin.x;
        const dy = bSnap.y - shotOrigin.y;
        const dist = Math.hypot(dx, dy);
        const dot =
          dist <= 1e-4 ? 1 : (dx / dist) * aimDirX + (dy / dist) * aimDirY;
        if (dot >= PARRY_MAX_AIM_COS) {
          if (!parryCandidateIds) parryCandidateIds = new Set();
          parryCandidateIds.add(BOSS_PARRY_THREAT_ID);
        }
      }
    }

    const wobble =
      shotSpec.material === 'twig'
        ? sampleTwigWobbleRad(rng, shotSpec.wobbleMaxDeg)
        : 0;
    const launchAngle = aimAngleRad + releaseResult.aimDeviationRad + wobble;
    const launchSpeed =
      bow.launchSpeed *
      releaseResult.speedMultiplier *
      activeRelicModifiers.arrowSpeedMultiplier;
    const arrowId = nextArrowId++;

    const critChance =
      releaseResult.bonusCritChance + hunterHealth.getState().lastBreathCritBonus;
    const isCrit = critChance > 0 && rng.chance(critChance);
    const critMultiplier = isCrit ? CRIT_DAMAGE_MULTIPLIER : 1.0;

    const effectiveParryDamageMult = 1.0;
    const firedWithCloseThreat = activeCrowList.some(
      (c) =>
        c.aiState === 'diving' &&
        c.timeToImpactSec > 0 &&
        c.timeToImpactSec <= 0.65,
    );

    const body = createBallisticBody({
      id: arrowId,
      originX: shotOrigin.x,
      originY: shotOrigin.y,
      angleRad: launchAngle,
      launchSpeed,
      windSensitivity:
        bow.windSensitivity *
        shotSpec.windSensitivityMultiplier *
        activeRelicModifiers.windSensitivityMultiplier,
    });

    const sinA = Math.sin(launchAngle);
    const aimAltitudeBand: AimAltitudeBand =
      sinA < 0.15 ? 'low' : sinA > 0.45 ? 'high' : 'mid';
    const isTwig = shotSpec.material === 'twig';
    const effectiveMaxHits =
      isTwig ||
      !shotSpec.fullCostPaid ||
      (bow.id === 'bone' && activeRelicModifiers.disableBonePierce)
        ? 1
        : bow.pierceCount;

    activeArrows.push({
      body,
      isDisruptor: false,
      bowId: bow.id,
      material: shotSpec.material,
      damage:
        bow.baseDamage *
        releaseResult.damageMultiplier *
        shotSpec.damageMultiplier *
        effectiveParryDamageMult *
        critMultiplier,
      isCrit,
      headshotMultiplier: bow.headshotMultiplier,
      canPierceArmor: shotSpec.canPierceArmor,
      maxHits: effectiveMaxHits,
      isParryShot: false,
      parryCandidateIds,
      firedWithCloseThreat,
      aimAltitudeBand,
      recordedShotOutcome: false,
      alreadyHitIds: new Set(),
    });

    events.emit('arrow:fired', {
      arrowId,
      bowId: bow.id,
      material: shotSpec.material,
      isParryShot: false,
      quality: releaseResult.quality,
    });
    if (bow.recoveryLockSec > 0) {
      globalRecoveryRemainingSec = bow.recoveryLockSec;
      bowSpecificLockSec[bow.id] = bow.recoveryLockSec;
      recoveryLockTotalSec = bow.recoveryLockSec;
    }
    notifiedDrawSoundThisDraw = false;
    notifyBossSound('shot');
    return true;
  };

  const fireDisruptor = (angleRad?: number): boolean => {
    if (outcome !== 'ongoing' || hunterHealth.getState().isDead) return false;
    if (!disruptor.tryFire()) return false;

    const launchAngle = angleRad ?? aimAngleRad;
    if (!Number.isFinite(launchAngle)) {
      throw new Error(`disruptor angleRad must be finite, got ${launchAngle}.`);
    }

    const arrowId = nextArrowId++;
    const body = createBallisticBody({
      id: arrowId,
      originX: shotOrigin.x,
      originY: shotOrigin.y,
      angleRad: launchAngle,
      launchSpeed: DISRUPTOR_PROJECTILE_SPEED,
      windSensitivity: 0.2,
      gravityScale: 0,
      drag: 0,
    });

    activeArrows.push({
      body,
      isDisruptor: true,
      bowId: bowInventory.getActiveBowId(),
      material: 'steel',
      damage: 0,
      isCrit: false,
      headshotMultiplier: 1,
      canPierceArmor: true,
      maxHits: 1,
      isParryShot: false,
      parryCandidateIds: null,
      firedWithCloseThreat: false,
      aimAltitudeBand: 'mid',
      recordedShotOutcome: true,
      alreadyHitIds: new Set(),
    });

    events.emit('arrow:fired', {
      arrowId,
      bowId: bowInventory.getActiveBowId(),
      material: 'steel',
      isParryShot: false,
      quality: 'normal',
    });
    return true;
  };

  const selectBow = (id: BowId): boolean => {
    const prevBowId = bowInventory.getActiveBowId();
    const changed = bowInventory.selectBow(id);
    if (changed && id !== prevBowId) {
      // Cancel any in-progress draw so a fast bow's charge cannot be carried onto Bone Bow
      if (bowCharge.getState().isDrawing) {
        cancelDraw();
      }
      globalRecoveryRemainingSec = Math.min(
        globalRecoveryRemainingSec,
        QUICK_SWAP_RECOVERY_CAP_SEC,
      );
    }
    return changed;
  };

  const setFocusActive = (active: boolean): boolean => {
    if (active) {
      if (outcome !== 'ongoing' || hunterHealth.getState().isDead) {
        return false;
      }
      return parryAndFocus.beginFocus();
    }
    parryAndFocus.endFocus();
    return true;
  };

  const stepFixedTick = (dt: number = DEFAULT_FIXED_DT): void => {
    manualTickCount += 1;
    elapsedSimTimeSec += dt;
    const elapsedSec = Math.max(clock.getElapsedSimTime(), elapsedSimTimeSec);

    hunterHealth.step(dt);
    parryAndFocus.setLastBreathBonus(hunterHealth.getState().isLastBreath);
    if (!inAdvanceFrame) {
      parryAndFocus.step(dt);
    }

    if (outcome !== 'ongoing') {
      return;
    }

    const wind = hazardSystem.step(dt);
    if (globalRecoveryRemainingSec > 0) {
      globalRecoveryRemainingSec = Math.max(0, globalRecoveryRemainingSec - dt);
      if (globalRecoveryRemainingSec <= 1e-9) globalRecoveryRemainingSec = 0;
    }
    for (const key of ['hunter', 'willow', 'bone'] as const) {
      if (bowSpecificLockSec[key] > 0) {
        bowSpecificLockSec[key] = Math.max(0, bowSpecificLockSec[key] - dt);
        if (bowSpecificLockSec[key] <= 1e-9) bowSpecificLockSec[key] = 0;
      }
    }
    if (queuedDraw && getEffectiveRecoveryLockSec() === 0) {
      queuedDraw = false;
      if (!bowCharge.getState().isDrawing && quiver.canShootNow()) {
        notifiedDrawSoundThisDraw = false;
        bowCharge.beginDraw(getEffectiveFullDrawTimeSec());
      }
    }
    const chargeState = bowCharge.step(dt);
    const drawAlertThreshold =
      blindBellBoss && bossHasSpawned && blindBellBoss.getSnapshot().phase === 2
        ? BLIND_BELL_PHASE2_DRAW_ALERT_RATIO
        : BLIND_BELL_PHASE1_DRAW_ALERT_RATIO;
    if (
      chargeState.isDrawing &&
      chargeState.drawRatio >= drawAlertThreshold &&
      !notifiedDrawSoundThisDraw
    ) {
      notifiedDrawSoundThisDraw = true;
      notifyBossSound('draw_creak');
    }
    quiver.step(dt);
    disruptor.step(dt);
    funeralSystem.step(dt);
    const hasEligibleDivingCrow = crowSystem
      .getActiveCrows()
      .some(
        (c) =>
          c.aiState === 'orbit' &&
          !retreatingCrowIds.has(c.id) &&
          !funeralSystem.isCrowAtFuneral(c.id) &&
          (crowOrbitGraceRemaining.get(c.id) ?? 0) <= 0,
      );
    const tokenSpeedMult =
      specialBehaviors.getSnapshot().swarmBuffRemainingSec > 0 ? 2.0 : 1.0;
    tokenCoordinator.step(dt, {
      hasEligibleDivingCrow,
      speedMultiplier: tokenSpeedMult,
    });

    const activeBeforeSpawn = crowSystem.getActiveCrows();
    const spawnCommands = waveManager.step(dt, activeBeforeSpawn.length);
    for (const cmd of spawnCommands) {
      const baseX = rng.nextRange(5.8, 9.8);
      const x = encounter.mirrorHorizontal ? -baseX : baseX;
      const y = rng.nextRange(2.4, 4.4);
      const spawned = spawnCrowAt(cmd.crowId, x, y);
      if (cmd.nonHostile) {
        nonHostileCrowIds.add(spawned.id);
      }
      if (cmd.parryShowcase) {
        parryShowcaseCrowIds.add(spawned.id);
      }
    }

    // If a relic was stolen on this node, ensure a Thief crow is carrying it in-arena
    if (
      pendingStolenRelicId !== null &&
      relicCarrierCrowId === null &&
      !spawnedDedicatedRelicCarrier
    ) {
      spawnedDedicatedRelicCarrier = true;
      const carrierX = encounter.mirrorHorizontal ? -6.5 : 6.5;
      spawnCrowAt('thief', carrierX, 4.0);
    }

    // Boss I (Blind Bell) spawn & AI step
    if (blindBellBoss) {
      const waveStateBeforeBoss = waveManager.getState(
        crowSystem.getActiveCrows().length,
      );
      if (
        !bossHasSpawned &&
        (options.spawnBossImmediately || waveStateBeforeBoss.isVictory)
      ) {
        bossHasSpawned = true;
        const spawnedBoss = blindBellBoss.spawn();
        events.emit('boss:spawned', {
          bossId: 'blind_bell',
          maxHp: spawnedBoss.maxHp,
          x: spawnedBoss.x,
          y: spawnedBoss.y,
        });
      }

      if (bossHasSpawned && blindBellBoss.getSnapshot().active) {
        const bossEvents = blindBellBoss.step(dt, hunterOrigin);
        if (bossEvents.tolledBell) {
          const bSnap = blindBellBoss.getSnapshot();
          const activeCount = crowSystem.getActiveCrows().length;
          const allowedSummons = Math.max(
            0,
            Math.min(
              bossEvents.summonMinionCount,
              BLIND_BELL_PHASE2_MAX_MINIONS - activeCount,
            ),
          );
          events.emit('boss:bell_toll', {
            bossId: 'blind_bell',
            phase: bSnap.phase,
            summonedMinions: allowedSummons,
          });
          for (let m = 0; m < allowedSummons; m++) {
            const offset = m === 0 ? -1.4 : 1.4;
            spawnCrowAt('carrion', bSnap.x + offset, bSnap.y + 0.6);
          }
        }
        if (bossEvents.triggeredChainLock) {
          const chainSnap = blindBellBoss.getSnapshot();
          events.emit('boss:sound_lock', {
            bossId: 'blind_bell',
            source: 'chain_dive',
            targetX: hunterOrigin.x,
            targetY: hunterOrigin.y,
          });
          events.emit('boss:double_dive_chain', {
            bossId: 'blind_bell',
            diveStep: 2,
            gapSec: BLIND_BELL_DOUBLE_DIVE_GAP_SEC,
            x: chainSnap.x,
            y: chainSnap.y,
          });
        }
        if (bossEvents.struckHunter && bossEvents.damageToHunter > 0) {
          const dmg = hunterHealth.takeDamage(bossEvents.damageToHunter);
          if (dmg.applied) {
            if (dmg.enteredLastBreath && !dmg.died) {
              parryAndFocus.setLastBreathBonus(true);
              parryAndFocus.refillFocusFull();
            }
            events.emit('hunter:damaged', {
              damageTaken: dmg.damageTaken,
              absorbedByArmor: dmg.absorbedByArmor,
              hpAfter: dmg.hpAfter,
              died: dmg.died,
            });
            if (dmg.died) {
              parryAndFocus.setLastBreathBonus(false);
              parryAndFocus.endFocus();
              setOutcome('defeat');
              return;
            }
          }
        }
      }
    }
    // Update shriekers & thieves
    const currentActive = crowSystem.getActiveCrows();
    const unsilencedShriekers = new Set<number>();
    for (const c of currentActive) {
      if (c.archetypeId === 'shrieker' && c.aiState === 'orbit') {
        unsilencedShriekers.add(c.id);
      }
    }
    specialBehaviors.stepShriekers(dt, unsilencedShriekers);
    const escapedThieves = specialBehaviors.stepThiefEscapes(dt);
    for (const escaped of escapedThieves) {
      tokenCoordinator.forceBreakToken(escaped.thiefId);
      diveCurves.delete(escaped.thiefId);
      crowPositions.delete(escaped.thiefId);
      crowOrbits.delete(escaped.thiefId);
      crowOrbitGraceRemaining.delete(escaped.thiefId);
      retreatingCrowIds.delete(escaped.thiefId);
      crowFeintFlags.delete(escaped.thiefId);
      embeddedArrows.consumeAllArrows(escaped.thiefId);
      crowSystem.removeCrow(escaped.thiefId);
    }
    const swarmSpeedMult =
      specialBehaviors.getSnapshot().swarmSpeedMultiplier *
      activeRelicModifiers.swarmSpeedMultiplier;
    const adaptation = flockMemory.getAdaptationProfile();
    const activeFuneralSites = funeralSystem.getActiveSites();

    // Update crows & tokens
    for (const crow of crowSystem.getActiveCrows()) {
      const weight = embeddedArrows.getWeightModifiers(crow.id);
      const isRetreating = retreatingCrowIds.has(crow.id);
      const isAtFuneral = funeralSystem.isCrowAtFuneral(crow.id);

      const graceRem = crowOrbitGraceRemaining.get(crow.id) ?? 0;
      if (graceRem > 0) {
        const nextGrace = Math.max(0, graceRem - dt);
        if (nextGrace <= 1e-9) {
          crowOrbitGraceRemaining.delete(crow.id);
        } else {
          crowOrbitGraceRemaining.set(crow.id, nextGrace);
        }
      }
      const inInitialGrace = (crowOrbitGraceRemaining.get(crow.id) ?? 0) > 0;

      // Impact-time separation guard prevents simultaneous dual dives slamming within 0.45s
      const candidateProfile = crowSystem.getProfile(crow.archetypeId);
      const candidateImpactEta =
        diveTelegraphSec +
        diveDurationSec /
          Math.max(
            0.25,
            candidateProfile.tokenSpeedMultiplier *
              weight.speedMultiplier *
              swarmSpeedMult *
              adaptation.diveSpeedBonusMultiplier,
          );
      const collidesWithActiveDiveImpact = crowSystem
        .getActiveCrows()
        .some(
          (other) =>
            other.id !== crow.id &&
            (other.aiState === 'diving' || other.aiState === 'telegraph') &&
            Number.isFinite(other.timeToImpactSec) &&
            Math.abs(other.timeToImpactSec - candidateImpactEta) <
              DIVE_IMPACT_SEPARATION_SEC,
        );

      if (
        crow.aiState === 'orbit' &&
        !nonHostileCrowIds.has(crow.id) &&
        !isRetreating &&
        !isAtFuneral &&
        !inInitialGrace &&
        !collidesWithActiveDiveImpact &&
        tokenCoordinator.requestToken(crow.id)
      ) {
        const started = crowSystem.beginDive(crow.id, diveTelegraphSec);
        if (started) {
          const profile = crowSystem.getProfile(crow.archetypeId);
          const willFeint =
            profile.canFeint &&
            rng.chance(
              Math.min(
                0.65,
                nodePacing.scoutBaseFeintChance + adaptation.extraFeintChance,
              ),
            );
          crowFeintFlags.set(crow.id, willFeint);

          const startPos = crowPositions.get(crow.id) ?? { x: crow.x, y: crow.y };
          diveCurves.set(
            crow.id,
            createDiveCurve({
              start: startPos,
              target: hunterOrigin,
              arcHeightM: 2.2,
              altitudeSagM: weight.diveAltitudeSagM,
            }),
          );
        }
      }

      const stepped = crowSystem.stepCrow(crow.id, dt, {
        speedMultiplier:
          weight.speedMultiplier *
          swarmSpeedMult *
          adaptation.diveSpeedBonusMultiplier,
        diveDurationSec,
        triggerFeint: crowFeintFlags.get(crow.id) === true,
      });
      if (!stepped) continue;

      if (stepped.aiState === 'feint_retreat') {
        tokenCoordinator.releaseToken(crow.id);
        diveCurves.delete(crow.id);
        crowFeintFlags.delete(crow.id);
        retreatingCrowIds.add(crow.id);
      }

      if (stepped.aiState === 'diving') {
        if (
          enableParryShowcase &&
          !parryShowcaseTriggered &&
          parryShowcaseCrowIds.has(crow.id) &&
          stepped.timeToImpactSec > 0 &&
          stepped.timeToImpactSec <= PARRY_WINDOW_SEC
        ) {
          parryShowcaseTriggered = true;
          parryShowcaseRemainingRealSec = PARRY_SHOWCASE_MAX_REAL_SEC;
          const scPos = crowPositions.get(crow.id) ?? {
            x: stepped.x,
            y: stepped.y,
          };
          events.emit('onboarding:parry_showcase', {
            crowId: crow.id,
            x: scPos.x,
            y: scPos.y,
          });
        }
        const curve = diveCurves.get(crow.id);
        if (curve) {
          const sample = sampleCubicBezier(
            curve,
            warpDiveProgressForStoopSnap(stepped.diveProgress),
          );
          crowPositions.set(crow.id, {
            x: sample.x,
            y: Math.min(CROW_ORBIT_MAX_Y, sample.y),
          });
        }
        if (stepped.diveProgress >= 1) {
          const profile = crowSystem.getProfile(crow.archetypeId);
          tokenCoordinator.releaseToken(crow.id);
          diveCurves.delete(crow.id);
          crowFeintFlags.delete(crow.id);
          retreatingCrowIds.add(crow.id);

          if (crow.archetypeId === 'thief') {
            const stolen = quiver.stealSteelArrow(1);
            if (stolen > 0) {
              specialBehaviors.triggerThiefSteal(crow.id, 'steel_arrow');
            }
          }

          if (profile.damageToHunter > 0) {
            const dmg = hunterHealth.takeDamage(profile.damageToHunter);
            if (dmg.applied) {
              parryShowcaseRemainingRealSec = 0;
              if (dmg.enteredLastBreath && !dmg.died) {
                parryAndFocus.setLastBreathBonus(true);
                parryAndFocus.refillFocusFull();
              }
              events.emit('hunter:damaged', {
                damageTaken: dmg.damageTaken,
                absorbedByArmor: dmg.absorbedByArmor,
                hpAfter: dmg.hpAfter,
                died: dmg.died,
              });
              if (dmg.died) {
                parryAndFocus.setLastBreathBonus(false);
                parryAndFocus.endFocus();
                setOutcome('defeat');
                return;
              }
            }
          }
          // Brief post-contact recovery while retreating back to sky orbit
          crowSystem.applyStun(crow.id, 0.5);
        }
      } else if (
        stepped.aiState === 'orbit' ||
        stepped.aiState === 'feint_retreat' ||
        retreatingCrowIds.has(crow.id)
      ) {
        const orbit = crowOrbits.get(crow.id);
        const cur = crowPositions.get(crow.id) ?? { x: stepped.x, y: stepped.y };
        if (orbit) {
          const isRetreatOrFuneral =
            retreatingCrowIds.has(crow.id) ||
            stepped.aiState === 'feint_retreat' ||
            isAtFuneral;
          if (isRetreatOrFuneral) {
            orbit.hoverPauseRemainingSec = 0;
            orbit.phaseRad +=
              dt * orbit.angularSpeed * weight.speedMultiplier * swarmSpeedMult;
          } else if (orbit.hoverPauseRemainingSec > 0) {
            orbit.hoverPauseRemainingSec = Math.max(
              0,
              orbit.hoverPauseRemainingSec - dt,
            );
            orbit.hoverBreathPhaseRad += dt * 2.2;
          } else {
            orbit.phaseRad +=
              dt * orbit.angularSpeed * weight.speedMultiplier * swarmSpeedMult;
            const absCos = Math.abs(Math.cos(orbit.phaseRad));
            if (absCos < 0.72) {
              orbit.hoverArmed = true;
            } else if (orbit.hoverArmed && absCos >= 0.96) {
              const hoverRange = computeNodeHoverPauseRange(
                encounter.nodeId,
                crow.archetypeId,
              );
              orbit.hoverPauseRemainingSec = rng.nextRange(
                hoverRange.minSec,
                hoverRange.maxSec,
              );
              orbit.hoverArmed = false;
              orbit.hoverBreathPhaseRad = 0;
            }
          }

          let targetX: number;
          let targetY: number;

          const funeralSite = isAtFuneral
            ? activeFuneralSites.find((s) => s.gatheredCrowIds.includes(crow.id))
            : undefined;

          if (funeralSite && !retreatingCrowIds.has(crow.id)) {
            targetX = funeralSite.x + Math.cos(orbit.phaseRad * 1.6) * 0.85;
            targetY =
              funeralSite.y + 0.6 + Math.sin(orbit.phaseRad * 1.6) * 0.45;
          } else {
            const adaptedCenterY = Math.max(
              1.8,
              Math.min(
                CROW_ORBIT_MAX_Y - 0.4,
                orbit.centerY + adaptation.preferredAltitudeShift * 0.8,
              ),
            );
            const hoverBobY =
              orbit.hoverPauseRemainingSec > 0
                ? Math.sin(orbit.hoverBreathPhaseRad) * 0.09
                : 0;
            targetX = orbit.centerX + Math.cos(orbit.phaseRad) * orbit.radiusX;
            targetY = Math.max(
              1.8,
              Math.min(
                CROW_ORBIT_MAX_Y,
                adaptedCenterY +
                  Math.sin(orbit.phaseRad * 1.35) * orbit.radiusY +
                  hoverBobY,
              ),
            );
          }

          const dx = targetX - cur.x;
          const dy = targetY - cur.y;
          const dist = Math.hypot(dx, dy);

          if (retreatingCrowIds.has(crow.id) || stepped.aiState === 'feint_retreat') {
            const retreatStep = Math.min(dist, 12.0 * dt);
            if (dist > 1e-4) {
              crowPositions.set(crow.id, {
                x: cur.x + (dx / dist) * retreatStep,
                y: cur.y + (dy / dist) * retreatStep,
              });
            }
            if (dist <= 0.45) {
              retreatingCrowIds.delete(crow.id);
            }
          } else {
            const blend = 1 - Math.exp(-4.5 * dt);
            crowPositions.set(crow.id, {
              x: cur.x + dx * blend,
              y: cur.y + dy * blend,
            });
          }
        }
      }
    }

    // Step arrows & resolve collisions (hoist target arrays out of arrow loop)
    if (activeArrows.length > 0) {
      const env = { windForce: wind.currentForce };
      const buildSnapshotTargets = (): {
        hazardTargets: { id: number; active: boolean; x: number; y: number }[];
        hitboxTargets: CrowHitboxTarget[];
      } => {
        const crows = crowSystem.getActiveCrows();
        const hazardTargets = new Array<{
          id: number;
          active: boolean;
          x: number;
          y: number;
        }>(crows.length);
        const hitboxTargets = new Array<CrowHitboxTarget>(crows.length);

        for (let idx = 0; idx < crows.length; idx++) {
          const c = crows[idx]!;
          const p = crowSystem.getProfile(c.archetypeId);
          const pos = crowPositions.get(c.id) ?? { x: c.x, y: c.y };
          hazardTargets[idx] = { id: c.id, active: true, x: pos.x, y: pos.y };
          hitboxTargets[idx] = {
            id: c.id,
            active: true,
            x: pos.x,
            y: pos.y,
            facingX: c.facingX,
            bodyRadius: p.hitboxRadius,
            headHitboxRatio: p.headHitboxRatio,
            hasFrontArmor: c.frontArmorIntact,
          };
        }

        return { hazardTargets, hitboxTargets };
      };

      let { hazardTargets, hitboxTargets } = buildSnapshotTargets();
      let targetsDirty = false;

      for (let i = activeArrows.length - 1; i >= 0; i--) {
        const arrow = activeArrows[i];
        if (!arrow) continue;

        if (targetsDirty) {
          ({ hazardTargets, hitboxTargets } = buildSnapshotTargets());
          targetsDirty = false;
        }

        stepBallisticBodyInPlace(arrow.body, env, dt);
        const start: Vec2 = { x: arrow.body.prevX, y: arrow.body.prevY };
        const end: Vec2 = { x: arrow.body.x, y: arrow.body.y };

        // Check interactive hazards
        const triggeredHazard = hazardSystem.tryTriggerHazardBySegment(
          start,
          end,
          hazardTargets,
        );
        if (triggeredHazard) {
          arrow.recordedShotOutcome = true;
          const hazardDef = hazardSystem
            .getHazards()
            .find((h) => h.id === triggeredHazard.hazardId);
          const hx = hazardDef?.x ?? end.x;
          const hy = hazardDef?.y ?? end.y;
          for (const affected of triggeredHazard.affectedTargets) {
            const targetCrow = crowSystem.getCrow(affected.targetId);
            if (!targetCrow) continue;
            const pos = crowPositions.get(affected.targetId) ?? {
              x: targetCrow.x,
              y: targetCrow.y,
            };
            const out = crowSystem.applyDamage(affected.targetId, affected.damage, {
              cause: 'hazard',
              breaksFrontArmor: affected.breaksFrontArmor,
            });
            if (targetCrow.aiState !== 'silenced') {
              crowSystem.applyStun(affected.targetId, affected.stunSec);
            }
            if (out?.died) {
              handleCrowDeath(
                affected.targetId,
                targetCrow.archetypeId,
                pos.x,
                pos.y,
                'hazard',
                out.spawnedMiniCount,
              );
              targetsDirty = true;
            } else if (out?.armorBroken) {
              targetsDirty = true;
            }
          }
          // Node 4 hazards (lantern / cracked_rock) also blast Blind Bell if in range
          if (blindBellBoss && bossHasSpawned) {
            const bSnap = blindBellBoss.getSnapshot();
            if (bSnap.active) {
              const inHazardRange =
                triggeredHazard.kind === 'lantern'
                  ? Math.hypot(bSnap.x - hx, bSnap.y - hy) <=
                    LANTERN_EXPLOSION_RADIUS_M + bSnap.bodyRadius
                  : Math.abs(bSnap.x - hx) <=
                      CRACKED_ROCK_HALF_WIDTH_M + bSnap.bodyRadius &&
                    bSnap.y <= hy + bSnap.bodyRadius;
              if (inHazardRange) {
                const hazardBossDmg =
                  triggeredHazard.kind === 'lantern'
                    ? LANTERN_EXPLOSION_DAMAGE
                    : CRACKED_ROCK_DAMAGE;
                const dmgRes = blindBellBoss.applyDamage(hazardBossDmg);
                if (dmgRes.applied) {
                  events.emit('arrow:hit', {
                    arrowId: arrow.body.id,
                    targetId: BOSS_PARRY_THREAT_ID,
                    zone: 'body',
                    damage: dmgRes.effectiveDamage,
                    isCrit: false,
                    ricocheted: false,
                    knockbackApplied: 0.4,
                    died: dmgRes.died,
                    armorBroken: false,
                    embeddedCount: 0,
                  });
                  if (dmgRes.died) {
                    const deadBoss = blindBellBoss.getSnapshot();
                    events.emit('boss:died', {
                      bossId: 'blind_bell',
                      x: deadBoss.x,
                      y: deadBoss.y,
                    });
                  }
                }
              }
            }
          }
          events.emit('hazard:triggered', {
            hazardId: triggeredHazard.hazardId,
            kind: triggeredHazard.kind,
            x: hx,
            y: hy,
            affectedCount: triggeredHazard.affectedTargets.length,
            fogClearDurationSec: triggeredHazard.fogClearDurationSec,
          });
          arrow.body.active = false;
        }

        // Check Boss I (Blind Bell) — Cracked Bronze Bell weak spot & main body
        if (arrow.body.active && blindBellBoss && bossHasSpawned) {
          const bSnap = blindBellBoss.getSnapshot();
          if (bSnap.active) {
            const bellHit = intersectSegmentCircle(start, end, {
              x: bSnap.bellX,
              y: bSnap.bellY,
              radius: bSnap.bellRadius,
            });
            if (bellHit && arrow.isDisruptor) {
              if (blindBellBoss.triggerBellDeafen()) {
                parryAndFocus.triggerMicroHitStop(PIN_SHATTER_HIT_STOP_SEC);
                const afterDeafen = blindBellBoss.getSnapshot();
                events.emit('boss:deafened', {
                  bossId: 'blind_bell',
                  durationSec: afterDeafen.deafenedRemainingSec,
                  x: afterDeafen.bellX,
                  y: afterDeafen.bellY,
                });
                events.emit('disruptor:impact', {
                  primaryTargetId: BOSS_PARRY_THREAT_ID,
                  triggeredPinShatter: true,
                  primaryDamage: 0,
                  splashCount: 0,
                });
              }
              arrow.body.active = false;
            } else {
              const bodyHit =
                bellHit ??
                intersectSegmentCircle(start, end, {
                  x: bSnap.x,
                  y: bSnap.y,
                  radius: bSnap.bodyRadius,
                });
              // Let a Disruptor bolt aimed straight at the dangling bell pass through
              // the boss's front belly/wing arc on this tick so it rings the bell cleanly.
              let disruptorHeadingToBell = false;
              if (arrow.isDisruptor && !bellHit && bodyHit) {
                const segDx = end.x - start.x;
                const segDy = end.y - start.y;
                const segLen = Math.hypot(segDx, segDy);
                if (segLen > 1e-6) {
                  const lookahead = bSnap.bodyRadius * 2.2;
                  const rayEnd = {
                    x: end.x + (segDx / segLen) * lookahead,
                    y: end.y + (segDy / segLen) * lookahead,
                  };
                  disruptorHeadingToBell =
                    intersectSegmentCircle(start, rayEnd, {
                      x: bSnap.bellX,
                      y: bSnap.bellY,
                      radius: bSnap.bellRadius,
                    }) !== null;
                }
              }
              if (bodyHit && !disruptorHeadingToBell) {
                // Hit-validated Boss I Parry: protects hunter, refunds +1 Steel Arrow, does NOT bypass 0.35x resistance
                let bossParryHit = false;
                if (
                  !arrow.isDisruptor &&
                  bSnap.state === 'lightning_dive' &&
                  bSnap.timeToImpactSec > 0 &&
                  (bSnap.timeToImpactSec <= PARRY_WINDOW_SEC ||
                    arrow.parryCandidateIds?.has(BOSS_PARRY_THREAT_ID))
                ) {
                  const pRes = parryAndFocus.evaluateParryShot([
                    {
                      threatId: BOSS_PARRY_THREAT_ID,
                      timeToImpactSec: Math.min(
                        PARRY_WINDOW_SEC,
                        bSnap.timeToImpactSec,
                      ),
                    },
                  ]);
                  if (pRes.triggered) {
                    bossParryHit = true;
                    arrow.isParryShot = true;
                    disruptor.reduceCooldown(pRes.disruptorCooldownReductionSec);
                    quiver.refundArrows(1);
                    if (blindBellBoss.onParried(hunterOrigin)) {
                      const afterParry = blindBellBoss.getSnapshot();
                      if (
                        afterParry.isDoubleDiveChain &&
                        afterParry.diveStep === 2
                      ) {
                        events.emit('boss:double_dive_chain', {
                          bossId: 'blind_bell',
                          diveStep: 2,
                          gapSec: BLIND_BELL_DOUBLE_DIVE_GAP_SEC,
                          x: afterParry.x,
                          y: afterParry.y,
                        });
                      }
                    }
                    events.emit('parry:triggered', {
                      threatId: BOSS_PARRY_THREAT_ID,
                      arrowRefundCount: 1,
                    });
                  }
                }
                const rawDmg = arrow.isDisruptor
                  ? 10
                  : arrow.damage * (bellHit ? 1.25 : 1.0);
                const dmgRes = blindBellBoss.applyDamage(rawDmg, {
                  isParry: bossParryHit,
                });
                if (dmgRes.applied) {
                  if (!arrow.recordedShotOutcome) {
                    arrow.recordedShotOutcome = true;
                  }
                  if (dmgRes.wasDeafened || bellHit) {
                    parryAndFocus.triggerMicroHitStop(MICRO_HIT_STOP_SEC);
                  }
                  if (arrow.isDisruptor) {
                    events.emit('disruptor:impact', {
                      primaryTargetId: BOSS_PARRY_THREAT_ID,
                      triggeredPinShatter: false,
                      primaryDamage: dmgRes.effectiveDamage,
                      splashCount: 0,
                    });
                  } else {
                    events.emit('arrow:hit', {
                      arrowId: arrow.body.id,
                      targetId: BOSS_PARRY_THREAT_ID,
                      zone: bellHit ? 'head' : 'body',
                      damage: dmgRes.effectiveDamage,
                      isCrit: arrow.isCrit || dmgRes.wasDeafened,
                      ricocheted: false,
                      knockbackApplied: 0.4,
                      died: dmgRes.died,
                      armorBroken: false,
                      embeddedCount: 0,
                    });
                  }
                  if (dmgRes.enteredPhase2) {
                    events.emit('boss:phase_changed', {
                      bossId: 'blind_bell',
                      phase: 2,
                    });
                  }
                  if (dmgRes.stunBreakTriggered) {
                    events.emit('boss:stun_break', {
                      bossId: 'blind_bell',
                      x: bSnap.x,
                      y: bSnap.y,
                    });
                  }
                  if (dmgRes.died) {
                    quiver.onNormalKill();
                    events.emit('boss:died', {
                      bossId: 'blind_bell',
                      x: bSnap.x,
                      y: bSnap.y,
                    });
                  }
                }
                arrow.body.active = false;
              }
            }
          }
        }

        if (arrow.body.active) {
          const hits = findSweptArrowHits(start, end, hitboxTargets, {
            alreadyHitIds: arrow.alreadyHitIds,
            maxHits: arrow.maxHits - arrow.alreadyHitIds.size,
            fallbackAngleRad: arrow.body.angleRad,
            bodyRadiusPadding: arrow.isDisruptor
              ? 0
              : arrow.isParryShot
                ? ARROW_BODY_PADDING_PARRY_M
                : arrow.bowId === 'bone'
                  ? ARROW_BODY_PADDING_BONE_M
                  : ARROW_BODY_PADDING_NORMAL_M,
            headRadiusPadding: arrow.isDisruptor ? 0 : ARROW_HEAD_PADDING_M,
          });

          for (const hit of hits) {
            arrow.alreadyHitIds.add(hit.targetId);
            const targetCrow = crowSystem.getCrow(hit.targetId);
            if (!targetCrow || targetCrow.aiState === 'dead') continue;
            const pos = crowPositions.get(hit.targetId) ?? {
              x: targetCrow.x,
              y: targetCrow.y,
            };

            if (arrow.isDisruptor) {
              const embeddedCount = embeddedArrows.getCount(hit.targetId);
              const nearbyTargets = crowSystem.getActiveCrows().map((c) => {
                const p = crowPositions.get(c.id) ?? { x: c.x, y: c.y };
                return {
                  id: c.id,
                  active: true,
                  x: p.x,
                  y: p.y,
                  isShrieker: c.archetypeId === 'shrieker',
                };
              });
              const impact = disruptor.resolveImpact({
                primaryTargetId: hit.targetId,
                impactX: pos.x,
                impactY: pos.y,
                primaryHasFrontArmor: targetCrow.frontArmorIntact,
                embeddedArrowCount: embeddedCount,
                nearbyTargets,
              });

              tokenCoordinator.forceBreakToken(hit.targetId);
              diveCurves.delete(hit.targetId);
              crowFeintFlags.delete(hit.targetId);
              funeralSystem.disruptSiteByCrow(hit.targetId);
              crowSystem.applyStun(hit.targetId, impact.primaryStunSec);

              if (impact.triggeredPinShatter) {
                embeddedArrows.consumeAllArrows(hit.targetId);
                parryAndFocus.triggerMicroHitStop(PIN_SHATTER_HIT_STOP_SEC);
              }

              const primaryOut = crowSystem.applyDamage(
                hit.targetId,
                impact.primaryDamage,
                {
                  cause: impact.triggeredPinShatter ? 'pin_shatter' : 'normal',
                  breaksFrontArmor: impact.exposesArmoredBack,
                },
              );
              if (primaryOut?.died) {
                handleCrowDeath(
                  hit.targetId,
                  targetCrow.archetypeId,
                  pos.x,
                  pos.y,
                  impact.triggeredPinShatter ? 'pin_shatter' : 'normal',
                  primaryOut.spawnedMiniCount,
                );
                if (impact.triggeredPinShatter) {
                  quiver.onPinShatterKill(impact.consumedEmbeddedArrows);
                }
                targetsDirty = true;
              }

              for (const splash of impact.splashHits) {
                const splashCrow = crowSystem.getCrow(splash.targetId);
                if (!splashCrow) continue;
                const sPos = crowPositions.get(splash.targetId) ?? {
                  x: splashCrow.x,
                  y: splashCrow.y,
                };
                const sOut = crowSystem.applyDamage(
                  splash.targetId,
                  splash.damage,
                  { cause: 'pin_shatter' },
                );
                crowSystem.applyStun(splash.targetId, splash.stunSec);
                if (sOut?.died) {
                  handleCrowDeath(
                    splash.targetId,
                    splashCrow.archetypeId,
                    sPos.x,
                    sPos.y,
                    'pin_shatter',
                    sOut.spawnedMiniCount,
                  );
                  targetsDirty = true;
                }
              }

              for (const shriekerId of impact.silencedShriekerIds) {
                crowSystem.applySilence(
                  shriekerId,
                  disruptor.getState().silenceShriekersSec,
                );
              }

              events.emit('disruptor:impact', {
                primaryTargetId: hit.targetId,
                triggeredPinShatter: impact.triggeredPinShatter,
                primaryDamage: impact.primaryDamage,
                splashCount: impact.splashHits.length,
              });
              arrow.body.active = false;
              break;
            }

            // Hit-validated Crow Parry (works for BOTH steel AND twig arrows on real hitbox hit!)
            let crowParryHit = false;
            if (
              targetCrow.aiState === 'diving' &&
              targetCrow.timeToImpactSec > 0 &&
              (targetCrow.timeToImpactSec <= PARRY_WINDOW_SEC ||
                arrow.parryCandidateIds?.has(hit.targetId))
            ) {
              const pRes = parryAndFocus.evaluateParryShot([
                {
                  threatId: hit.targetId,
                  timeToImpactSec: Math.min(
                    PARRY_WINDOW_SEC,
                    targetCrow.timeToImpactSec,
                  ),
                },
              ]);
              if (pRes.triggered) {
                crowParryHit = true;
                arrow.isParryShot = true;
                disruptor.reduceCooldown(pRes.disruptorCooldownReductionSec);
                quiver.onParryHit();
                tokenCoordinator.forceBreakToken(hit.targetId);
                diveCurves.delete(hit.targetId);
                crowFeintFlags.delete(hit.targetId);
                retreatingCrowIds.add(hit.targetId);
                crowSystem.applyStun(hit.targetId, 0.9);
                events.emit('parry:triggered', {
                  threatId: hit.targetId,
                  arrowRefundCount: pRes.arrowRefundCount,
                });
              }
            }

            const bow = bowInventory.getProfile(arrow.bowId);
            const armorRes = resolveArmorInteraction(
              bow,
              hit.zone === 'front_armor',
              arrow.canPierceArmor,
              arrow.isParryShot || crowParryHit,
            );
            const zoneMult = hit.zone === 'head' ? arrow.headshotMultiplier : 1;
            const funeralMult = funeralSystem.getDamageMultiplierForCrow(
              hit.targetId,
            );
            const parryDmgMult = crowParryHit
              ? activeRelicModifiers.parryDamageMultiplier
              : 1.0;
            const finalDamage =
              arrow.damage *
              parryDmgMult *
              armorRes.damageMultiplier *
              zoneMult *
              funeralMult;

            if (!armorRes.ricocheted) {
              funeralSystem.disruptSiteByCrow(hit.targetId);
            }

            const dmgOut = crowSystem.applyDamage(hit.targetId, finalDamage, {
              cause: arrow.isParryShot ? 'parry' : 'normal',
              breaksFrontArmor: armorRes.shattersArmor,
            });
            if (dmgOut?.armorBroken || armorRes.shattersArmor) {
              targetsDirty = true;
            }

            let embeddedCount = embeddedArrows.getCount(hit.targetId);
            let knockbackApplied = 0;

            if (dmgOut && !dmgOut.died && !armorRes.ricocheted) {
              recoverStolenRelicFromCrow(hit.targetId);
              embeddedArrows.embedArrow({
                targetId: hit.targetId,
                arrowId: arrow.body.id,
                material: arrow.material,
                localOffsetX: hit.point.x - pos.x,
                localOffsetY: hit.point.y - pos.y,
                impactAngleRad: hit.impactAngleRad,
                embeddedAtSec: elapsedSec,
              });
              embeddedCount = embeddedArrows.getCount(hit.targetId);

              // Physical knockback & dive stopping power (twig arrows cap knockback so Bone Twig can't free-stagger)
              const effectiveKnockback =
                arrow.material === 'twig'
                  ? Math.min(bow.knockback, 2.0)
                  : bow.knockback;
              const pushDist = Math.min(1.5, effectiveKnockback * 0.24);
              const dirX = Math.cos(hit.impactAngleRad);
              const dirY = Math.sin(hit.impactAngleRad);
              const pushedX = Math.max(-10.5, Math.min(10.5, pos.x + dirX * pushDist));
              const pushedY = Math.max(
                0.4,
                Math.min(CROW_ORBIT_MAX_Y, pos.y + dirY * pushDist * 0.65),
              );
              crowPositions.set(hit.targetId, { x: pushedX, y: pushedY });
              knockbackApplied = pushDist;

              // Heavy bow, headshot, or crit breaks a diving crow's momentum
              const breaksMomentum =
                hit.zone === 'head' || arrow.isCrit || effectiveKnockback >= 3.0;
              if (targetCrow.aiState === 'diving' && breaksMomentum) {
                tokenCoordinator.forceBreakToken(hit.targetId);
                diveCurves.delete(hit.targetId);
                crowFeintFlags.delete(hit.targetId);
                retreatingCrowIds.add(hit.targetId);
                crowSystem.applyStun(hit.targetId, 0.45);
              } else if (targetCrow.aiState === 'diving') {
                crowSystem.staggerDive(
                  hit.targetId,
                  DIVE_BODY_HIT_BRAKE_PROGRESS,
                  diveDurationSec,
                );
              }
            }

            if (!armorRes.ricocheted && hit.zone === 'head') {
              parryAndFocus.triggerMicroHitStop(HEADSHOT_HIT_STOP_SEC);
              parryAndFocus.refundFocus(HEADSHOT_FOCUS_REFUND_SEC);
            } else if (
              !armorRes.ricocheted &&
              (arrow.isCrit || armorRes.shattersArmor)
            ) {
              parryAndFocus.triggerMicroHitStop(MICRO_HIT_STOP_SEC);
            }

            events.emit('arrow:hit', {
              arrowId: arrow.body.id,
              targetId: hit.targetId,
              zone: hit.zone,
              damage: finalDamage,
              isCrit: arrow.isCrit,
              ricocheted: armorRes.ricocheted,
              knockbackApplied,
              died: dmgOut?.died ?? false,
              armorBroken: dmgOut?.armorBroken ?? false,
              embeddedCount,
            });

            if (!arrow.recordedShotOutcome) {
              arrow.recordedShotOutcome = true;
              flockMemory.recordShot({
                bowId: arrow.bowId,
                hit: true,
                wasHeadshot: hit.zone === 'head',
                aimAltitudeBand: arrow.aimAltitudeBand,
              });
            }

            if (dmgOut?.died) {
              handleCrowDeath(
                hit.targetId,
                targetCrow.archetypeId,
                pos.x,
                pos.y,
                arrow.isParryShot ? 'parry' : 'normal',
                dmgOut.spawnedMiniCount,
              );
              quiver.onNormalKill();
              if (
                mercy.extraArrowRefundOnKill &&
                quiver.getState().steelArrows <= 1
              ) {
                quiver.refundArrows(1);
              }
              targetsDirty = true;
            }

            if (armorRes.ricocheted || arrow.alreadyHitIds.size >= arrow.maxHits) {
              arrow.body.active = false;
              break;
            }
          }
        }

        if (!arrow.body.active) {
          if (!arrow.isDisruptor && !arrow.recordedShotOutcome) {
            arrow.recordedShotOutcome = true;
            flockMemory.recordShot({
              bowId: arrow.bowId,
              hit: false,
              wasHeadshot: false,
              aimAltitudeBand: arrow.aimAltitudeBand,
            });
            if (
              activeRelicModifiers.crackArmorOnCloseMiss &&
              arrow.firedWithCloseThreat
            ) {
              hunterHealth.crackArmor(1);
            }
          }
          activeArrows.splice(i, 1);
        }
      }
    }

    const remainingActiveCount = crowSystem.getActiveCrows().length;
    const bossStillAlive =
      blindBellBoss !== null &&
      (!bossHasSpawned || blindBellBoss.getSnapshot().state !== 'dead');
    if (
      waveManager.getState(remainingActiveCount).isVictory &&
      !bossStillAlive
    ) {
      hunterHealth.onNodeVictory();
      setOutcome('victory');
    } else if (hunterHealth.getState().isDead) {
      setOutcome('defeat');
    }
  };

  const advanceFrame = (rawDeltaSec: number): ClockAdvanceResult => {
    parryAndFocus.setLastBreathBonus(hunterHealth.getState().isLastBreath);
    if (Number.isFinite(rawDeltaSec) && rawDeltaSec > 0) {
      const clampedRealDt = Math.min(rawDeltaSec, DEFAULT_MAX_FRAME_DELTA);
      parryAndFocus.stepRealTime(clampedRealDt);
      if (parryShowcaseRemainingRealSec > 0) {
        if (bowCharge.getState().isDrawing) {
          // Keep hunter's draw responsive in real time while the diving crow hangs at 0.20x
          bowCharge.step(clampedRealDt * (1 - PARRY_SHOWCASE_TIME_SCALE));
        }
        parryShowcaseRemainingRealSec = Math.max(
          0,
          parryShowcaseRemainingRealSec - clampedRealDt,
        );
      }
    }
    const baseScale = parryAndFocus.getState().recommendedTimeScale;
    const effectiveScale =
      baseScale === 0
        ? 0
        : parryShowcaseRemainingRealSec > 0
          ? Math.min(PARRY_SHOWCASE_TIME_SCALE, baseScale)
          : baseScale;
    clock.setTimeScale(effectiveScale);
    const epochAtStart = resetEpoch;
    inAdvanceFrame = true;
    try {
      return clock.advance(rawDeltaSec, (fixedDt) => {
        if (resetEpoch !== epochAtStart) return;
        stepFixedTick(fixedDt);
      });
    } finally {
      inAdvanceFrame = false;
    }
  };

  const resetForRetry = (): void => {
    resetEpoch += 1;
    outcome = 'ongoing';
    manualTickCount = 0;
    elapsedSimTimeSec = 0;
    drawStartedAsTwig = false;
    clock.reset();
    bowCharge.cancelDraw();
    bowInventory.selectBow(initialActiveBowId);
    pendingStolenRelicId = initialStolenRelicId;
    applyRelicModifiersLive(initialRelicModifiers);
    quiver.reset();
    embeddedArrows.reset();
    disruptor.resetCooldown();
    parryAndFocus.reset();
    hunterHealth.resetForRetry({ armorCharges: initialArmorCharges });
    hazardSystem.reset();
    tokenCoordinator.reset();
    crowSystem.reset();
    specialBehaviors.reset();
    funeralSystem.reset();
    flockMemory.reset();
    waveManager.reset();
    activeArrows.length = 0;
    diveCurves.clear();
    crowPositions.clear();
    crowOrbits.clear();
    crowOrbitGraceRemaining.clear();
    retreatingCrowIds.clear();
    crowFeintFlags.clear();
    relicCarrierCrowId = null;
    spawnedDedicatedRelicCarrier = false;
    blindBellBoss?.reset();
    bossHasSpawned = false;
    notifiedDrawSoundThisDraw = false;
    globalRecoveryRemainingSec = 0;
    recoveryLockTotalSec = 0;
    queuedDraw = false;
    bowSpecificLockSec.hunter = 0;
    bowSpecificLockSec.willow = 0;
    bowSpecificLockSec.bone = 0;
    nonHostileCrowIds.clear();
    parryShowcaseCrowIds.clear();
    parryShowcaseTriggered = false;
    parryShowcaseRemainingRealSec = 0;
  };

  const getSnapshot = (): ArenaSnapshot => {
    const crows = crowSystem.getActiveCrows().map((c) => {
      const pos = crowPositions.get(c.id);
      if (!pos) return c;
      return Object.freeze({ ...c, x: pos.x, y: pos.y });
    });
    const embeddedCounts: Record<number, number> = {};
    const embeddedArrowsByCrow: Record<number, readonly EmbeddedArrowRecord[]> = {};
    for (const c of crows) {
      const arrows = embeddedArrows.getArrows(c.id);
      embeddedCounts[c.id] = arrows.length;
      embeddedArrowsByCrow[c.id] = arrows;
    }

    const activeBow = bowInventory.getActiveBow();
    const quiverSnap = quiver.getState();

    return {
      tick: Math.max(clock.getTickCount(), manualTickCount),
      elapsedSimTime: Math.max(clock.getElapsedSimTime(), elapsedSimTimeSec),
      outcome,
      hunter: hunterHealth.getState(),
      quiver: quiverSnap,
      charge: bowCharge.getState(),
      activeBowId: activeBow.id,
      activeBowAmmoCost: activeBow.steelAmmoCost,
      hasFullAmmoForActiveBow: quiverSnap.steelArrows >= activeBow.steelAmmoCost,
      recoveryLockRemainingSec: getEffectiveRecoveryLockSec(),
      recoveryLockRatio: getRecoveryLockRatio(),
      disruptor: disruptor.getState(),
      focusAndParry: parryAndFocus.getState(),
      wind: hazardSystem.getWindState(),
      hazards: hazardSystem.getHazards(),
      arrows: activeArrows.map((a) => Object.freeze({ ...a.body })),
      crows,
      embeddedCounts,
      embeddedArrowsByCrow,
      funerals: funeralSystem.getActiveSites(),
      flockAdaptation: flockMemory.getAdaptationProfile(),
      wave: waveManager.getState(crows.length),
      activeRelicModifiers,
      stolenRelicId: pendingStolenRelicId,
      relicCarrierCrowId,
      boss:
        blindBellBoss && bossHasSpawned ? blindBellBoss.getSnapshot() : null,
      parryShowcaseActive: parryShowcaseRemainingRealSec > 0,
    };
  };

  return {
    events,
    getSnapshot,
    setAimAngle,
    setShotOrigin,
    beginDraw,
    cancelDraw,
    releaseShot,
    fireDisruptor,
    selectBow,
    setFocusActive,
    advanceFrame,
    stepFixedTick,
    resetForRetry,
  };
}
