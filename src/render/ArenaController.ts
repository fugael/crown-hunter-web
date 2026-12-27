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
import { DEFAULT_GRAVITY } from '../core/ballistics/BallisticsEngine';
import { PARRY_WINDOW_SEC } from '../core/combat/ParryAndFocusSystem';
import type { OnboardingAction } from '../core/onboarding/OnboardingDirector';
import type { EmbeddedArrowRecord } from '../core/combat/EmbeddedArrowSystem';
import {
  type ArenaHazard,
  countTargetsInHazardRange,
} from '../core/combat/EnvironmentHazardSystem';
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
  type BlindBellRig,
  createBlindBellRig,
  resolveBlindBellSpritePaths,
} from './BlindBellRig';
import {
  DEFAULT_HUNTER_GROUND_X,
  DEFAULT_PLATFORM_SURFACE_Y,
  type DioramaScene,
  computeNodeCrackedRockLayout,
  computePlatformMirrorLayout,
  resolveCrackedRockVisualState,
} from './DioramaScene';
import {
  type BallisticAimArc,
  type PooledArrowRenderState,
  type ProjectileAndParticlePool,
  createBallisticAimArc,
  createProjectileAndParticlePool,
} from './ProjectileAndParticlePool';
import {
  type SpriteAtlasLoader,
  createSpriteAtlasLoader,
} from './SpriteAtlasLoader';
import { RENDER_ORDER } from './dioramaConstants';

const BOW_ORDER: readonly BowId[] = ['hunter', 'willow', 'bone'];
const PURE_WHITE_HEX = 0xffffff;
const PAPER_WHITE_HEX = 0xf2efe9;
const BLOOD_RED_HEX = 0xb81d24;
const ICE_CYAN_HEX = 0x29b6c9;
const OLD_GOLD_HEX = 0xc9a45c;
const INK_BLACK_HEX = 0x0e0e10;
const FALLBACK_LANTERN_HEX = 0x2b2622;
const FALLBACK_CHAIN_HEX = 0x1d1a18;
const FALLBACK_ROCK_HEX = 0x52504d;

const PROP_LANTERN_REL_PATH = 'assets/sprites/prop-lantern.png';
const PROP_CRACKED_ROCK_REL_PATH = 'assets/sprites/prop-cracked-rock.png';
const PROP_CRACKED_ROCK_BROKEN_REL_PATH =
  'assets/sprites/prop-cracked-rock-broken.png';
const PROP_CRACKED_ROCK_DEBRIS_REL_PATH =
  'assets/sprites/prop-cracked-rock-debris.png';

// Measured from optimized 768x1024 gothic lantern engraving (flame at v=0.6347 from top)
export const LANTERN_SPRITE_WIDTH = 2.68;
export const LANTERN_SPRITE_HEIGHT = LANTERN_SPRITE_WIDTH * (1024 / 768);
export const LANTERN_CEILING_OFFSET_Y = 4.6;
const LANTERN_FLAME_DEPTH_FROM_TOP = LANTERN_SPRITE_HEIGHT * (1462.3 / 2304);
const LANTERN_FLAME_OFFSET_X = 0.025;
const LANTERN_CHAIN_EXTENSION_WIDTH = 0.075;

// Measured from optimized 960x667 gothic cracked rock ledge engraving
export const CRACKED_ROCK_SPRITE_WIDTH = 3.85;
export const CRACKED_ROCK_SPRITE_HEIGHT =
  CRACKED_ROCK_SPRITE_WIDTH * (667 / 960);
export const FUNERAL_VISUAL_POOL_SIZE = 3;
const FUNERAL_FEATHERS_PER_SITE = 6;

const EMPTY_EMBEDDED: readonly EmbeddedArrowRecord[] = Object.freeze([]);

function normalizeBaseUrl(rawBase: string | undefined): string {
  const base = rawBase && rawBase.length > 0 ? rawBase : '/';
  return base.endsWith('/') ? base : `${base}/`;
}

export function resolveHazardPropSpritePaths(
  baseUrl?: string,
): Readonly<{
  lanternPath: string;
  crackedRockPath: string;
  crackedRockBrokenPath: string;
  crackedRockDebrisPath: string;
}> {
  const normalizedBase = normalizeBaseUrl(baseUrl ?? import.meta.env.BASE_URL);
  return {
    lanternPath: `${normalizedBase}${PROP_LANTERN_REL_PATH}`,
    crackedRockPath: `${normalizedBase}${PROP_CRACKED_ROCK_REL_PATH}`,
    crackedRockBrokenPath: `${normalizedBase}${PROP_CRACKED_ROCK_BROKEN_REL_PATH}`,
    crackedRockDebrisPath: `${normalizedBase}${PROP_CRACKED_ROCK_DEBRIS_REL_PATH}`,
  };
}

