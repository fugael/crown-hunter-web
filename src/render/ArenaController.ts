import {
  type ArenaSimulation,
  type ArenaSnapshot,
  createArenaSimulation,
} from '../core/ArenaSimulation';
import {
  type BowId,
  parseBowsConfig,
  parseCrowsConfig,
  parseEncountersConfig,
} from '../core/schemas/gameDataSchemas';
import bowsRaw from '../data/bows.json';
import crowsRaw from '../data/crows.json';
import encountersRaw from '../data/encounters.json';
import { type ArcherRig, createArcherRig } from './ArcherRig';
import {
  type ArenaInputController,
  computeAimAngleFromPoints,
  createArenaInputController,
} from './ArenaInputController';
import { type CrowRig, createCrowRig } from './CrowRig';
import {
  DEFAULT_HUNTER_GROUND_X,
  DEFAULT_PLATFORM_SURFACE_Y,
  type DioramaScene,
} from './DioramaScene';
import {
  type PooledArrowRenderState,
  type ProjectileAndParticlePool,
  createProjectileAndParticlePool,
} from './ProjectileAndParticlePool';
import {
  type SpriteAtlasLoader,
  createSpriteAtlasLoader,
} from './SpriteAtlasLoader';

const BOW_ORDER: readonly BowId[] = ['hunter', 'willow', 'bone'];
const BLOOD_RED_HEX = 0xb81d24;
const ICE_CYAN_HEX = 0x29b6c9;
const OLD_GOLD_HEX = 0xc9a45c;
const INK_BLACK_HEX = 0x0e0e10;

export interface ArenaControllerOptions {
  initialNodeId?: number;
  unlockAllForPlaytest?: boolean;
  onSnapshot?: (snapshot: ArenaSnapshot) => void;
}

export interface ArenaController {
  start(): Promise<void>;
  update(rawDt: number): void;
  switchNode(nodeId: number): void;
  selectBow(bowId: BowId): void;
  retry(): void;
  dispose(): void;
}

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);
const encountersConfig = parseEncountersConfig(encountersRaw);

