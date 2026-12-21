import {
  type EventBus,
  createEventBus,
} from './EventBus';
import {
  type ClockAdvanceResult,
  DEFAULT_FIXED_DT,
  createSimulationClock,
} from './SimulationClock';
import { createAttackTokenCoordinator } from './ai/AttackTokenCoordinator';
import {
  type CubicBezierCurve,
  createDiveCurve,
  sampleCubicBezier,
} from './ai/BezierFlightPath';
import {
  type CrowDeathCause,
  type CrowInstance,
  createCrowArchetypeSystem,
} from './ai/CrowArchetypeSystem';
import {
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
  type BallisticBodyState,
  type Vec2,
  createBallisticBody,
  stepBallisticBodyInPlace,
} from './ballistics/BallisticsEngine';
import {
  type CrowHitboxTarget,
  type HitZone,
  findSweptArrowHits,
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
  DISRUPTOR_PROJECTILE_SPEED,
  type DisruptorState,
  createDisruptorSystem,
} from './combat/DisruptorSystem';
import { createEmbeddedArrowSystem } from './combat/EmbeddedArrowSystem';
import {
  type ArenaHazard,
  type WindState,
  createEnvironmentHazardSystem,
} from './combat/EnvironmentHazardSystem';
import {
  type HunterHealthState,
  createHunterHealthSystem,
} from './combat/HunterHealthSystem';
import {
  type FocusAndParryState,
  createParryAndFocusSystem,
} from './combat/ParryAndFocusSystem';
import {
  type ArrowMaterial,
  type QuiverState,
  createQuiverSystem,
  sampleTwigWobbleRad,
} from './combat/QuiverSystem';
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
} from './schemas/gameDataSchemas';

export type ArenaOutcome = 'ongoing' | 'victory' | 'defeat';

