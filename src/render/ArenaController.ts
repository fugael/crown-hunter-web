import * as THREE from 'three';
import type {
  ArenaAudioBridge,
  WhisperCallback,
} from '../audio/ArenaAudioBridge';
import {
  type ArenaSimulation,
  type ArenaSnapshot,
  BOSS_PARRY_THREAT_ID,
  createArenaSimulation,
} from '../core/ArenaSimulation';
import type { EmbeddedArrowRecord } from '../core/combat/EmbeddedArrowSystem';
import type { ArenaHazard } from '../core/combat/EnvironmentHazardSystem';
import {
  type BowId,
  type CrowId,
  type EncounterProfile,
  parseBowsConfig,
  parseCrowsConfig,
  parseEncountersConfig,
  parseRelicsConfig,
} from '../core/schemas/gameDataSchemas';
import bowsRaw from '../data/bows.json';
import crowsRaw from '../data/crows.json';
import encountersRaw from '../data/encounters.json';
import relicsRaw from '../data/relics.json';
import { type ArcherRig, createArcherRig } from './ArcherRig';
import {
  type ArenaInputController,
  computeAimAngleFromPoints,
  createArenaInputController,
} from './ArenaInputController';
import { type CrowRig, createCrowRig } from './CrowRig';
import {
  BLIND_BELL_BELL_TEXTURE_PATH,
  BLIND_BELL_BODY_TEXTURE_PATH,
  type BlindBellRig,
  createBlindBellRig,
} from './BlindBellRig';
import {
  DEFAULT_HUNTER_GROUND_X,
  DEFAULT_PLATFORM_SURFACE_Y,
  type DioramaScene,
  computePlatformMirrorLayout,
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
import { RENDER_ORDER } from './dioramaConstants';

const BOW_ORDER: readonly BowId[] = ['hunter', 'willow', 'bone'];
const PAPER_WHITE_HEX = 0xf2efe9;
const BRUSH_DARK_HEX = 0x6b6b70;
const BLOOD_RED_HEX = 0xb81d24;
const ICE_CYAN_HEX = 0x29b6c9;
const OLD_GOLD_HEX = 0xc9a45c;
const INK_BLACK_HEX = 0x0e0e10;

const EMPTY_EMBEDDED: readonly EmbeddedArrowRecord[] = Object.freeze([]);

export interface ArenaHudMeta {
  readonly unlockedBowIds: readonly BowId[];
  readonly disruptorUnlocked: boolean;
  readonly equippedRelicIds: readonly string[];
  readonly upgradedRelicIds?: readonly string[];
  readonly ironSealCount: number;
  readonly maxIronSeals: number;
  readonly recoveryLockRatio: number;
}

export interface ArenaLaunchContext {
  readonly unlockedBows?: readonly BowId[];
  readonly disruptorUnlocked?: boolean;
  readonly equippedRelicIds?: readonly string[];
  readonly upgradedRelicIds?: readonly string[];
  readonly stolenRelicId?: string | null;
  readonly corruptionLevel?: number;
  readonly ironSealCount?: number;
}

export interface ArenaControllerOptions {
  initialNodeId?: number;
  unlockAllForPlaytest?: boolean;
  onSnapshot?: (snapshot: ArenaSnapshot, hudMeta?: ArenaHudMeta) => void;
  audio?: ArenaAudioBridge;
  onWhisper?: WhisperCallback;
  onOutcome?: (event: { nodeId: number; outcome: 'victory' | 'defeat' }) => void;
  onRelicRecovered?: (relicId: string) => void;
  onRetryRequested?: (nodeId: number) => void;
}

export function canTriggerRetryKey(outcome: string, paused: boolean): boolean {
  return !paused && outcome === 'defeat';
}

export function shouldPersistArenaOutcome(
  isSandboxPreview: boolean,
  unlockAllForPlaytest: boolean,
): boolean {
  return !isSandboxPreview && !unlockAllForPlaytest;
}

export interface ArenaController {
  start(): Promise<void>;
  update(rawDt: number): void;
  switchNode(nodeId: number, context?: ArenaLaunchContext): void;
  getCurrentNodeId(): number;
  selectBow(bowId: BowId): void;
  setPaused(paused: boolean): void;
  setScreenShakeIntensity(scale: number): void;
  setUnlockAllForPlaytest(enabled: boolean): void;
  isUnlockAllForPlaytest(): boolean;
  retry(context?: ArenaLaunchContext): void;
  dispose(): void;
}

interface HazardVisualEntry {
  readonly kind: 'lantern' | 'cracked_rock';
  readonly group: THREE.Group;
  readonly pendulumPivot?: THREE.Group;
  readonly flameMesh?: THREE.Mesh;
  readonly haloMesh?: THREE.Mesh;
  readonly geometries: THREE.BufferGeometry[];
  readonly materials: THREE.Material[];
}

const bowsConfig = parseBowsConfig(bowsRaw);
const crowsConfig = parseCrowsConfig(crowsRaw);
const encountersConfig = parseEncountersConfig(encountersRaw);
const relicsConfig = parseRelicsConfig(relicsRaw);

function resolveEncounterForNode(nodeId: number): EncounterProfile {
  const exact = encountersConfig.encounters.find((e) => e.nodeId === nodeId);
  if (exact) return exact;
  // Clean fallback template for Act II/III nodes (5..12) before EPOCH 6-8 bespoke encounters
  const templateIndex = (Math.max(1, nodeId) - 1) % encountersConfig.encounters.length;
  const template = encountersConfig.encounters[templateIndex]!;
  const act = nodeId <= 4 ? 1 : nodeId <= 8 ? 2 : 3;
  return {
    ...template,
    nodeId,
    act,
    localeKey: `node.${nodeId}`,
    mirrorHorizontal: nodeId % 3 === 0,
    maxActiveTokens: act >= 2 ? 2 : template.maxActiveTokens,
    windEnabled: nodeId >= 2,
    bossId: undefined,
    unlockBowId: undefined,
    rewardRelicId: undefined,
  };
}

function buildHazardVisual(hazard: ArenaHazard): HazardVisualEntry {
  const group = new THREE.Group();
  group.name = `Hazard:${hazard.kind}:${hazard.id}`;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  if (hazard.kind === 'lantern') {
    // Anchor at top chain ceiling so the lantern physically swings like a pendulum in the wind!
    const chainLen = 4.2;
    group.position.set(hazard.x, hazard.y + chainLen, 0.03);

    const pendulumPivot = new THREE.Group();
    group.add(pendulumPivot);

    const chainGeo = new THREE.PlaneGeometry(0.05, chainLen);
    const chainMat = new THREE.MeshBasicMaterial({
      color: BRUSH_DARK_HEX,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    const chain = new THREE.Mesh(chainGeo, chainMat);
    chain.position.set(0, -chainLen * 0.5, -0.01);
    chain.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS + 4;

    const frameGeo = new THREE.PlaneGeometry(0.46, 0.62);
    const frameMat = new THREE.MeshBasicMaterial({
      color: INK_BLACK_HEX,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    const frame = new THREE.Mesh(frameGeo, frameMat);
    frame.position.set(0, -chainLen, 0);
    frame.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS + 4;

    const flameGeo = new THREE.CircleGeometry(0.22, 12);
    const flameMat = new THREE.MeshBasicMaterial({
      color: OLD_GOLD_HEX,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    });
    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(0, -chainLen, 0.01);
    flame.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS + 5;

    const haloGeo = new THREE.RingGeometry(0.32, 0.62, 22);
    const haloMat = new THREE.MeshBasicMaterial({
      color: OLD_GOLD_HEX,
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.set(0, -chainLen, 0.005);
    halo.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS + 5;

    pendulumPivot.add(chain, frame, flame, halo);
    geometries.push(chainGeo, frameGeo, flameGeo, haloGeo);
    materials.push(chainMat, frameMat, flameMat, haloMat);

    return {
      kind: 'lantern',
      group,
      pendulumPivot,
      flameMesh: flame,
      haloMesh: halo,
      geometries,
      materials,
    };
  } else {
    group.position.set(hazard.x, hazard.y, 0.03);
    const rockGeo = new THREE.CircleGeometry(0.68, 7);
    const rockMat = new THREE.MeshBasicMaterial({
      color: BRUSH_DARK_HEX,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    const rock = new THREE.Mesh(rockGeo, rockMat);
    rock.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS + 4;

    const crackGeo = new THREE.PlaneGeometry(0.88, 0.07);
    const crackMat = new THREE.MeshBasicMaterial({
      color: PAPER_WHITE_HEX,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    const crackA = new THREE.Mesh(crackGeo, crackMat);
    crackA.rotation.z = 0.45;
    crackA.position.z = 0.01;
    crackA.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS + 5;

    const crackB = new THREE.Mesh(crackGeo, crackMat);
    crackB.rotation.z = -0.58;
    crackB.position.set(0.12, -0.1, 0.01);
    crackB.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS + 5;

    group.add(rock, crackA, crackB);
    geometries.push(rockGeo, crackGeo);
    materials.push(rockMat, crackMat);
    return { kind: 'cracked_rock', group, geometries, materials };
  }
}

export function createArenaController(
  diorama: DioramaScene,
  options: ArenaControllerOptions = {},
): ArenaController {
  let unlockAllForPlaytest = options.unlockAllForPlaytest ?? false;
  let paused = false;
  let screenShakeIntensity = 1.0;
  let currentLaunchContext: ArenaLaunchContext = {};
  let currentUnlockedBowIds: readonly BowId[] = ['hunter'];
  let currentIronSealCount = 0;
  const atlasLoader: SpriteAtlasLoader = createSpriteAtlasLoader(
    diorama.loadTexture4K,
  );
  const vfxPool: ProjectileAndParticlePool = createProjectileAndParticlePool(
    diorama.playLayer,
  );

  let archerRig: ArcherRig | null = null;
  let blindBellRig: BlindBellRig | null = null;
  let blindBellBodyTexture: THREE.Texture | null = null;
  let blindBellBellTexture: THREE.Texture | null = null;
  let blindBellTexturesLoading = false;
  let blindBellRigHasTextures = false;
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
  const crowFacingMap = new Map<number, 1 | -1>();
  const crowSlipstreamTimers = new Map<number, number>();
  const hazardVisuals = new Map<number, HazardVisualEntry>();
  const firedArrowMeta = new Map<
    number,
    { bowId: BowId; material: 'steel' | 'twig'; isParryShot: boolean }
  >();
  const arrowRenderBuffer: PooledArrowRenderState[] = [];
  const simUnsubscribes: (() => void)[] = [];
  let audioDetach: (() => void) | null = null;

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
    crowFacingMap.clear();
    crowSlipstreamTimers.clear();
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
    audioDetach?.();
    audioDetach = null;
  };

  const alignPlatformForFacing = (mirrorHorizontal: boolean): void => {
    const platformGroup = diorama.playLayer.getObjectByName(
      'defaultCliffPlatformGroup',
    );
    if (platformGroup) {
      platformGroup.scale.x = computePlatformMirrorLayout(mirrorHorizontal).groupScaleX;
    }
    diorama.setMirrorHorizontal(mirrorHorizontal);
  };

  const ensureBlindBellTextures = (): void => {
    if (
      disposed ||
      blindBellTexturesLoading ||
      (blindBellBodyTexture && blindBellBellTexture)
    ) {
      return;
    }
    blindBellTexturesLoading = true;
    void Promise.all([
      blindBellBodyTexture
        ? Promise.resolve(blindBellBodyTexture)
        : diorama.loadTexture4K(BLIND_BELL_BODY_TEXTURE_PATH).catch(() => null),
      blindBellBellTexture
        ? Promise.resolve(blindBellBellTexture)
        : diorama.loadTexture4K(BLIND_BELL_BELL_TEXTURE_PATH).catch(() => null),
    ]).then(([bodyTex, bellTex]) => {
      blindBellTexturesLoading = false;
      if (disposed) return;
      if (bodyTex) blindBellBodyTexture = bodyTex;
      if (bellTex) blindBellBellTexture = bellTex;
      if (
        blindBellRig &&
        !blindBellRigHasTextures &&
        blindBellBodyTexture &&
        blindBellBellTexture
      ) {
        const wasVisible = blindBellRig.root.visible;
        diorama.playLayer.remove(blindBellRig.root);
        blindBellRig.dispose();
        blindBellRig = createBlindBellRig({
          bodyTexture: blindBellBodyTexture,
          bellTexture: blindBellBellTexture,
        });
        blindBellRig.root.visible = wasVisible;
        blindBellRigHasTextures = true;
        diorama.playLayer.add(blindBellRig.root);
      }
    });
  };

  const syncShotOriginFromMuzzle = (): void => {
    if (!archerRig || !simulation) return;
    archerRig.getMuzzleWorldPosition(tmpMuzzle);
    simulation.setShotOrigin(tmpMuzzle.x, tmpMuzzle.y);
  };

  const resolveHitPosition = (
    targetId: number,
    fallbackX: number,
    fallbackY: number,
    preferBell = false,
  ): { x: number; y: number } => {
    if (targetId === BOSS_PARRY_THREAT_ID) {
      const boss = simulation?.getSnapshot().boss;
      if (boss) {
        return preferBell
          ? { x: boss.bellX, y: boss.bellY }
          : { x: boss.x, y: boss.y };
      }
    }
    return lastCrowPositions.get(targetId) ?? { x: fallbackX, y: fallbackY };
  };

  const attachEventJuice = (sim: ArenaSimulation): void => {
    clearSimulationSubscriptions();

    simUnsubscribes.push(
      sim.events.on('arrow:fired', (e) => {
        firedArrowMeta.set(e.arrowId, {
          bowId: e.bowId,
          material: e.material,
          isParryShot: e.isParryShot,
        });

        // Distinct tactile personality for the 3 bows (Willow / Hunter / Bone Heavy Bow)
        const recoilStrength =
          e.bowId === 'bone' ? 0.22 : e.bowId === 'willow' ? 0.035 : 0.085;
        diorama.addCameraRecoil(
          -Math.cos(worldAimAngleRad) * recoilStrength,
          -Math.sin(worldAimAngleRad) * recoilStrength * 0.7,
        );

        if (e.bowId === 'bone' && archerRig) {
          archerRig.getMuzzleWorldPosition(tmpMuzzle);
          vfxPool.spawnShockwave(tmpMuzzle.x, tmpMuzzle.y, 0.85, PAPER_WHITE_HEX);
          vfxPool.spawnSparks(tmpMuzzle.x, tmpMuzzle.y, 4, OLD_GOLD_HEX);
        }
      }),
    );

    simUnsubscribes.push(
      sim.events.on('arrow:hit', (e) => {
        const pos = resolveHitPosition(e.targetId, 0, 1.5, e.zone === 'head');
        const crowRig = crowRigs.get(e.targetId);

        if (e.ricocheted) {
          vfxPool.spawnSparks(pos.x, pos.y, 10, PAPER_WHITE_HEX);
          vfxPool.spawnSparks(pos.x, pos.y, 5, OLD_GOLD_HEX);
          crowRig?.triggerHitFlinch(0.35);
          shakeIntensity = Math.max(shakeIntensity, 0.08);
          return;
        }

        if (e.targetId === BOSS_PARRY_THREAT_ID) {
          const bSnap = sim.getSnapshot().boss;
          const isBossExposed = Boolean(
            bSnap?.isDeafened || bSnap?.isParryStaggered || e.isCrit,
          );
          if (!isBossExposed) {
            vfxPool.spawnSparks(pos.x, pos.y, 7, PAPER_WHITE_HEX);
            vfxPool.spawnSparks(pos.x, pos.y, 3, OLD_GOLD_HEX);
            blindBellRig?.triggerResistantHitShudder();
            shakeIntensity = Math.max(shakeIntensity, 0.045);
          } else {
            vfxPool.spawnFeatherBurst(pos.x, pos.y, 16, BLOOD_RED_HEX);
            vfxPool.spawnInkPuff(pos.x, pos.y, 5, INK_BLACK_HEX);
            blindBellRig?.triggerHitFlash(PAPER_WHITE_HEX, 0.08);
            shakeIntensity = Math.max(shakeIntensity, 0.18);
          }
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
        vfxPool.spawnInkPuff(pos.x, pos.y, 2, INK_BLACK_HEX);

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
        if (e.primaryTargetId === BOSS_PARRY_THREAT_ID && e.triggeredPinShatter) {
          // boss:deafened emits the centered bell shatter shockwave/sparks/flash
          return;
        }
        const pos = resolveHitPosition(
          e.primaryTargetId,
          0,
          1.5,
          e.primaryTargetId === BOSS_PARRY_THREAT_ID,
        );
        if (e.primaryTargetId === BOSS_PARRY_THREAT_ID) {
          blindBellRig?.triggerHitFlash(ICE_CYAN_HEX, 0.11);
        } else {
          crowRigs.get(e.primaryTargetId)?.triggerHitFlash(ICE_CYAN_HEX, 0.11);
        }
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
        const pos = resolveHitPosition(
          e.threatId,
          hunterOriginX + currentFacingX * 1.4,
          hunterOriginY,
        );
        flashFramesRemaining = Math.max(flashFramesRemaining, 2);
        vfxPool.spawnShockwave(pos.x, pos.y, 2.2, OLD_GOLD_HEX);
        shakeIntensity = Math.max(shakeIntensity, 0.24);
      }),
    );

    simUnsubscribes.push(
      sim.events.on('crow:died', (e) => {
        const pos = lastCrowPositions.get(e.crowId) ?? { x: 0, y: 2.0 };
        const facingX = crowFacingMap.get(e.crowId) ?? -1;
        // Tumble Death Arc: crow spins downward shedding feathers & ink-wash puffs
        const tumbleVx = Math.cos(worldAimAngleRad) * 3.4;
        const tumbleVy = Math.max(1.2, Math.sin(worldAimAngleRad) * 2.6 + 1.8);
        const tumbleScale =
          e.archetypeId === 'armored' || e.archetypeId === 'carrier'
            ? 1.25
            : e.archetypeId === 'scout'
              ? 0.85
              : 1.0;
        vfxPool.spawnDeathTumble(
          pos.x,
          pos.y,
          tumbleVx,
          tumbleVy,
          facingX,
          tumbleScale,
        );
        vfxPool.spawnInkPuff(pos.x, pos.y, 4, INK_BLACK_HEX);
        vfxPool.spawnFeatherBurst(pos.x, pos.y, 14, BLOOD_RED_HEX);
      }),
    );

    simUnsubscribes.push(
      sim.events.on('hunter:damaged', () => {
        corruptionSpike = 0.62;
        shakeIntensity = Math.max(shakeIntensity, 0.3);
      }),
    );

    simUnsubscribes.push(
      sim.events.on('arena:outcome', (e) => {
        options.onOutcome?.({ nodeId: currentNodeId, outcome: e.outcome });
      }),
    );

    simUnsubscribes.push(
      sim.events.on('relic:recovered', (e) => {
        options.onRelicRecovered?.(e.relicId);
      }),
    );

    simUnsubscribes.push(
      sim.events.on('boss:spawned', (e) => {
        ensureBlindBellTextures();
        if (!blindBellRig) {
          blindBellRig = createBlindBellRig({
            bodyTexture: blindBellBodyTexture,
            bellTexture: blindBellBellTexture,
          });
          blindBellRigHasTextures = Boolean(
            blindBellBodyTexture && blindBellBellTexture,
          );
          diorama.playLayer.add(blindBellRig.root);
        }
        vfxPool.spawnShockwave(e.x, e.y, 4.2, OLD_GOLD_HEX);
        shakeIntensity = Math.max(shakeIntensity, 0.24);
      }),
    );

    simUnsubscribes.push(
      sim.events.on('boss:sound_lock', (e) => {
        vfxPool.spawnShockwave(e.targetX, e.targetY, 1.8, BLOOD_RED_HEX);
        shakeIntensity = Math.max(shakeIntensity, 0.12);
      }),
    );

    simUnsubscribes.push(
      sim.events.on('boss:deafened', (e) => {
        blindBellRig?.triggerHitFlash(ICE_CYAN_HEX, 0.14);
        vfxPool.spawnShockwave(e.x, e.y, 4.5, ICE_CYAN_HEX);
        vfxPool.spawnSparks(e.x, e.y, 16, OLD_GOLD_HEX);
        flashFramesRemaining = Math.max(flashFramesRemaining, 2);
        shakeIntensity = Math.max(shakeIntensity, 0.3);
      }),
    );

    simUnsubscribes.push(
      sim.events.on('boss:stun_break', (e) => {
        blindBellRig?.triggerStunBreakFeedback();
        vfxPool.spawnShockwave(e.x, e.y, 4.0, ICE_CYAN_HEX);
        vfxPool.spawnShockwave(e.x, e.y, 2.8, OLD_GOLD_HEX);
        shakeIntensity = Math.max(shakeIntensity, 0.24);
      }),
    );

    simUnsubscribes.push(
      sim.events.on('boss:double_dive_chain', (e) => {
        vfxPool.spawnShockwave(e.x, e.y, 3.0, BLOOD_RED_HEX);
        vfxPool.spawnShockwave(e.x, e.y, 2.0, OLD_GOLD_HEX);
        shakeIntensity = Math.max(shakeIntensity, 0.14);
      }),
    );

    simUnsubscribes.push(
      sim.events.on('boss:phase_changed', () => {
        const bPos = resolveHitPosition(BOSS_PARRY_THREAT_ID, 5.6, 4.6);
        vfxPool.spawnShockwave(bPos.x, bPos.y, 5.0, BLOOD_RED_HEX);
        vfxPool.spawnShockwave(bPos.x, bPos.y, 3.6, OLD_GOLD_HEX);
        vfxPool.spawnFeatherBurst(bPos.x, bPos.y, 20, BLOOD_RED_HEX);
        vfxPool.spawnInkPuff(bPos.x, bPos.y, 6, INK_BLACK_HEX);
        shakeIntensity = Math.max(shakeIntensity, 0.32);
      }),
    );

    simUnsubscribes.push(
      sim.events.on('boss:died', (e) => {
        vfxPool.spawnShockwave(e.x, e.y, 5.2, OLD_GOLD_HEX);
        vfxPool.spawnFeatherBurst(e.x, e.y, 24, BLOOD_RED_HEX);
        vfxPool.spawnInkPuff(e.x, e.y, 8, INK_BLACK_HEX);
        flashFramesRemaining = Math.max(flashFramesRemaining, 2);
        shakeIntensity = Math.max(shakeIntensity, 0.36);
      }),
    );
  };

  const buildSimulation = (
    nodeId: number,
    context: ArenaLaunchContext = currentLaunchContext,
  ): void => {
    simGeneration += 1;
    currentLaunchContext = { ...context };
    const encounter = resolveEncounterForNode(nodeId);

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

    baseCorruption = Math.max(0, Math.min(1, context.corruptionLevel ?? 0));
    corruptionSpike = 0;
    flashFramesRemaining = 0;
    shakeIntensity = 0;
    diorama.postProcess.setUniforms({
      uCorruption: baseCorruption,
      uNegativeFlash: 0,
    });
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
    vfxPool.syncArrows([]);
    vfxPool.clearParticles();
    if (blindBellRig) {
      blindBellRig.resetFeedback();
      blindBellRig.root.visible = false;
    }
    if (encounter.bossId === 'blind_bell') {
      ensureBlindBellTextures();
    }

    const resolvedUnlockedBows: readonly BowId[] = unlockAllForPlaytest
      ? ['hunter', 'willow', 'bone']
      : context.unlockedBows
        ? [...context.unlockedBows]
        : encounter.unlockBowId
          ? ['hunter', encounter.unlockBowId]
          : ['hunter'];
    currentUnlockedBowIds = resolvedUnlockedBows;
    currentIronSealCount = Math.max(
      0,
      Math.min(3, Math.floor(context.ironSealCount ?? 0)),
    );

    const sim = createArenaSimulation({
      seed: 1000 + encounter.nodeId * 137,
      bowsConfig,
      crowsConfig,
      encounter,
      hunterOrigin: { x: hunterOriginX, y: hunterOriginY },
      initialUnlockedBows: resolvedUnlockedBows,
      initiallyUnlockDisruptor: unlockAllForPlaytest
        ? true
        : context.disruptorUnlocked,
      equippedRelicIds: context.equippedRelicIds,
      upgradedRelicIds: context.upgradedRelicIds,
      relicsConfig,
      stolenRelicId: context.stolenRelicId ?? null,
    });

    simulation = sim;
    attachEventJuice(sim);
    audioDetach =
      options.audio?.attachSimulation(sim, encounter.nodeId, options.onWhisper) ??
      null;
    sim.setAimAngle(worldAimAngleRad);
    syncShotOriginFromMuzzle();
    syncHazardVisuals(sim.getSnapshot().hazards);
    if (encounter.bossId === 'blind_bell') {
      ensureBlindBellTextures();
    }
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
        if (disposed || !simulation || generationAtRequest !== simGeneration) {
          rig.dispose();
          return;
        }
        pendingCrowRigs.delete(crowId);
        const alive = simulation.getSnapshot().crows.some((c) => c.id === crowId);
        if (!alive) {
          rig.dispose();
          return;
        }
        diorama.playLayer.add(rig.root);
        crowRigs.set(crowId, rig);
      })
      .catch(() => {
        if (generationAtRequest === simGeneration) {
          pendingCrowRigs.delete(crowId);
        }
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

  const retry = (context?: ArenaLaunchContext): void => {
    if (!simulation) return;
    options.audio?.resetForRetry();
    vfxPool.syncArrows([]);
    vfxPool.clearParticles();
    if (blindBellRig) {
      blindBellRig.resetFeedback();
      blindBellRig.root.visible = false;
    }
    if (context) {
      buildSimulation(currentNodeId, context);
      return;
    }
    simGeneration += 1;
    clearCrowRigs();
    firedArrowMeta.clear();
    simulation.resetForRetry();
    corruptionSpike = 0;
    flashFramesRemaining = 0;
    shakeIntensity = 0;
    diorama.postProcess.setUniforms({
      uCorruption: baseCorruption,
      uNegativeFlash: 0,
    });
    syncShotOriginFromMuzzle();
    syncHazardVisuals(simulation.getSnapshot().hazards);
  };

  const switchNode = (nodeId: number, context?: ArenaLaunchContext): void => {
    if (disposed) return;
    buildSimulation(nodeId, context ?? currentLaunchContext);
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
          if (paused) return;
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
          // Very gentle aim look-ahead so reticle feels responsive without target drift
          const normAimX = Math.max(-1, Math.min(1, (worldX - pivotX) / 14));
          const normAimY = Math.max(-1, Math.min(1, (worldY - pivotY) / 9));
          diorama.setAimLookAhead(normAimX, normAimY);
        },
        onParallax: (normX, normY) => {
          if (paused) return;
          diorama.setParallaxTarget(normX, normY);
        },
        onDrawStart: () => {
          if (paused) return;
          syncShotOriginFromMuzzle();
          simulation?.beginDraw();
        },
        onDrawRelease: () => {
          if (paused) return;
          syncShotOriginFromMuzzle();
          simulation?.releaseShot();
        },
        onDrawCancel: () => {
          simulation?.cancelDraw();
        },
        onDisruptorFire: () => {
          if (paused) return;
          syncShotOriginFromMuzzle();
          const fired = simulation?.fireDisruptor(worldAimAngleRad);
          if (fired) {
            options.audio?.onDisruptorFire();
          }
        },
        onSelectBow: (bowId) => {
          if (paused) return;
          selectBow(bowId);
        },
        onCycleBow: (dir) => {
          if (paused) return;
          cycleBow(dir);
        },
        onFocusChange: (active) => {
          if (paused && active) return;
          simulation?.setFocusActive(active);
        },
        onRetry: () => {
          if (!simulation) return;
          if (!canTriggerRetryKey(simulation.getSnapshot().outcome, paused)) {
            return;
          }
          if (options.onRetryRequested) {
            options.onRetryRequested(currentNodeId);
          } else {
            retry();
          }
        },
      },
    );
  };

  const update = (rawDt: number): void => {
    if (disposed || !simulation) return;
    if (paused) {
      diorama.renderFrame(elapsedSec);
      return;
    }
    const safeDt = Number.isFinite(rawDt) && rawDt > 0 ? Math.min(rawDt, 0.1) : 0;
    elapsedSec += safeDt;

    syncShotOriginFromMuzzle();
    simulation.advanceFrame(safeDt);
    const snapshot = simulation.getSnapshot();

    // Update Archer rig with diegetic bow & steel/twig arrow state
    if (archerRig) {
      archerRig.setAimState({
        aimAngleRad: localAimAngleRad,
        drawRatio: snapshot.charge.drawRatio,
        drawFrameIndex: snapshot.charge.drawFrameIndex,
        sweetSpotActive: snapshot.charge.sweetSpotActive,
        tremorAngleRad: snapshot.charge.tremorAngleRad,
        activeBowId: snapshot.activeBowId,
        nextShotMaterial: snapshot.quiver.nextShotMaterial,
      });
      archerRig.update(safeDt);
    }

    syncHazardVisuals(snapshot.hazards);

    // Animate hanging lantern pendulum sway & organic candlelight flicker
    for (const entry of hazardVisuals.values()) {
      if (entry.kind === 'lantern' && entry.group.visible && entry.pendulumPivot) {
        const windTilt = snapshot.wind.currentForce * 0.032;
        const ambientSway = Math.sin(elapsedSec * 1.9 + entry.group.position.x) * 0.07;
        entry.pendulumPivot.rotation.z = windTilt + ambientSway;

        const flicker =
          0.92 +
          Math.sin(elapsedSec * 14.3) * 0.06 +
          Math.sin(elapsedSec * 23.7) * 0.04;
        entry.flameMesh?.scale.setScalar(flicker);
        entry.haloMesh?.scale.setScalar(0.95 + (flicker - 0.92) * 1.4);
      }
    }

    // Sync active crows & remove dead ones (reusable Set, zero per-frame allocations)
    activeIdsSet.clear();
    for (const crow of snapshot.crows) {
      activeIdsSet.add(crow.id);
      const prevPos = lastCrowPositions.get(crow.id);
      const vx = prevPos && safeDt > 1e-4 ? (crow.x - prevPos.x) / safeDt : 0;
      const vy = prevPos && safeDt > 1e-4 ? (crow.y - prevPos.y) / safeDt : 0;
      if (prevPos) {
        prevPos.x = crow.x;
        prevPos.y = crow.y;
      } else {
        lastCrowPositions.set(crow.id, { x: crow.x, y: crow.y });
      }
      crowFacingMap.set(crow.id, crow.facingX);

      const rig = crowRigs.get(crow.id);
      if (!rig) {
        ensureCrowRig(crow.id, crow.archetypeId);
        continue;
      }

      const realEmbedded = snapshot.embeddedArrowsByCrow[crow.id] ?? EMPTY_EMBEDDED;
      const inParryWindow =
        crow.aiState === 'diving' &&
        crow.timeToImpactSec > 0 &&
        crow.timeToImpactSec <= 0.3;

      rig.syncState(
        {
          archetypeId: crow.archetypeId,
          x: crow.x,
          y: crow.y,
          facingX: crow.facingX,
          aiState: crow.aiState,
          frontArmorIntact: crow.frontArmorIntact,
          embeddedArrows: realEmbedded,
          vx,
          vy,
          inParryWindow,
        },
        safeDt,
      );

      // Shed delicate calligraphic air-tear slipstream while diving
      if (crow.aiState === 'diving') {
        const nextTimer = (crowSlipstreamTimers.get(crow.id) ?? 0) + safeDt;
        if (nextTimer >= 0.065) {
          crowSlipstreamTimers.set(crow.id, 0);
          const diveAngle = Math.atan2(vy, vx);
          vfxPool.spawnSlipstream(crow.x, crow.y, diveAngle);
        } else {
          crowSlipstreamTimers.set(crow.id, nextTimer);
        }
      }
    }

    for (const [crowId, rig] of crowRigs) {
      if (!activeIdsSet.has(crowId)) {
        diorama.playLayer.remove(rig.root);
        rig.dispose();
        crowRigs.delete(crowId);
        crowSlipstreamTimers.delete(crowId);
        lastCrowPositions.delete(crowId);
        crowFacingMap.delete(crowId);
      }
    }

    // Sync Boss I (Blind Bell) rig if active
    if (snapshot.boss) {
      ensureBlindBellTextures();
      if (!blindBellRig) {
        blindBellRig = createBlindBellRig({
          bodyTexture: blindBellBodyTexture,
          bellTexture: blindBellBellTexture,
        });
        blindBellRigHasTextures = Boolean(
          blindBellBodyTexture && blindBellBellTexture,
        );
        diorama.playLayer.add(blindBellRig.root);
      }
      blindBellRig.syncState(snapshot.boss, safeDt);
    } else if (blindBellRig) {
      blindBellRig.root.visible = false;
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
        bowId: meta?.bowId,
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
    } else if (diorama.postProcess.getUniformValue('uNegativeFlash') !== 0) {
      diorama.postProcess.setUniforms({ uNegativeFlash: 0.0 });
    }

    if (corruptionSpike > 0) {
      corruptionSpike = Math.max(0, corruptionSpike - safeDt * 1.8);
      diorama.postProcess.setUniforms({
        uCorruption: Math.min(1, baseCorruption + corruptionSpike),
      });
    }

    // Sync wind force & Focus Lock zoom/breath vignette
    diorama.setWindForce(snapshot.wind.currentForce);
    diorama.setFocusZoom(
      snapshot.focusAndParry.focusActive,
      snapshot.charge.drawRatio,
    );

    // Camera parallax + subtle shake decay
    diorama.update(safeDt);
    if (shakeIntensity > 0.001) {
      const scaledShake = shakeIntensity * screenShakeIntensity;
      const sx = Math.sin(elapsedSec * 67) * scaledShake;
      const sy = Math.cos(elapsedSec * 83) * scaledShake;
      diorama.camera.position.x += sx;
      diorama.camera.position.y += sy;
      shakeIntensity = Math.max(0, shakeIntensity - safeDt * 1.4);
    }

    diorama.renderFrame(elapsedSec);
    options.audio?.syncFrame(snapshot, safeDt);
    options.onSnapshot?.(snapshot, {
      unlockedBowIds: currentUnlockedBowIds,
      disruptorUnlocked: snapshot.disruptor.unlocked,
      equippedRelicIds: currentLaunchContext.equippedRelicIds ?? [],
      upgradedRelicIds: currentLaunchContext.upgradedRelicIds ?? [],
      ironSealCount: currentIronSealCount,
      maxIronSeals: 3,
      recoveryLockRatio: snapshot.recoveryLockRatio,
    });
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    simGeneration += 1;
    clearSimulationSubscriptions();
    inputController?.dispose();
    clearCrowRigs();
    clearHazardVisuals();
    vfxPool.syncArrows([]);
    vfxPool.clearParticles();
    if (blindBellRig) {
      blindBellRig.resetFeedback();
      blindBellRig.root.visible = false;
    }
    if (archerRig) {
      diorama.playLayer.remove(archerRig.root);
      archerRig.dispose();
      archerRig = null;
    }
    if (blindBellRig) {
      diorama.playLayer.remove(blindBellRig.root);
      blindBellRig.dispose();
      blindBellRig = null;
    }
    vfxPool.dispose();
    atlasLoader.dispose();
  };

  return {
    start,
    update,
    switchNode,
    getCurrentNodeId: () => currentNodeId,
    selectBow,
    setPaused: (nextPaused: boolean) => {
      paused = nextPaused;
      if (paused) {
        simulation?.cancelDraw();
        simulation?.setFocusActive(false);
        flashFramesRemaining = 0;
        diorama.postProcess.setUniforms({ uNegativeFlash: 0.0 });
      }
    },
    setScreenShakeIntensity: (scale: number) => {
      screenShakeIntensity = Number.isFinite(scale)
        ? Math.max(0, Math.min(1, scale))
        : 1;
    },
    setUnlockAllForPlaytest: (enabled: boolean) => {
      unlockAllForPlaytest = enabled;
      buildSimulation(currentNodeId, currentLaunchContext);
    },
    isUnlockAllForPlaytest: () => unlockAllForPlaytest,
    retry,
    dispose,
  };
}
