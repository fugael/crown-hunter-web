import * as THREE from 'three';
import {
  type ArenaSimulation,
  type ArenaSnapshot,
  createArenaSimulation,
} from '../core/ArenaSimulation';
import type { EmbeddedArrowRecord } from '../core/combat/EmbeddedArrowSystem';
import type { ArenaHazard } from '../core/combat/EnvironmentHazardSystem';
import {
  type BowId,
  type CrowId,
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
const PAPER_WHITE_HEX = 0xf2efe9;
const BRUSH_DARK_HEX = 0x6b6b70;
const BLOOD_RED_HEX = 0xb81d24;
const ICE_CYAN_HEX = 0x29b6c9;
const OLD_GOLD_HEX = 0xc9a45c;
const INK_BLACK_HEX = 0x0e0e10;

const EMPTY_EMBEDDED: readonly EmbeddedArrowRecord[] = Object.freeze([]);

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

interface HazardVisualEntry {
  readonly group: THREE.Group;
  readonly geometries: THREE.BufferGeometry[];
  readonly materials: THREE.Material[];
}

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);
const encountersConfig = parseEncountersConfig(encountersRaw);

function buildHazardVisual(hazard: ArenaHazard): HazardVisualEntry {
  const group = new THREE.Group();
  group.name = `Hazard:${hazard.kind}:${hazard.id}`;
  group.position.set(hazard.x, hazard.y, 0.03);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  if (hazard.kind === 'lantern') {
    // Hanging chain from upper edge + warm Old Gold (#C9A45C) lantern core & halo
    const chainGeo = new THREE.PlaneGeometry(0.05, 4.2);
    const chainMat = new THREE.MeshBasicMaterial({
      color: BRUSH_DARK_HEX,
      depthWrite: false,
    });
    const chain = new THREE.Mesh(chainGeo, chainMat);
    chain.position.set(0, 2.35, -0.01);

    const frameGeo = new THREE.PlaneGeometry(0.46, 0.62);
    const frameMat = new THREE.MeshBasicMaterial({
      color: INK_BLACK_HEX,
      depthWrite: false,
    });
    const frame = new THREE.Mesh(frameGeo, frameMat);

    const flameGeo = new THREE.CircleGeometry(0.22, 12);
    const flameMat = new THREE.MeshBasicMaterial({
      color: OLD_GOLD_HEX,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    });
    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.z = 0.01;

    const haloGeo = new THREE.RingGeometry(0.32, 0.56, 20);
    const haloMat = new THREE.MeshBasicMaterial({
      color: OLD_GOLD_HEX,
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.z = 0.005;

    group.add(chain, frame, flame, halo);
    geometries.push(chainGeo, frameGeo, flameGeo, haloGeo);
    materials.push(chainMat, frameMat, flameMat, haloMat);
  } else {
    // Cracked Rock silhouette (#6B6B70 boulder + #F2EFE9 fracture lines)
    const rockGeo = new THREE.CircleGeometry(0.68, 7);
    const rockMat = new THREE.MeshBasicMaterial({
      color: BRUSH_DARK_HEX,
      depthWrite: false,
    });
    const rock = new THREE.Mesh(rockGeo, rockMat);

    const crackGeo = new THREE.PlaneGeometry(0.88, 0.07);
    const crackMat = new THREE.MeshBasicMaterial({
      color: PAPER_WHITE_HEX,
      depthWrite: false,
    });
    const crackA = new THREE.Mesh(crackGeo, crackMat);
    crackA.rotation.z = 0.45;
    crackA.position.z = 0.01;

    const crackB = new THREE.Mesh(crackGeo, crackMat);
    crackB.rotation.z = -0.58;
    crackB.position.set(0.12, -0.1, 0.01);

    group.add(rock, crackA, crackB);
    geometries.push(rockGeo, crackGeo);
    materials.push(rockMat, crackMat);
  }

  return { group, geometries, materials };
}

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
  let crowHelmTexture: THREE.Texture | null = null;
  let inputController: ArenaInputController | null = null;
  let simulation: ArenaSimulation | null = null;
  let currentNodeId = options.initialNodeId ?? 1;
  let currentFacingX: 1 | -1 = 1;
  let hunterOriginX = DEFAULT_HUNTER_GROUND_X + 0.6;
  let hunterOriginY = DEFAULT_PLATFORM_SURFACE_Y + 1.65;
  let worldAimAngleRad = 0.2;
  let localAimAngleRad = 0.2;
  let elapsedSec = 0;

  let simGeneration = 0;
  let flashFramesRemaining = 0;
  let corruptionSpike = 0;
  let baseCorruption = 0;
  let shakeIntensity = 0;
  let disposed = false;

  const crowRigs = new Map<number, CrowRig>();
  const pendingCrowRigs = new Set<number>();
  const lastCrowPositions = new Map<number, { x: number; y: number }>();
  const hazardVisuals = new Map<number, HazardVisualEntry>();
  const firedArrowMeta = new Map<
    number,
    { material: 'steel' | 'twig'; isParryShot: boolean }
  >();
  const arrowRenderBuffer: PooledArrowRenderState[] = [];
  const simUnsubscribes: (() => void)[] = [];

  // Reusable scratch allocations (zero per-frame heap churn)
  const activeIdsSet = new Set<number>();
  const liveArrowIdsSet = new Set<number>();
  const tmpAimPivot = new THREE.Vector3();
  const tmpMuzzle = new THREE.Vector3();

  const clearCrowRigs = (): void => {
    for (const rig of crowRigs.values()) {
      diorama.playLayer.remove(rig.root);
      rig.dispose();
    }
    crowRigs.clear();
    pendingCrowRigs.clear();
    lastCrowPositions.clear();
  };

  const clearHazardVisuals = (): void => {
    for (const entry of hazardVisuals.values()) {
      diorama.playLayer.remove(entry.group);
      for (const geo of entry.geometries) geo.dispose();
      for (const mat of entry.materials) mat.dispose();
    }
    hazardVisuals.clear();
  };

  const syncHazardVisuals = (hazards: readonly ArenaHazard[]): void => {
    for (const hazard of hazards) {
      let entry = hazardVisuals.get(hazard.id);
      if (!entry) {
        entry = buildHazardVisual(hazard);
        diorama.playLayer.add(entry.group);
        hazardVisuals.set(hazard.id, entry);
      }
      entry.group.visible = !hazard.triggered;
    }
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

  const syncShotOriginFromMuzzle = (): void => {
    if (!archerRig || !simulation) return;
    archerRig.getMuzzleWorldPosition(tmpMuzzle);
    simulation.setShotOrigin(tmpMuzzle.x, tmpMuzzle.y);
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
        const crowRig = crowRigs.get(e.targetId);

        if (e.ricocheted) {
          // Sharp metallic/bone ricochet sparks — unmistakable feedback
          vfxPool.spawnSparks(pos.x, pos.y, 10, PAPER_WHITE_HEX);
          vfxPool.spawnSparks(pos.x, pos.y, 5, OLD_GOLD_HEX);
          crowRig?.triggerHitFlinch(0.35);
          shakeIntensity = Math.max(shakeIntensity, 0.08);
          return;
        }

        const color =
          e.zone === 'head' || e.isCrit
            ? BLOOD_RED_HEX
            : e.armorBroken
              ? OLD_GOLD_HEX
              : INK_BLACK_HEX;
        const burstCount = e.zone === 'head' || e.isCrit ? 12 : 7;
        vfxPool.spawnFeatherBurst(pos.x, pos.y, burstCount, color);

        if (e.armorBroken) {
          vfxPool.spawnSparks(pos.x, pos.y, 14, OLD_GOLD_HEX);
        } else if (e.zone === 'head' || e.isCrit) {
          vfxPool.spawnSparks(pos.x, pos.y, 7, PAPER_WHITE_HEX);
        }

        crowRig?.triggerHitFlash(PAPER_WHITE_HEX, 0.055);
        crowRig?.triggerHitFlinch(Math.max(0.45, e.knockbackApplied));

        if (e.armorBroken || e.isCrit || e.zone === 'head') {
          shakeIntensity = Math.max(shakeIntensity, 0.14);
        } else {
          shakeIntensity = Math.max(shakeIntensity, 0.06);
        }
      }),
    );

    simUnsubscribes.push(
      sim.events.on('disruptor:impact', (e) => {
        const pos = lastCrowPositions.get(e.primaryTargetId) ?? { x: 0, y: 1.5 };
        crowRigs.get(e.primaryTargetId)?.triggerHitFlash(ICE_CYAN_HEX, 0.11);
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
      sim.events.on('hazard:triggered', (e) => {
        if (e.kind === 'lantern') {
          vfxPool.spawnShockwave(e.x, e.y, 3.5, OLD_GOLD_HEX);
          vfxPool.spawnFeatherBurst(e.x, e.y, 14, OLD_GOLD_HEX);
          shakeIntensity = Math.max(shakeIntensity, 0.22);
        } else {
          vfxPool.spawnShockwave(e.x, e.y, 2.2, PAPER_WHITE_HEX);
          vfxPool.spawnFeatherBurst(e.x, e.y, 16, BRUSH_DARK_HEX);
          shakeIntensity = Math.max(shakeIntensity, 0.26);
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
    simGeneration += 1;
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

    // Cleanly reset aim angles for facing direction (fixes mirrored Node 3 backwards initial aim)
    worldAimAngleRad = currentFacingX === 1 ? 0.2 : Math.PI - 0.2;
    localAimAngleRad = 0.2;

    baseCorruption = 0;
    corruptionSpike = 0;
    flashFramesRemaining = 0;
    shakeIntensity = 0;
    diorama.postProcess.setUniforms({ uCorruption: 0, uNegativeFlash: 0 });
    firedArrowMeta.clear();

    alignPlatformForFacing(encounter.mirrorHorizontal);
    if (archerRig) {
      archerRig.setPosition(archerGroundX, DEFAULT_PLATFORM_SURFACE_Y, 0);
      archerRig.setFacing(currentFacingX);
      archerRig.setAimState({
        aimAngleRad: localAimAngleRad,
        drawRatio: 0,
        drawFrameIndex: 0,
        sweetSpotActive: false,
        tremorAngleRad: 0,
      });
    }

    clearCrowRigs();
    clearHazardVisuals();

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
    syncShotOriginFromMuzzle();
    syncHazardVisuals(sim.getSnapshot().hazards);
  };

  const ensureCrowRig = (crowId: number, archetypeId: CrowId): void => {
    if (crowRigs.has(crowId) || pendingCrowRigs.has(crowId) || disposed) return;
    pendingCrowRigs.add(crowId);
    const generationAtRequest = simGeneration;

    void createCrowRig(atlasLoader, {
      archetypeId,
      corrupted: currentNodeId === 4 && archetypeId === 'armored',
      helmTexture: archetypeId === 'armored' ? crowHelmTexture : null,
    })
      .then((rig) => {
        pendingCrowRigs.delete(crowId);
        if (disposed || !simulation || generationAtRequest !== simGeneration) {
          rig.dispose();
          return;
        }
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
    simGeneration += 1;
    clearCrowRigs();
    firedArrowMeta.clear();
    simulation.resetForRetry();
    vfxPool.syncArrows([]);
    corruptionSpike = 0;
    flashFramesRemaining = 0;
    shakeIntensity = 0;
    diorama.postProcess.setUniforms({ uCorruption: 0, uNegativeFlash: 0 });
    syncShotOriginFromMuzzle();
    syncHazardVisuals(simulation.getSnapshot().hazards);
  };

  const switchNode = (nodeId: number): void => {
    if (disposed) return;
    buildSimulation(nodeId);
  };

  const start = async (): Promise<void> => {
    const [, loadedHelm, loadedArcher] = await Promise.all([
      diorama.mountDefaultArenaBackdrop(),
      diorama.loadTexture4K('/assets/sprites/crow-helm.png').catch(() => null),
      createArcherRig(atlasLoader),
    ]);
    if (disposed) {
      loadedArcher.dispose();
      return;
    }

    crowHelmTexture = loadedHelm;
    archerRig = loadedArcher;

    diorama.playLayer.add(archerRig.root);
    buildSimulation(currentNodeId);

    inputController = createArenaInputController(
      diorama.renderer.domElement,
      diorama.camera,
      {
        onAimWorldPoint: (worldX, worldY) => {
          let pivotX = hunterOriginX;
          let pivotY = hunterOriginY;
          if (archerRig) {
            archerRig.getAimPivotWorldPosition(tmpAimPivot);
            pivotX = tmpAimPivot.x;
            pivotY = tmpAimPivot.y;
          }
          worldAimAngleRad = Math.atan2(worldY - pivotY, worldX - pivotX);
          localAimAngleRad = computeAimAngleFromPoints(
            pivotX,
            pivotY,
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
          syncShotOriginFromMuzzle();
          simulation?.beginDraw();
        },
        onDrawRelease: () => {
          syncShotOriginFromMuzzle();
          simulation?.releaseShot();
        },
        onDrawCancel: () => {
          simulation?.cancelDraw();
        },
        onDisruptorFire: () => {
          syncShotOriginFromMuzzle();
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

    syncShotOriginFromMuzzle();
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

    syncHazardVisuals(snapshot.hazards);

    // Sync active crows & remove dead ones (reusable Set, zero per-frame allocations)
    activeIdsSet.clear();
    for (const crow of snapshot.crows) {
      activeIdsSet.add(crow.id);
      lastCrowPositions.set(crow.id, { x: crow.x, y: crow.y });

      const rig = crowRigs.get(crow.id);
      if (!rig) {
        ensureCrowRig(crow.id, crow.archetypeId);
        continue;
      }

      const realEmbedded = snapshot.embeddedArrowsByCrow[crow.id] ?? EMPTY_EMBEDDED;

      rig.syncState(
        {
          archetypeId: crow.archetypeId,
          x: crow.x,
          y: crow.y,
          facingX: crow.facingX,
          aiState: crow.aiState,
          frontArmorIntact: crow.frontArmorIntact,
          embeddedArrows: realEmbedded,
        },
        safeDt,
      );
    }

    for (const [crowId, rig] of crowRigs) {
      if (!activeIdsSet.has(crowId)) {
        diorama.playLayer.remove(rig.root);
        rig.dispose();
        crowRigs.delete(crowId);
      }
    }

    // Sync pooled arrows (no heap churn)
    arrowRenderBuffer.length = 0;
    liveArrowIdsSet.clear();
    for (const arrow of snapshot.arrows) {
      liveArrowIdsSet.add(arrow.id);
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
      if (!liveArrowIdsSet.has(id)) firedArrowMeta.delete(id);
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

    // Sync wind force to foreground ash particles & drifting mist
    diorama.setWindForce(snapshot.wind.currentForce);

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
    simGeneration += 1;
    clearSimulationSubscriptions();
    inputController?.dispose();
    clearCrowRigs();
    clearHazardVisuals();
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