export type ArenaEventMap = {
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
  'parry:triggered': {
    threatId: number;
    arrowRefundCount: number;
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
};

export interface ArenaSnapshot {
  readonly tick: number;
  readonly elapsedSimTime: number;
  readonly outcome: ArenaOutcome;
  readonly hunter: HunterHealthState;
  readonly quiver: QuiverState;
  readonly charge: BowChargeState;
  readonly activeBowId: BowId;
  readonly disruptor: DisruptorState;
  readonly focusAndParry: FocusAndParryState;
  readonly wind: WindState;
  readonly hazards: readonly ArenaHazard[];
  readonly arrows: readonly BallisticBodyState[];
  readonly crows: readonly CrowInstance[];
  readonly embeddedCounts: Readonly<Record<number, number>>;
  readonly funerals: readonly FuneralSite[];
  readonly flockAdaptation: FlockAdaptationProfile;
  readonly wave: WaveManagerState;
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
}

export interface ArenaSimulation {
  readonly events: EventBus<ArenaEventMap>;
  getSnapshot(): ArenaSnapshot;
  setAimAngle(angleRad: number): void;
  beginDraw(): boolean;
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
  headshotMultiplier: number;
  canPierceArmor: boolean;
  maxHits: number;
  isParryShot: boolean;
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
}

const DEFAULT_HUNTER_ORIGIN: Vec2 = { x: 0, y: 1.5 };
const DEFAULT_DIVE_TELEGRAPH_SEC = 0.65;
const DEFAULT_DIVE_DURATION_SEC = 1.6;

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
  const diveTelegraphSec = options.diveTelegraphSec ?? DEFAULT_DIVE_TELEGRAPH_SEC;
  const diveDurationSec = options.diveDurationSec ?? DEFAULT_DIVE_DURATION_SEC;

  const bowInventory = createBowInventory(
    options.bowsConfig,
    options.initialUnlockedBows ??
      (encounter.unlockBowId ? ['hunter', encounter.unlockBowId] : ['hunter']),
  );
  const bowCharge = createBowChargeSystem();
  const quiver = createQuiverSystem();
  const embeddedArrows = createEmbeddedArrowSystem();
  const disruptor = createDisruptorSystem({
    initiallyUnlocked:
      options.initiallyUnlockDisruptor ?? encounter.unlockDisruptor,
  });
  const parryAndFocus = createParryAndFocusSystem();
  const hunterHealth = createHunterHealthSystem();
  const hazardSystem = createEnvironmentHazardSystem({
    windEnabled: encounter.windEnabled,
    rng,
    hazards: options.hazards,
  });
  const tokenCoordinator = createAttackTokenCoordinator({
    maxActiveTokens: encounter.maxActiveTokens,
  });
  const crowSystem = createCrowArchetypeSystem(options.crowsConfig);
  const specialBehaviors = createSpecialCrowBehaviors();
  const funeralSystem = createCrowFuneralSystem();
  const flockMemory = createFlockMemorySystem();
  const waveManager = createWaveEncounterManager(encounter);

  let aimAngleRad = 0;
  let outcome: ArenaOutcome = 'ongoing';
  let manualTickCount = 0;
  let nextArrowId = 1;
  let nextCrowId = 1;

  const activeArrows: ActiveArrow[] = [];
  const diveCurves = new Map<number, CubicBezierCurve>();
  const crowPositions = new Map<number, Vec2>();
  const crowOrbits = new Map<number, CrowOrbitState>();
  const retreatingCrowIds = new Set<number>();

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
    const crowId = nextCrowId++;
    const spawned = crowSystem.spawnCrow({
      id: crowId,
      archetypeId,
      x,
      y,
      facingX,
    });
    crowPositions.set(crowId, { x, y });
    crowOrbits.set(crowId, {
      centerX: x,
      centerY: y,
      radiusX: rng.nextRange(1.2, 2.3),
      radiusY: rng.nextRange(0.45, 0.95),
      phaseRad: rng.nextRange(0, Math.PI * 2),
      angularSpeed: rng.nextRange(0.75, 1.35),
    });
    if (archetypeId === 'shrieker') {
      specialBehaviors.registerShrieker(crowId);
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
    crowOrbits.delete(crowId);
    retreatingCrowIds.delete(crowId);
    embeddedArrows.consumeAllArrows(crowId);
    specialBehaviors.unregisterShrieker(crowId);
    specialBehaviors.onThiefKilled(crowId);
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

  const beginDraw = (): boolean => {
    if (outcome !== 'ongoing' || hunterHealth.getState().isDead) return false;
    if (!quiver.canShootNow()) return false;
    bowCharge.beginDraw(bowInventory.getActiveBow().fullDrawTimeSec);
    return true;
  };

  const releaseShot = (): boolean => {
    if (outcome !== 'ongoing' || hunterHealth.getState().isDead) return false;
    const releaseResult = bowCharge.release();
    if (!releaseResult) return false;

    const shotSpec = quiver.consumeArrowForShot();
    if (!shotSpec) return false;

    const activeCrowList = crowSystem.getActiveCrows();
    const parryThreats = activeCrowList
      .filter((c) => c.aiState === 'diving')
      .map((c) => ({
        threatId: c.id,
        timeToImpactSec: c.timeToImpactSec,
      }));
    const parryResult = parryAndFocus.evaluateParryShot(parryThreats);

    if (parryResult.triggered && parryResult.threatId !== null) {
      disruptor.reduceCooldown(parryResult.disruptorCooldownReductionSec);
      quiver.refundArrows(parryResult.arrowRefundCount);
      events.emit('parry:triggered', {
        threatId: parryResult.threatId,
        arrowRefundCount: parryResult.arrowRefundCount,
      });
    }

    const bow = bowInventory.getActiveBow();
    const wobble =
      shotSpec.material === 'twig'
        ? sampleTwigWobbleRad(rng, shotSpec.wobbleMaxDeg)
        : 0;
    const launchAngle = aimAngleRad + releaseResult.aimDeviationRad + wobble;
    const launchSpeed = bow.launchSpeed * releaseResult.speedMultiplier;
    const arrowId = nextArrowId++;

    const body = createBallisticBody({
      id: arrowId,
      originX: hunterOrigin.x,
      originY: hunterOrigin.y,
      angleRad: launchAngle,
      launchSpeed,
      windSensitivity: bow.windSensitivity * shotSpec.windSensitivityMultiplier,
    });

    const aimAltitudeBand: AimAltitudeBand =
      launchAngle < 0.15 ? 'low' : launchAngle > 0.45 ? 'high' : 'mid';

    activeArrows.push({
      body,
      isDisruptor: false,
      bowId: bow.id,
      material: shotSpec.material,
      damage:
        bow.baseDamage *
        releaseResult.damageMultiplier *
        shotSpec.damageMultiplier *
        parryResult.damageMultiplier,
      headshotMultiplier: bow.headshotMultiplier,
      canPierceArmor: shotSpec.canPierceArmor || parryResult.isParryShot,
      maxHits: bow.pierceCount,
      isParryShot: parryResult.isParryShot,
      aimAltitudeBand,
      recordedShotOutcome: false,
      alreadyHitIds: new Set(),
    });

    events.emit('arrow:fired', {
      arrowId,
      bowId: bow.id,
      material: shotSpec.material,
      isParryShot: parryResult.isParryShot,
      quality: releaseResult.quality,
    });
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
      originX: hunterOrigin.x,
      originY: hunterOrigin.y,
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
      headshotMultiplier: 1,
      canPierceArmor: true,
      maxHits: 1,
      isParryShot: false,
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

  const selectBow = (id: BowId): boolean => bowInventory.selectBow(id);

  const setFocusActive = (active: boolean): boolean => {
    if (active) return parryAndFocus.beginFocus();
    parryAndFocus.endFocus();
    return true;
  };

  const stepFixedTick = (dt: number = DEFAULT_FIXED_DT): void => {
    manualTickCount += 1;
    const elapsedSec = Math.max(clock.getElapsedSimTime(), manualTickCount * dt);

    hunterHealth.step(dt);
    parryAndFocus.setLastBreathBonus(hunterHealth.getState().isLastBreath);
    parryAndFocus.step(dt);

    if (outcome !== 'ongoing') {
      return;
    }

    const wind = hazardSystem.step(dt);
    bowCharge.step(dt);
    quiver.step(dt);
    disruptor.step(dt);
    funeralSystem.step(dt);
    tokenCoordinator.step(dt);

    const activeBeforeSpawn = crowSystem.getActiveCrows();
    const spawnCommands = waveManager.step(dt, activeBeforeSpawn.length);
    for (const cmd of spawnCommands) {
      const baseX = rng.nextRange(4.8, 9.2);
      const x = encounter.mirrorHorizontal ? -baseX : baseX;
      const y = rng.nextRange(2.4, 5.8);
      spawnCrowAt(cmd.crowId, x, y);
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
    specialBehaviors.stepThiefEscapes(dt);
    const swarmSpeedMult = specialBehaviors.getSnapshot().swarmSpeedMultiplier;
    const adaptation = flockMemory.getAdaptationProfile();

    // Update crows & tokens
    for (const crow of crowSystem.getActiveCrows()) {
      const weight = embeddedArrows.getWeightModifiers(crow.id);
      const isRetreating = retreatingCrowIds.has(crow.id);
      if (
        crow.aiState === 'orbit' &&
        !isRetreating &&
        tokenCoordinator.requestToken(crow.id)
      ) {
        const started = crowSystem.beginDive(crow.id, diveTelegraphSec);
        if (started) {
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
      });
      if (!stepped) continue;

      if (stepped.aiState === 'diving') {
        const curve = diveCurves.get(crow.id);
        if (curve) {
          const sample = sampleCubicBezier(curve, stepped.diveProgress);
          crowPositions.set(crow.id, { x: sample.x, y: sample.y });
        }
        if (stepped.diveProgress >= 1) {
          const profile = crowSystem.getProfile(crow.archetypeId);
          tokenCoordinator.releaseToken(crow.id);
          diveCurves.delete(crow.id);
          retreatingCrowIds.add(crow.id);
          if (profile.damageToHunter > 0) {
            const dmg = hunterHealth.takeDamage(profile.damageToHunter);
            if (dmg.applied) {
              events.emit('hunter:damaged', {
                damageTaken: dmg.damageTaken,
                absorbedByArmor: dmg.absorbedByArmor,
                hpAfter: dmg.hpAfter,
                died: dmg.died,
              });
              if (dmg.died) {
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
          orbit.phaseRad +=
            dt * orbit.angularSpeed * weight.speedMultiplier * swarmSpeedMult;
          const targetX =
            orbit.centerX + Math.cos(orbit.phaseRad) * orbit.radiusX;
          const targetY =
            orbit.centerY + Math.sin(orbit.phaseRad * 1.35) * orbit.radiusY;
          const dx = targetX - cur.x;
          const dy = targetY - cur.y;
          const dist = Math.hypot(dx, dy);

          if (retreatingCrowIds.has(crow.id) || stepped.aiState === 'feint_retreat') {
            // Fast swoop back up to sky patrol so crows never stick to the hunter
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

    // Step arrows & resolve collisions
    const env = { windForce: wind.currentForce };
    for (let i = activeArrows.length - 1; i >= 0; i--) {
      const arrow = activeArrows[i];
      if (!arrow) continue;

      stepBallisticBodyInPlace(arrow.body, env, dt);
      const start: Vec2 = { x: arrow.body.prevX, y: arrow.body.prevY };
      const end: Vec2 = { x: arrow.body.x, y: arrow.body.y };

      // Check interactive hazards
      const hazardTargets = crowSystem.getActiveCrows().map((c) => {
        const pos = crowPositions.get(c.id) ?? { x: c.x, y: c.y };
        return { id: c.id, active: true, x: pos.x, y: pos.y };
      });
      const triggeredHazard = hazardSystem.tryTriggerHazardBySegment(
        start,
        end,
        hazardTargets,
      );
      if (triggeredHazard) {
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
          crowSystem.applyStun(affected.targetId, affected.stunSec);
          if (out?.died) {
            handleCrowDeath(
              affected.targetId,
              targetCrow.archetypeId,
              pos.x,
              pos.y,
              'hazard',
              out.spawnedMiniCount,
            );
          }
        }
        arrow.body.active = false;
      }

      if (arrow.body.active) {
        const hitboxTargets: CrowHitboxTarget[] = crowSystem
          .getActiveCrows()
          .map((c) => {
            const p = crowSystem.getProfile(c.archetypeId);
            const pos = crowPositions.get(c.id) ?? { x: c.x, y: c.y };
            return {
              id: c.id,
              active: true,
              x: pos.x,
              y: pos.y,
              facingX: c.facingX,
              bodyRadius: p.hitboxRadius,
              headHitboxRatio: p.headHitboxRatio,
              hasFrontArmor: c.frontArmorIntact,
            };
          });

        const hits = findSweptArrowHits(start, end, hitboxTargets, {
          alreadyHitIds: arrow.alreadyHitIds,
          maxHits: arrow.maxHits - arrow.alreadyHitIds.size,
          fallbackAngleRad: arrow.body.angleRad,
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
            funeralSystem.disruptSiteByCrow(hit.targetId);
            crowSystem.applyStun(hit.targetId, impact.primaryStunSec);

            if (impact.triggeredPinShatter) {
              embeddedArrows.consumeAllArrows(hit.targetId);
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

          const bow = bowInventory.getProfile(arrow.bowId);
          const armorRes = resolveArmorInteraction(
            bow,
            hit.zone === 'front_armor',
            arrow.canPierceArmor,
            arrow.isParryShot,
          );
          const zoneMult = hit.zone === 'head' ? arrow.headshotMultiplier : 1;
          const funeralMult = funeralSystem.getDamageMultiplierForCrow(
            hit.targetId,
          );
          const finalDamage =
            arrow.damage * armorRes.damageMultiplier * zoneMult * funeralMult;

          const dmgOut = crowSystem.applyDamage(hit.targetId, finalDamage, {
            cause: arrow.isParryShot ? 'parry' : 'normal',
            breaksFrontArmor: armorRes.shattersArmor,
          });

          let embeddedCount = embeddedArrows.getCount(hit.targetId);
          if (dmgOut && !dmgOut.died && !armorRes.ricocheted) {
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
          }

          events.emit('arrow:hit', {
            arrowId: arrow.body.id,
            targetId: hit.targetId,
            zone: hit.zone,
            damage: finalDamage,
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
        }
        activeArrows.splice(i, 1);
      }
    }

    const remainingActiveCount = crowSystem.getActiveCrows().length;
    if (waveManager.getState(remainingActiveCount).isVictory) {
      hunterHealth.onNodeVictory();
      setOutcome('victory');
    } else if (hunterHealth.getState().isDead) {
      setOutcome('defeat');
    }
  };

  const advanceFrame = (rawDeltaSec: number): ClockAdvanceResult => {
    clock.setTimeScale(parryAndFocus.getState().recommendedTimeScale);
    return clock.advance(rawDeltaSec, (fixedDt) => {
      stepFixedTick(fixedDt);
    });
  };

  const resetForRetry = (): void => {
    outcome = 'ongoing';
    manualTickCount = 0;
    clock.reset();
    bowCharge.cancelDraw();
    quiver.reset();
    embeddedArrows.reset();
    disruptor.resetCooldown();
    parryAndFocus.reset();
    hunterHealth.resetForRetry();
    hazardSystem.reset();
    tokenCoordinator.reset();
    crowSystem.reset();
    specialBehaviors.reset();
    funeralSystem.reset();
    waveManager.reset();
    activeArrows.length = 0;
    diveCurves.clear();
    crowPositions.clear();
    crowOrbits.clear();
    retreatingCrowIds.clear();
  };

  const getSnapshot = (): ArenaSnapshot => {
    const crows = crowSystem.getActiveCrows().map((c) => {
      const pos = crowPositions.get(c.id);
      if (!pos) return c;
      return Object.freeze({ ...c, x: pos.x, y: pos.y });
    });
    const embeddedCounts: Record<number, number> = {};
    for (const c of crows) {
      embeddedCounts[c.id] = embeddedArrows.getCount(c.id);
    }

    return {
      tick: Math.max(clock.getTickCount(), manualTickCount),
      elapsedSimTime: Math.max(
        clock.getElapsedSimTime(),
        manualTickCount * clock.fixedDt,
      ),
      outcome,
      hunter: hunterHealth.getState(),
      quiver: quiver.getState(),
      charge: bowCharge.getState(),
      activeBowId: bowInventory.getActiveBowId(),
      disruptor: disruptor.getState(),
      focusAndParry: parryAndFocus.getState(),
      wind: hazardSystem.getWindState(),
      hazards: hazardSystem.getHazards(),
      arrows: activeArrows.map((a) => Object.freeze({ ...a.body })),
      crows,
      embeddedCounts,
      funerals: funeralSystem.getActiveSites(),
      flockAdaptation: flockMemory.getAdaptationProfile(),
      wave: waveManager.getState(crows.length),
    };
  };

  return {
    events,
    getSnapshot,
    setAimAngle,
    beginDraw,
    releaseShot,
    fireDisruptor,
    selectBow,
    setFocusActive,
    advanceFrame,
    stepFixedTick,
    resetForRetry,
  };
}