export function createArenaController(
  diorama: DioramaScene,
  options: ArenaControllerOptions = {},
): ArenaController {
  const unlockAllForPlaytest = options.unlockAllForPlaytest ?? true;
  const atlasLoader: SpriteAtlasLoader = createSpriteAtlasLoader(
    diorama.loadTexture4K,
  );
  const vfxPool: ProjectileAndParticlePool = createProjectileAndParticlePool(
    diorama.playLayer,
  );

  let archerRig: ArcherRig | null = null;
  let inputController: ArenaInputController | null = null;
  let simulation: ArenaSimulation | null = null;
  let currentNodeId = options.initialNodeId ?? 1;
  let currentFacingX: 1 | -1 = 1;
  let hunterOriginX = DEFAULT_HUNTER_GROUND_X + 0.6;
  let hunterOriginY = DEFAULT_PLATFORM_SURFACE_Y + 1.65;
  let worldAimAngleRad = 0.2;
  let localAimAngleRad = 0.2;
  let elapsedSec = 0;

  let flashFramesRemaining = 0;
  let corruptionSpike = 0;
  let baseCorruption = 0;
  let shakeIntensity = 0;
  let disposed = false;

  const crowRigs = new Map<number, CrowRig>();
  const pendingCrowRigs = new Set<number>();
  const lastCrowPositions = new Map<number, { x: number; y: number }>();
  const firedArrowMeta = new Map<
    number,
    { material: 'steel' | 'twig'; isParryShot: boolean }
  >();
  const arrowRenderBuffer: PooledArrowRenderState[] = [];
  const simUnsubscribes: (() => void)[] = [];

  const clearCrowRigs = (): void => {
    for (const rig of crowRigs.values()) {
      diorama.playLayer.remove(rig.root);
      rig.dispose();
    }
    crowRigs.clear();
    pendingCrowRigs.clear();
    lastCrowPositions.clear();
  };

  const clearSimulationSubscriptions = (): void => {
    for (const unsub of simUnsubscribes) {
      unsub();
    }
    simUnsubscribes.length = 0;
  };

  const alignPlatformForFacing = (mirrorHorizontal: boolean): void => {
    const platformGroup = diorama.playLayer.getObjectByName(
      'defaultCliffPlatformGroup',
    );
    if (platformGroup) {
      platformGroup.scale.x = mirrorHorizontal ? -1 : 1;
    }
  };

  const attachEventJuice = (sim: ArenaSimulation): void => {
    clearSimulationSubscriptions();

    simUnsubscribes.push(
      sim.events.on('arrow:fired', (e) => {
        firedArrowMeta.set(e.arrowId, {
          material: e.material,
          isParryShot: e.isParryShot,
        });
      }),
    );

    simUnsubscribes.push(
      sim.events.on('arrow:hit', (e) => {
        const pos = lastCrowPositions.get(e.targetId) ?? { x: 0, y: 1.5 };
        const color =
          e.zone === 'head'
            ? BLOOD_RED_HEX
            : e.armorBroken
              ? OLD_GOLD_HEX
              : INK_BLACK_HEX;
        vfxPool.spawnFeatherBurst(pos.x, pos.y, e.zone === 'head' ? 10 : 6, color);
        if (e.armorBroken) {
          shakeIntensity = Math.max(shakeIntensity, 0.14);
        }
      }),
    );

    simUnsubscribes.push(
      sim.events.on('disruptor:impact', (e) => {
        const pos = lastCrowPositions.get(e.primaryTargetId) ?? { x: 0, y: 1.5 };
        if (e.triggeredPinShatter) {
          vfxPool.spawnShockwave(pos.x, pos.y, 3.5, ICE_CYAN_HEX);
          flashFramesRemaining = Math.max(flashFramesRemaining, 2);
          shakeIntensity = Math.max(shakeIntensity, 0.28);
        } else {
          vfxPool.spawnShockwave(pos.x, pos.y, 1.5, ICE_CYAN_HEX);
          shakeIntensity = Math.max(shakeIntensity, 0.1);
        }
      }),
    );

    simUnsubscribes.push(
      sim.events.on('parry:triggered', (e) => {
        const pos = lastCrowPositions.get(e.threatId) ?? {
          x: hunterOriginX + currentFacingX * 1.4,
          y: hunterOriginY,
        };
        flashFramesRemaining = Math.max(flashFramesRemaining, 2);
        vfxPool.spawnShockwave(pos.x, pos.y, 2.2, OLD_GOLD_HEX);
        shakeIntensity = Math.max(shakeIntensity, 0.24);
      }),
    );

    simUnsubscribes.push(
      sim.events.on('crow:died', (e) => {
        const pos = lastCrowPositions.get(e.crowId) ?? { x: 0, y: 2.0 };
        vfxPool.spawnFeatherBurst(pos.x, pos.y, 16, BLOOD_RED_HEX);
      }),
    );

    simUnsubscribes.push(
      sim.events.on('hunter:damaged', () => {
        corruptionSpike = 0.62;
        shakeIntensity = Math.max(shakeIntensity, 0.3);
      }),
    );
  };

  const buildSimulation = (nodeId: number): void => {
    const encounter =
      encountersConfig.encounters.find((e) => e.nodeId === nodeId) ??
      encountersConfig.encounters[0]!;

    currentNodeId = encounter.nodeId;
    currentFacingX = encounter.mirrorHorizontal ? -1 : 1;
    const archerGroundX = encounter.mirrorHorizontal
      ? -DEFAULT_HUNTER_GROUND_X
      : DEFAULT_HUNTER_GROUND_X;
    hunterOriginX = archerGroundX + currentFacingX * 0.6;
    hunterOriginY = DEFAULT_PLATFORM_SURFACE_Y + 1.65;
    baseCorruption = 0;
    corruptionSpike = 0;
    firedArrowMeta.clear();

    alignPlatformForFacing(encounter.mirrorHorizontal);
    if (archerRig) {
      archerRig.setPosition(archerGroundX, DEFAULT_PLATFORM_SURFACE_Y, 0);
      archerRig.setFacing(currentFacingX);
    }

    clearCrowRigs();

    const sim = createArenaSimulation({
      seed: 1000 + encounter.nodeId * 137,
      bowsConfig,
      crowsConfig,
      encounter,
      hunterOrigin: { x: hunterOriginX, y: hunterOriginY },
      initialUnlockedBows: unlockAllForPlaytest
        ? ['hunter', 'willow', 'bone']
        : undefined,
      initiallyUnlockDisruptor: unlockAllForPlaytest ? true : undefined,
    });

    simulation = sim;
    attachEventJuice(sim);
    sim.setAimAngle(worldAimAngleRad);
  };

  const ensureCrowRig = (crowId: number, archetypeId: BowId | string): void => {
    if (crowRigs.has(crowId) || pendingCrowRigs.has(crowId) || disposed) return;
    pendingCrowRigs.add(crowId);

    const typedArchetype = archetypeId as
      | 'carrion'
      | 'scout'
      | 'armored'
      | 'shrieker'
      | 'thief'
      | 'carrier';

    void createCrowRig(atlasLoader, {
      archetypeId: typedArchetype,
      corrupted: currentNodeId === 4 && typedArchetype === 'armored',
    })
      .then((rig) => {
        pendingCrowRigs.delete(crowId);
        if (disposed || !simulation) {
          rig.dispose();
          return;
        }
        // Only keep if crow is still alive
        const alive = simulation.getSnapshot().crows.some((c) => c.id === crowId);
        if (!alive) {
          rig.dispose();
          return;
        }
        diorama.playLayer.add(rig.root);
        crowRigs.set(crowId, rig);
      })
      .catch(() => {
        pendingCrowRigs.delete(crowId);
      });
  };

  const selectBow = (bowId: BowId): void => {
    simulation?.selectBow(bowId);
  };

  const cycleBow = (direction: 1 | -1): void => {
    if (!simulation) return;
    const current = simulation.getSnapshot().activeBowId;
    const idx = BOW_ORDER.indexOf(current);
    const nextIdx = (idx + direction + BOW_ORDER.length) % BOW_ORDER.length;
    const nextBow = BOW_ORDER[nextIdx];
    if (nextBow) simulation.selectBow(nextBow);
  };

  const retry = (): void => {
    if (!simulation) return;
    clearCrowRigs();
    simulation.resetForRetry();
    vfxPool.syncArrows([]);
    corruptionSpike = 0;
  };

  const switchNode = (nodeId: number): void => {
    if (disposed) return;
    buildSimulation(nodeId);
  };

  const start = async (): Promise<void> => {
    await diorama.mountDefaultArenaBackdrop();
    if (disposed) return;

    archerRig = await createArcherRig(atlasLoader);
    if (disposed) {
      archerRig.dispose();
      archerRig = null;
      return;
    }

    diorama.playLayer.add(archerRig.root);
    buildSimulation(currentNodeId);

    inputController = createArenaInputController(
      diorama.renderer.domElement,
      diorama.camera,
      {
        onAimWorldPoint: (worldX, worldY) => {
          worldAimAngleRad = Math.atan2(
            worldY - hunterOriginY,
            worldX - hunterOriginX,
          );
          localAimAngleRad = computeAimAngleFromPoints(
            hunterOriginX,
            hunterOriginY,
            worldX,
            worldY,
            currentFacingX,
          );
          simulation?.setAimAngle(worldAimAngleRad);
        },
        onParallax: (normX, normY) => {
          diorama.setParallaxTarget(normX, normY);
        },
        onDrawStart: () => {
          simulation?.beginDraw();
        },
        onDrawRelease: () => {
          simulation?.releaseShot();
        },
        onDisruptorFire: () => {
          simulation?.fireDisruptor(worldAimAngleRad);
        },
        onSelectBow: (bowId) => {
          selectBow(bowId);
        },
        onCycleBow: (dir) => {
          cycleBow(dir);
        },
        onFocusChange: (active) => {
          simulation?.setFocusActive(active);
        },
        onRetry: () => {
          retry();
        },
      },
    );
  };

  const update = (rawDt: number): void => {
    if (disposed || !simulation) return;
    const safeDt = Number.isFinite(rawDt) && rawDt > 0 ? Math.min(rawDt, 0.1) : 0;
    elapsedSec += safeDt;

    simulation.advanceFrame(safeDt);
    const snapshot = simulation.getSnapshot();

    // Update Archer rig
    if (archerRig) {
      archerRig.setAimState({
        aimAngleRad: localAimAngleRad,
        drawRatio: snapshot.charge.drawRatio,
        drawFrameIndex: snapshot.charge.drawFrameIndex,
        sweetSpotActive: snapshot.charge.sweetSpotActive,
        tremorAngleRad: snapshot.charge.tremorAngleRad,
      });
      archerRig.update(safeDt);
    }

    // Sync active crows & remove dead ones
    const activeIds = new Set<number>();
    for (const crow of snapshot.crows) {
      activeIds.add(crow.id);
      lastCrowPositions.set(crow.id, { x: crow.x, y: crow.y });

      const rig = crowRigs.get(crow.id);
      if (!rig) {
        ensureCrowRig(crow.id, crow.archetypeId);
        continue;
      }

      const embeddedCount = Math.min(snapshot.embeddedCounts[crow.id] ?? 0, 6);
      const visualEmbedded = [];
      for (let i = 0; i < embeddedCount; i++) {
        visualEmbedded.push({
          arrowId: i + 1,
          localOffsetX: (i % 3 - 1) * 0.16,
          localOffsetY: (Math.floor(i / 3) - 0.5) * 0.14,
          visualAngleRad: 0.25 + (i % 2) * 0.18,
          material: 'steel' as const,
        });
      }

      rig.syncState(
        {
          archetypeId: crow.archetypeId,
          x: crow.x,
          y: crow.y,
          facingX: crow.facingX,
          aiState: crow.aiState,
          frontArmorIntact: crow.frontArmorIntact,
          embeddedArrows: visualEmbedded,
        },
        safeDt,
      );
    }

    for (const [crowId, rig] of crowRigs) {
      if (!activeIds.has(crowId)) {
        diorama.playLayer.remove(rig.root);
        rig.dispose();
        crowRigs.delete(crowId);
      }
    }

    // Sync pooled arrows (no heap churn)
    arrowRenderBuffer.length = 0;
    const liveArrowIds = new Set<number>();
    for (const arrow of snapshot.arrows) {
      liveArrowIds.add(arrow.id);
      const meta = firedArrowMeta.get(arrow.id);
      arrowRenderBuffer.push({
        x: arrow.x,
        y: arrow.y,
        angleRad: arrow.angleRad,
        material: meta?.material ?? 'steel',
        isDisruptor: arrow.gravityScale === 0,
        isParryShot: meta?.isParryShot ?? false,
      });
    }
    for (const id of firedArrowMeta.keys()) {
      if (!liveArrowIds.has(id)) firedArrowMeta.delete(id);
    }
    vfxPool.syncArrows(arrowRenderBuffer);
    vfxPool.update(safeDt);

    // Post-process juice (negative flash + corruption spike)
    if (flashFramesRemaining > 0) {
      diorama.postProcess.setUniforms({ uNegativeFlash: 1.0 });
      flashFramesRemaining -= 1;
    } else if (diorama.postProcess.getUniforms().uNegativeFlash !== 0) {
      diorama.postProcess.setUniforms({ uNegativeFlash: 0.0 });
    }

    if (corruptionSpike > 0) {
      corruptionSpike = Math.max(0, corruptionSpike - safeDt * 1.8);
      diorama.postProcess.setUniforms({
        uCorruption: Math.min(1, baseCorruption + corruptionSpike),
      });
    }

    // Camera parallax + subtle shake decay
    diorama.update(safeDt);
    if (shakeIntensity > 0.001) {
      const sx = Math.sin(elapsedSec * 67) * shakeIntensity;
      const sy = Math.cos(elapsedSec * 83) * shakeIntensity;
      diorama.camera.position.x += sx;
      diorama.camera.position.y += sy;
      shakeIntensity = Math.max(0, shakeIntensity - safeDt * 1.4);
    }

    diorama.renderFrame(elapsedSec);
    options.onSnapshot?.(snapshot);
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    clearSimulationSubscriptions();
    inputController?.dispose();
    clearCrowRigs();
    if (archerRig) {
      diorama.playLayer.remove(archerRig.root);
      archerRig.dispose();
      archerRig = null;
    }
    vfxPool.dispose();
    atlasLoader.dispose();
  };

  return {
    start,
    update,
    switchNode,
    selectBow,
    retry,
    dispose,
  };
}