export function computeCrackedRockMirrorScaleX(
  mirrorHorizontal: boolean,
): 1 | -1 {
  // New artwork cliff wall attaches to right edge and overhangs left:
  // normal nodes (+4.2) keep +1; Node 3 (mirrorHorizontal=true, -4.2) flips -1.
  return computeNodeCrackedRockLayout(mirrorHorizontal).anchorScaleX;
}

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
  readonly consecutiveNodeLosses?: number;
  readonly enableParryShowcase?: boolean;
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
  onOnboardingAction?: (action: OnboardingAction) => void;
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
  projectWorldToScreen(
    worldX: number,
    worldY: number,
    out: { x: number; y: number },
  ): boolean;
  retry(context?: ArenaLaunchContext): void;
  dispose(): void;
}

const bowsConfig = parseBowsConfig(bowsRaw);
const bowProfileById = new Map(bowsConfig.bows.map((b) => [b.id, b]));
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

export interface HazardPropTextures {
  readonly lanternTexture?: THREE.Texture | null;
  readonly crackedRockTexture?: THREE.Texture | null;
  readonly crackedRockBrokenTexture?: THREE.Texture | null;
}

export interface HazardVisualEntry {
  readonly kind: 'lantern' | 'cracked_rock';
  readonly group: THREE.Group;
  readonly propMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  readonly intactTexture?: THREE.Texture | null;
  readonly brokenTexture?: THREE.Texture | null;
  rockState?: 'intact' | 'broken';
  readonly pendulumPivot?: THREE.Group;
  readonly chainExtensionMesh?: THREE.Mesh<
    THREE.PlaneGeometry,
    THREE.MeshBasicMaterial
  >;
  readonly candleGlowMesh?: THREE.Mesh<
    THREE.PlaneGeometry,
    THREE.MeshBasicMaterial
  >;
  readonly targetSignalRing?: THREE.Mesh<
    THREE.RingGeometry,
    THREE.MeshBasicMaterial
  >;
  readonly cliffButtressMesh?: THREE.Mesh<
    THREE.PlaneGeometry,
    THREE.MeshBasicMaterial
  >;
  readonly hasTexture: boolean;
  readonly baseOpacity: number;
  readonly baseGlowOpacity: number;
  readonly geometries: THREE.BufferGeometry[];
  readonly materials: THREE.Material[];
  readonly ownedTextures: THREE.Texture[];
}

function createSoftCandleGlowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0.0, 'rgba(201, 164, 92, 0.72)');
  grad.addColorStop(0.38, 'rgba(201, 164, 92, 0.30)');
  grad.addColorStop(0.75, 'rgba(201, 164, 92, 0.08)');
  grad.addColorStop(1.0, 'rgba(201, 164, 92, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function createRockWallButtressTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, 128, 128);
  const grad = ctx.createLinearGradient(0, 0, 128, 0);
  grad.addColorStop(0.0, 'rgba(14, 14, 16, 0)');
  grad.addColorStop(0.28, 'rgba(26, 26, 30, 0.88)');
  grad.addColorStop(1.0, 'rgba(14, 14, 16, 0.96)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  ctx.globalCompositeOperation = 'destination-in';
  const vGrad = ctx.createLinearGradient(0, 0, 0, 128);
  vGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0)');
  vGrad.addColorStop(0.16, 'rgba(255, 255, 255, 0.92)');
  vGrad.addColorStop(0.68, 'rgba(255, 255, 255, 0.78)');
  vGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, 128, 128);
  ctx.globalCompositeOperation = 'source-over';
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function buildHazardVisual(
  hazard: ArenaHazard,
  textures: HazardPropTextures = {},
): HazardVisualEntry {
  const group = new THREE.Group();
  group.name = `Hazard:${hazard.kind}:${hazard.id}`;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const ownedTextures: THREE.Texture[] = [];

  if (hazard.kind === 'lantern') {
    const lanternTex = textures.lanternTexture ?? null;
    if (lanternTex) {
      lanternTex.colorSpace = THREE.SRGBColorSpace;
    }

    // Anchor at top ceiling above viewport so chain + gothic lantern swing as one pendulum
    group.position.set(hazard.x, hazard.y + LANTERN_CEILING_OFFSET_Y, 0.03);

    const pendulumPivot = new THREE.Group();
    pendulumPivot.name = `Hazard:LanternPivot:${hazard.id}`;
    group.add(pendulumPivot);

    const spriteTopY = -(LANTERN_CEILING_OFFSET_Y - LANTERN_FLAME_DEPTH_FROM_TOP);
    const spriteCenterY = spriteTopY - LANTERN_SPRITE_HEIGHT * 0.5;
    const extHeight = Math.max(0.2, Math.abs(spriteTopY) + 0.14);

    const chainGeo = new THREE.PlaneGeometry(
      LANTERN_CHAIN_EXTENSION_WIDTH,
      extHeight,
    );
    const chainMat = new THREE.MeshBasicMaterial({
      color: FALLBACK_CHAIN_HEX,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
    });
    const chainExt = new THREE.Mesh(chainGeo, chainMat);
    chainExt.name = 'Hazard:LanternChainExtension';
    chainExt.position.set(0, -extHeight * 0.5 + 0.04, -0.01);
    chainExt.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS;

    const baseOpacity = lanternTex ? 1 : 0.88;
    const spriteGeo = new THREE.PlaneGeometry(
      LANTERN_SPRITE_WIDTH,
      LANTERN_SPRITE_HEIGHT,
    );
    const spriteMat = new THREE.MeshBasicMaterial({
      map: lanternTex,
      color: lanternTex ? PURE_WHITE_HEX : FALLBACK_LANTERN_HEX,
      transparent: true,
      opacity: baseOpacity,
      alphaTest: lanternTex ? 0.03 : 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const lanternMesh = new THREE.Mesh(spriteGeo, spriteMat);
    lanternMesh.name = 'Hazard:LanternSprite';
    lanternMesh.position.set(0, spriteCenterY, 0);
    lanternMesh.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS;

    const glowTex = createSoftCandleGlowTexture();
    if (glowTex) {
      ownedTextures.push(glowTex);
    }
    const baseGlowOpacity = glowTex ? 0.52 : 0.18;
    const glowGeo = new THREE.PlaneGeometry(1.18, 1.32);
    const glowMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      color: glowTex ? PURE_WHITE_HEX : OLD_GOLD_HEX,
      transparent: true,
      opacity: baseGlowOpacity,
      depthWrite: false,
    });
    const candleGlow = new THREE.Mesh(glowGeo, glowMat);
    candleGlow.name = 'Hazard:LanternGlow';
    candleGlow.position.set(
      LANTERN_FLAME_OFFSET_X,
      -LANTERN_CEILING_OFFSET_Y,
      0.01,
    );
    candleGlow.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS;

    const signalGeo = new THREE.RingGeometry(0.68, 0.74, 24);
    const signalMat = new THREE.MeshBasicMaterial({
      color: OLD_GOLD_HEX,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const targetSignalRing = new THREE.Mesh(signalGeo, signalMat);
    targetSignalRing.name = 'Hazard:TargetSignalRing';
    targetSignalRing.visible = false;
    targetSignalRing.position.set(
      LANTERN_FLAME_OFFSET_X,
      -LANTERN_CEILING_OFFSET_Y,
      0.02,
    );
    targetSignalRing.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS;

    pendulumPivot.add(chainExt, lanternMesh, candleGlow, targetSignalRing);
    geometries.push(chainGeo, spriteGeo, glowGeo, signalGeo);
    materials.push(chainMat, spriteMat, glowMat, signalMat);

    return {
      kind: 'lantern',
      group,
      propMesh: lanternMesh,
      pendulumPivot,
      chainExtensionMesh: chainExt,
      candleGlowMesh: candleGlow,
      targetSignalRing,
      hasTexture: lanternTex !== null,
      baseOpacity,
      baseGlowOpacity,
      geometries,
      materials,
      ownedTextures,
    };
  } else {
    const rockTex = textures.crackedRockTexture ?? null;
    const brokenTex = textures.crackedRockBrokenTexture ?? null;
    if (rockTex) {
      rockTex.colorSpace = THREE.SRGBColorSpace;
    }
    if (brokenTex) {
      brokenTex.colorSpace = THREE.SRGBColorSpace;
    }

    group.position.set(hazard.x, hazard.y, 0.03);
    const baseOpacity = rockTex ? 1 : 0.9;
    const rockGeo = new THREE.PlaneGeometry(
      CRACKED_ROCK_SPRITE_WIDTH,
      CRACKED_ROCK_SPRITE_HEIGHT,
    );
    const rockMat = new THREE.MeshBasicMaterial({
      map: rockTex,
      color: rockTex ? PURE_WHITE_HEX : FALLBACK_ROCK_HEX,
      transparent: true,
      opacity: baseOpacity,
      alphaTest: rockTex ? 0.03 : 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const rockMesh = new THREE.Mesh(rockGeo, rockMat);
    rockMesh.name = 'Hazard:CrackedRockSprite';
    rockMesh.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS;

    const rockLayout = computeNodeCrackedRockLayout(hazard.x < 0);
    const buttressTex = createRockWallButtressTexture();
    if (buttressTex) ownedTextures.push(buttressTex);
    const buttressGeo = new THREE.PlaneGeometry(
      rockLayout.wallExtensionWidth,
      CRACKED_ROCK_SPRITE_HEIGHT * 0.92,
    );
    const buttressMat = new THREE.MeshBasicMaterial({
      map: buttressTex,
      color: buttressTex ? PURE_WHITE_HEX : INK_BLACK_HEX,
      transparent: true,
      opacity: buttressTex ? 0.94 : 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const cliffButtressMesh = new THREE.Mesh(buttressGeo, buttressMat);
    cliffButtressMesh.name = 'Hazard:CrackedRockButtress';
    cliffButtressMesh.position.set(rockLayout.wallExtensionOffsetX, 0.14, -0.01);
    cliffButtressMesh.scale.x = rockLayout.anchorScaleX;
    cliffButtressMesh.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS;

    const signalGeo = new THREE.RingGeometry(0.92, 0.98, 24);
    const signalMat = new THREE.MeshBasicMaterial({
      color: OLD_GOLD_HEX,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const targetSignalRing = new THREE.Mesh(signalGeo, signalMat);
    targetSignalRing.name = 'Hazard:TargetSignalRing';
    targetSignalRing.visible = false;
    targetSignalRing.position.set(0, -0.1, 0.02);
    targetSignalRing.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS;

    group.add(cliffButtressMesh, rockMesh, targetSignalRing);
    geometries.push(buttressGeo, rockGeo, signalGeo);
    materials.push(buttressMat, rockMat, signalMat);
    return {
      kind: 'cracked_rock',
      group,
      propMesh: rockMesh,
      intactTexture: rockTex,
      brokenTexture: brokenTex,
      rockState: 'intact',
      targetSignalRing,
      cliffButtressMesh,
      hasTexture: rockTex !== null,
      baseOpacity,
      baseGlowOpacity: 0,
      geometries,
      materials,
      ownedTextures,
    };
  }
}

export function syncHazardVisualState(
  entry: HazardVisualEntry,
  hazard: ArenaHazard,
  elapsedSec: number,
  windForce: number,
  mirrorHorizontal: boolean,
  targetsInRange = 0,
): void {
  const intact = !hazard.triggered;
  const hasTargets = intact && targetsInRange > 0;
  const safeTime = Number.isFinite(elapsedSec) ? elapsedSec : 0;
  const pulse = 0.5 + 0.5 * Math.sin(safeTime * 7.5);
  entry.group.visible = intact;

  if (entry.targetSignalRing) {
    entry.targetSignalRing.visible = hasTargets;
    if (hasTargets) {
      entry.targetSignalRing.material.opacity = 0.32 + pulse * 0.48;
      entry.targetSignalRing.scale.setScalar(0.94 + pulse * 0.14);
    } else {
      entry.targetSignalRing.material.opacity = 0;
    }
  }

  if (entry.kind === 'lantern') {
    entry.group.position.x = hazard.x;
    entry.group.position.y = hazard.y + LANTERN_CEILING_OFFSET_Y;

    if (!intact) {
      entry.propMesh.material.opacity = 0;
      if (entry.chainExtensionMesh) {
        entry.chainExtensionMesh.material.opacity = 0;
      }
      if (entry.candleGlowMesh) {
        entry.candleGlowMesh.material.opacity = 0;
      }
      return;
    }

    entry.propMesh.material.opacity = entry.baseOpacity;
    if (entry.chainExtensionMesh) {
      entry.chainExtensionMesh.material.opacity = 0.96;
    }

    if (entry.pendulumPivot) {
      const safeWind = Number.isFinite(windForce) ? windForce : 0;
      const windTilt = safeWind * 0.032;
      const ambientSway = Math.sin(safeTime * 1.9 + hazard.x) * 0.07;
      const alertJitter = hasTargets ? Math.sin(safeTime * 14) * 0.018 : 0;
      entry.pendulumPivot.rotation.z = windTilt + ambientSway + alertJitter;

      if (entry.candleGlowMesh) {
        const flicker =
          0.92 +
          Math.sin(safeTime * 14.3) * 0.06 +
          Math.sin(safeTime * 23.7) * 0.04;
        entry.candleGlowMesh.scale.setScalar(flicker);
        const alertBoost = hasTargets ? 0.24 * pulse : 0;
        entry.candleGlowMesh.material.opacity = Math.max(
          0,
          Math.min(
            1,
            entry.baseGlowOpacity * (0.82 + (flicker - 0.82) * 1.1) + alertBoost,
          ),
        );
      }
    }
  } else {
    const rockLayout = computeNodeCrackedRockLayout(mirrorHorizontal);
    const rockState = resolveCrackedRockVisualState(hazard.triggered);
    entry.rockState = rockState;
    entry.group.position.x = hazard.x;
    entry.group.position.y = hazard.y;
    entry.propMesh.scale.x = rockLayout.anchorScaleX;
    entry.propMesh.position.x =
      rockLayout.spriteOffsetX + (hasTargets ? Math.sin(safeTime * 26) * 0.032 : 0);

    const hasBrokenTex = entry.brokenTexture !== null && entry.brokenTexture !== undefined;
    if (rockState === 'broken' && hasBrokenTex) {
      // Leave the broken cliff-ledge scar permanently visible aligned to the cliff wall
      entry.group.visible = true;
      if (entry.propMesh.material.map !== entry.brokenTexture) {
        entry.propMesh.material.map = entry.brokenTexture!;
        entry.propMesh.material.needsUpdate = true;
      }
      entry.propMesh.material.opacity = entry.baseOpacity;
      if (entry.cliffButtressMesh) {
        entry.cliffButtressMesh.position.x = rockLayout.wallExtensionOffsetX;
        entry.cliffButtressMesh.scale.x = rockLayout.anchorScaleX;
        entry.cliffButtressMesh.material.opacity = 0.94;
      }
    } else {
      entry.group.visible = intact;
      if (entry.intactTexture && entry.propMesh.material.map !== entry.intactTexture) {
        entry.propMesh.material.map = entry.intactTexture;
        entry.propMesh.material.needsUpdate = true;
      }
      entry.propMesh.material.opacity = intact ? entry.baseOpacity : 0;
      if (entry.cliffButtressMesh) {
        entry.cliffButtressMesh.position.x = rockLayout.wallExtensionOffsetX;
        entry.cliffButtressMesh.scale.x = rockLayout.anchorScaleX;
        entry.cliffButtressMesh.material.opacity = intact ? 0.94 : 0;
      }
    }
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
  const ballisticAimArc: BallisticAimArc = createBallisticAimArc(
    diorama.playLayer,
  );

  let archerRig: ArcherRig | null = null;
  let blindBellRig: BlindBellRig | null = null;
  let blindBellTorsoTexture: THREE.Texture | null = null;
  let blindBellWingFrontTexture: THREE.Texture | null = null;
  let blindBellWingBackTexture: THREE.Texture | null = null;
  let blindBellBellTexture: THREE.Texture | null = null;
  let blindBellTexturesLoading = false;
  let crowHelmTexture: THREE.Texture | null = null;
  let lanternPropTexture: THREE.Texture | null = null;
  let crackedRockPropTexture: THREE.Texture | null = null;
  let crackedRockBrokenPropTexture: THREE.Texture | null = null;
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
  let visualHitStopSec = 0;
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
  const tmpProjVec = new THREE.Vector3();
  let lastFocusActiveForOnboarding = false;

  // Pre-allocated zero-GC Crow Funeral (3.2s) feather vortex & muted gold ring pool
  const funeralRingGeo = new THREE.RingGeometry(0.98, 1.05, 32);
  const funeralFeatherGeo = new THREE.PlaneGeometry(0.16, 0.055);
  const funeralVisualPool: {
    group: THREE.Group;
    ringMat: THREE.MeshBasicMaterial;
    featherMat: THREE.MeshBasicMaterial;
    feathers: THREE.Mesh[];
    phase: number;
  }[] = [];
  for (let i = 0; i < FUNERAL_VISUAL_POOL_SIZE; i++) {
    const group = new THREE.Group();
    group.name = `CrowFuneralVortex:${i}`;
    group.visible = false;
    const ringMat = new THREE.MeshBasicMaterial({
      color: OLD_GOLD_HEX,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(funeralRingGeo, ringMat);
    ringMesh.scale.set(1, 0.38, 1);
    ringMesh.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS + 3;
    group.add(ringMesh);

    const featherMat = new THREE.MeshBasicMaterial({
      color: INK_BLACK_HEX,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const feathers: THREE.Mesh[] = [];
    for (let f = 0; f < FUNERAL_FEATHERS_PER_SITE; f++) {
      const fm = new THREE.Mesh(funeralFeatherGeo, featherMat);
      fm.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS + 4;
      group.add(fm);
      feathers.push(fm);
    }
    diorama.playLayer.add(group);
    funeralVisualPool.push({
      group,
      ringMat,
      featherMat,
      feathers,
      phase: i * 1.1,
    });
  }

  const syncFuneralVisuals = (
    funerals: readonly { readonly x: number; readonly y: number; readonly remainingSec: number }[],
    dt: number,
  ): void => {
    for (let i = 0; i < FUNERAL_VISUAL_POOL_SIZE; i++) {
      const rig = funeralVisualPool[i];
      if (!rig) continue;
      const site = funerals[i];
      if (!site) {
        rig.group.visible = false;
        continue;
      }
      rig.group.visible = true;
      rig.group.position.set(site.x, site.y, 0.02);
      rig.phase += dt * 3.2;
      const fade = Math.max(0, Math.min(1, site.remainingSec / 0.65));
      rig.ringMat.opacity = 0.48 * fade;
      rig.featherMat.opacity = 0.82 * fade;
      for (let f = 0; f < rig.feathers.length; f++) {
        const fm = rig.feathers[f]!;
        const angle = rig.phase + (f * Math.PI * 2) / rig.feathers.length;
        const heightCycle = (rig.phase * 0.35 + f / rig.feathers.length) % 1;
        const radius = 0.45 + 0.45 * (1 - heightCycle * 0.35);
        fm.position.set(
          Math.cos(angle) * radius,
          heightCycle * 1.05 + Math.sin(angle) * 0.12,
          0.03,
        );
        fm.rotation.z = angle + Math.PI * 0.25;
      }
    }
  };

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
      for (const tex of entry.ownedTextures) tex.dispose();
    }
    hazardVisuals.clear();
  };

  const hazardRangeTargets: { id: number; active: boolean; x: number; y: number }[] = [];

  const syncHazardVisuals = (
    hazards: readonly ArenaHazard[],
    windForce = 0,
    crows: readonly { readonly id: number; readonly x: number; readonly y: number }[] = [],
  ): void => {
    hazardRangeTargets.length = crows.length;
    for (let i = 0; i < crows.length; i++) {
      const c = crows[i]!;
      let slot = hazardRangeTargets[i];
      if (!slot) {
        slot = { id: c.id, active: true, x: c.x, y: c.y };
        hazardRangeTargets[i] = slot;
      } else {
        slot.id = c.id;
        slot.active = true;
        slot.x = c.x;
        slot.y = c.y;
      }
    }
    const mirrorHorizontal = currentFacingX === -1;
    for (const hazard of hazards) {
      let entry = hazardVisuals.get(hazard.id);
      if (!entry) {
        entry = buildHazardVisual(hazard, {
          lanternTexture: lanternPropTexture,
          crackedRockTexture: crackedRockPropTexture,
          crackedRockBrokenTexture: crackedRockBrokenPropTexture,
        });
        diorama.playLayer.add(entry.group);
        hazardVisuals.set(hazard.id, entry);
      }
      const inRange = countTargetsInHazardRange(hazard, hazardRangeTargets);
      syncHazardVisualState(
        entry,
        hazard,
        elapsedSec,
        windForce,
        mirrorHorizontal,
        inRange,
      );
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
    diorama.setNodeBackdropProfile(currentNodeId, mirrorHorizontal);
  };

  const ensureBlindBellTextures = (): void => {
    if (
      disposed ||
      blindBellTexturesLoading ||
      (blindBellTorsoTexture &&
        blindBellWingFrontTexture &&
        blindBellWingBackTexture &&
        blindBellBellTexture)
    ) {
      return;
    }
    blindBellTexturesLoading = true;
    const bossPaths = resolveBlindBellSpritePaths('/');
    void Promise.all([
      blindBellTorsoTexture
        ? Promise.resolve(blindBellTorsoTexture)
        : diorama.loadTexture4K(bossPaths.torsoPath).catch(() => null),
      blindBellWingFrontTexture
        ? Promise.resolve(blindBellWingFrontTexture)
        : diorama.loadTexture4K(bossPaths.wingFrontPath).catch(() => null),
      blindBellWingBackTexture
        ? Promise.resolve(blindBellWingBackTexture)
        : diorama.loadTexture4K(bossPaths.wingBackPath).catch(() => null),
      blindBellBellTexture
        ? Promise.resolve(blindBellBellTexture)
        : diorama.loadTexture4K(bossPaths.bellPath).catch(() => null),
    ]).then(([torsoTex, wfTex, wbTex, bellTex]) => {
      blindBellTexturesLoading = false;
      if (disposed) return;
      if (torsoTex) blindBellTorsoTexture = torsoTex;
      if (wfTex) blindBellWingFrontTexture = wfTex;
      if (wbTex) blindBellWingBackTexture = wbTex;
      if (bellTex) blindBellBellTexture = bellTex;
      blindBellRig?.setPartTextures({
        torso: blindBellTorsoTexture,
        wingFront: blindBellWingFrontTexture,
        wingBack: blindBellWingBackTexture,
        bell: blindBellBellTexture,
      });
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
        if (e.quality === 'weak') {
          options.onOnboardingAction?.('weak_tap');
        } else {
          options.onOnboardingAction?.('valid_shot');
          if (e.quality === 'sweet_spot') {
            options.onOnboardingAction?.('sweet_spot_shot');
          }
        }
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
        archerRig?.triggerRelease();
      }),
    );

    simUnsubscribes.push(
      sim.events.on('arrow:hit', (e) => {
        const pos = resolveHitPosition(e.targetId, 0, 1.5, e.zone === 'head');
        const crowRig = crowRigs.get(e.targetId);

        if (e.ricocheted) {
          options.onOnboardingAction?.('armor_ricochet');
          vfxPool.spawnResistantSpark(pos.x, pos.y);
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
            options.onOnboardingAction?.('boss_resisted_hit');
            vfxPool.spawnResistantSpark(pos.x, pos.y);
            blindBellRig?.triggerResistantHitShudder();
            shakeIntensity = Math.max(shakeIntensity, 0.045);
          } else {
            vfxPool.spawnHitBurst(pos.x, pos.y, {
              isCrit: Boolean(e.isCrit),
              isKill: e.died,
              count: 16,
            });
            blindBellRig?.triggerHitFlash(PAPER_WHITE_HEX, 0.08);
            shakeIntensity = Math.max(shakeIntensity, 0.18);
          }
          return;
        }

        if (e.zone === 'head') {
          options.onOnboardingAction?.('headshot');
        }
        if (e.armorBroken) {
          options.onOnboardingAction?.('armor_broken');
          vfxPool.spawnArmorShatter(pos.x, pos.y);
        } else {
          vfxPool.spawnHitBurst(pos.x, pos.y, {
            isCrit: Boolean(e.isCrit || e.zone === 'head'),
            isKill: e.died,
            count: e.zone === 'head' || e.isCrit ? 12 : 7,
          });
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
          options.onOnboardingAction?.('pin_shatter');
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
          options.onOnboardingAction?.('lantern_triggered');
          vfxPool.spawnShockwave(e.x, e.y, 3.5, OLD_GOLD_HEX);
          vfxPool.spawnLanternSmokeCloud(e.x, e.y, 4.0);
          shakeIntensity = Math.max(shakeIntensity, 0.22);
        } else {
          vfxPool.spawnShockwave(e.x, e.y, 2.35, OLD_GOLD_HEX);
          vfxPool.spawnSparks(e.x, e.y, 12, OLD_GOLD_HEX);
          vfxPool.spawnInkPuff(e.x, e.y, 14, INK_BLACK_HEX);
          vfxPool.spawnRockDebrisBurst(e.x, e.y, 10);
          visualHitStopSec = Math.max(visualHitStopSec, 0.06);
          shakeIntensity = Math.max(shakeIntensity, 0.3);
        }
      }),
    );

    simUnsubscribes.push(
      sim.events.on('parry:triggered', (e) => {
        options.onOnboardingAction?.('parry');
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
      sim.events.on('onboarding:parry_showcase', (e) => {
        vfxPool.spawnShockwave(e.x, e.y, 1.9, OLD_GOLD_HEX);
        vfxPool.spawnSparks(e.x, e.y, 8, OLD_GOLD_HEX);
      }),
    );

    simUnsubscribes.push(
      sim.events.on('crow:died', (e) => {
        options.onOnboardingAction?.('arrow_refund');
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
        vfxPool.spawnHitBurst(pos.x, pos.y, { isKill: true, count: 14 });
      }),
    );

    simUnsubscribes.push(
      sim.events.on('hunter:damaged', () => {
        corruptionSpike = 0.62;
        shakeIntensity = Math.max(shakeIntensity, 0.3);
        archerRig?.triggerHurt();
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
            torsoTexture: blindBellTorsoTexture,
            wingFrontTexture: blindBellWingFrontTexture,
            wingBackTexture: blindBellWingBackTexture,
            bellTexture: blindBellBellTexture,
          });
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
        options.onOnboardingAction?.('boss_deafened');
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
    diorama.resetCameraZoom();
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
    for (const rig of funeralVisualPool) {
      rig.group.visible = false;
    }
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
      consecutiveNodeLosses: context.consecutiveNodeLosses ?? 0,
      enableParryShowcase: context.enableParryShowcase,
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
    if (simulation?.selectBow(bowId) && bowId === 'bone') {
      options.onOnboardingAction?.('bone_selected');
    }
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
    ballisticAimArc.hide();
    archerRig?.setDefeat(false);
    vfxPool.syncArrows([]);
    vfxPool.clearParticles();
    for (const rig of funeralVisualPool) {
      rig.group.visible = false;
    }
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
    diorama.resetCameraZoom();
    visualHitStopSec = 0;
    syncShotOriginFromMuzzle();
    syncHazardVisuals(simulation.getSnapshot().hazards);
  };

  const switchNode = (nodeId: number, context?: ArenaLaunchContext): void => {
    if (disposed) return;
    buildSimulation(nodeId, context ?? currentLaunchContext);
  };

  const start = async (): Promise<void> => {
    const propPaths = resolveHazardPropSpritePaths('/');
    const [
      ,
      loadedHelm,
      loadedLantern,
      loadedRock,
      loadedRockBroken,
      loadedRockDebris,
      loadedArcher,
    ] = await Promise.all([
      diorama.mountDefaultArenaBackdrop(),
      diorama.loadTexture4K('/assets/sprites/crow-helm.png').catch(() => null),
      diorama.loadTexture4K(propPaths.lanternPath).catch(() => null),
      diorama.loadTexture4K(propPaths.crackedRockPath).catch(() => null),
      diorama.loadTexture4K(propPaths.crackedRockBrokenPath).catch(() => null),
      diorama.loadTexture4K(propPaths.crackedRockDebrisPath).catch(() => null),
      createArcherRig(atlasLoader, {
        loadTexture: (texPath) => diorama.loadTexture4K(texPath),
      }),
    ]);
    if (disposed) {
      loadedArcher.dispose();
      return;
    }

    crowHelmTexture = loadedHelm;
    lanternPropTexture = loadedLantern;
    crackedRockPropTexture = loadedRock;
    crackedRockBrokenPropTexture = loadedRockBroken;
    vfxPool.setRockDebrisTexture(loadedRockDebris);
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
            archerRig?.triggerDisruptor();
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
    if (visualHitStopSec > 0) {
      visualHitStopSec = Math.max(0, visualHitStopSec - safeDt);
      diorama.renderFrame(elapsedSec);
      return;
    }
    elapsedSec += safeDt;

    syncShotOriginFromMuzzle();
    simulation.advanceFrame(safeDt);
    const snapshot = simulation.getSnapshot();
    if (snapshot.focusAndParry.focusActive && !lastFocusActiveForOnboarding) {
      options.onOnboardingAction?.('focus_used');
    }
    lastFocusActiveForOnboarding = snapshot.focusAndParry.focusActive;

    // Update Archer rig with diegetic bow & steel/twig arrow state
    if (archerRig) {
      const activeBowProfile = bowProfileById.get(snapshot.activeBowId);
      const effectiveWindSens = activeBowProfile?.windSensitivity ?? 1.0;
      const baseSpeed = activeBowProfile?.launchSpeed ?? 21.5;
      archerRig.setAimState({
        aimAngleRad: localAimAngleRad,
        drawRatio: snapshot.charge.drawRatio,
        drawFrameIndex: snapshot.charge.drawFrameIndex,
        sweetSpotActive: snapshot.charge.sweetSpotActive,
        tremorAngleRad: snapshot.charge.tremorAngleRad,
        activeBowId: snapshot.activeBowId,
        nextShotMaterial: snapshot.quiver.nextShotMaterial,
        windForce: snapshot.wind.currentForce,
        windSensitivity: effectiveWindSens,
        launchSpeed: baseSpeed,
        gravity: DEFAULT_GRAVITY,
        isFocusActive: snapshot.focusAndParry.focusActive,
        isDefeated: snapshot.outcome === 'defeat',
      });
      archerRig.update(safeDt);

      if (
        snapshot.charge.isDrawing &&
        snapshot.charge.drawRatio > 0.08 &&
        snapshot.outcome === 'ongoing'
      ) {
        archerRig.getMuzzleWorldPosition(tmpMuzzle);
        const chargeT = Math.max(
          0,
          Math.min(1, (snapshot.charge.drawRatio - 0.25) / 0.75),
        );
        const speedMult = snapshot.charge.sweetSpotActive
          ? 1.12
          : snapshot.charge.drawRatio < 0.25
            ? 0.25
            : 0.45 + 0.55 * chargeT;
        const previewWindSens =
          effectiveWindSens *
          snapshot.activeRelicModifiers.windSensitivityMultiplier;
        ballisticAimArc.update(
          tmpMuzzle.x,
          tmpMuzzle.y,
          worldAimAngleRad + snapshot.charge.tremorAngleRad,
          baseSpeed * speedMult,
          snapshot.wind.currentForce,
          previewWindSens,
          DEFAULT_GRAVITY,
          snapshot.charge.drawRatio,
        );
      } else {
        ballisticAimArc.hide();
      }
    } else {
      ballisticAimArc.hide();
    }

    syncHazardVisuals(snapshot.hazards, snapshot.wind.currentForce, snapshot.crows);
    syncFuneralVisuals(snapshot.funerals, safeDt);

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
        crow.timeToImpactSec <= PARRY_WINDOW_SEC;
      const parryWindowRatio = inParryWindow
        ? Math.max(0, Math.min(1, crow.timeToImpactSec / PARRY_WINDOW_SEC))
        : 0;
      const minForShatter =
        snapshot.disruptor.minArrowsForShatter <= 2
          ? 1
          : snapshot.disruptor.minArrowsForShatter;
      const disruptorShatterReady =
        snapshot.disruptor.unlocked &&
        snapshot.disruptor.ready &&
        realEmbedded.length >= minForShatter;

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
          parryWindowRatio,
          targetWorldX: hunterOriginX,
          targetWorldY: hunterOriginY,
          disruptorShatterReady,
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
          torsoTexture: blindBellTorsoTexture,
          wingFrontTexture: blindBellWingFrontTexture,
          wingBackTexture: blindBellWingBackTexture,
          bellTexture: blindBellBellTexture,
        });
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
    vfxPool.update(safeDt, snapshot.wind.currentForce);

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

    // Sync wind force, aim-safe bow draw zoom & vignette tension
    diorama.setWindForce(snapshot.wind.currentForce);
    diorama.setDrawCameraZoom(snapshot.charge.drawRatio, snapshot.focusAndParry.focusActive, paused || snapshot.outcome !== 'ongoing');

    // Camera parallax + render-only shake offset (restored immediately for aim purity)
    diorama.update(safeDt);
    let sx = 0;
    let sy = 0;
    if (shakeIntensity > 0.001) {
      const scaledShake = shakeIntensity * screenShakeIntensity;
      sx = Math.sin(elapsedSec * 67) * scaledShake;
      sy = Math.cos(elapsedSec * 83) * scaledShake;
      diorama.camera.position.x += sx;
      diorama.camera.position.y += sy;
      shakeIntensity = Math.max(0, shakeIntensity - safeDt * 1.4);
    }
    diorama.renderFrame(elapsedSec);
    if (sx !== 0 || sy !== 0) {
      diorama.camera.position.x -= sx;
      diorama.camera.position.y -= sy;
    }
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
    for (const rig of funeralVisualPool) {
      diorama.playLayer.remove(rig.group);
      rig.ringMat.dispose();
      rig.featherMat.dispose();
    }
    funeralVisualPool.length = 0;
    funeralRingGeo.dispose();
    funeralFeatherGeo.dispose();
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
    ballisticAimArc.dispose();
    vfxPool.dispose();
    atlasLoader.dispose();
  };

  const projectWorldToScreen = (
    worldX: number,
    worldY: number,
    out: { x: number; y: number },
  ): boolean => {
    if (disposed) return false;
    const rect = diorama.renderer.domElement.getBoundingClientRect();
    const width = rect.width || (typeof window !== 'undefined' ? window.innerWidth : 1280);
    const height = rect.height || (typeof window !== 'undefined' ? window.innerHeight : 720);
    if (width <= 0 || height <= 0) return false;
    tmpProjVec.set(worldX, worldY, 0);
    tmpProjVec.project(diorama.camera);
    if (tmpProjVec.z < -1 || tmpProjVec.z > 1) return false;
    out.x = rect.left + (tmpProjVec.x * 0.5 + 0.5) * width;
    out.y = rect.top + (-tmpProjVec.y * 0.5 + 0.5) * height;
    return true;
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
        ballisticAimArc.hide();
        simulation?.cancelDraw();
        simulation?.setFocusActive(false);
        flashFramesRemaining = 0;
        diorama.postProcess.setUniforms({
          uNegativeFlash: 0.0,
          uDrawTension: 0.0,
        });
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
    projectWorldToScreen,
    retry,
    dispose,
  };
}
