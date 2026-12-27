import * as THREE from 'three';
import {
  type AtmosphereProfile,
  computeAtmosphereProfile,
  createGodRaysMaterial,
  createValleyMistMaterial,
  wrapAtmosphereScalar,
} from './AtmosphereShaders';
import {
  type PostProcessPipeline,
  createPostProcessPipeline,
} from './PostProcessPipeline';
import {
  MAX_DEVICE_PIXEL_RATIO,
  RENDER_ORDER,
  clampDevicePixelRatio,
} from './dioramaConstants';

export const DIORAMA_Z_SKY = -20;
export const DIORAMA_Z_MID_MIST = -12;
export const DIORAMA_Z_MID = -10;
export const DIORAMA_Z_NEAR_MIST = -3;
export const DIORAMA_Z_PLAY = 0;
export const DIORAMA_Z_GOD_RAYS = 2.2;
export const DIORAMA_Z_FORE = 4;

export const MAX_RENDER_PIXEL_RATIO = MAX_DEVICE_PIXEL_RATIO;
export const PARALLAX_MAX_OFFSET_X = 0.65;
export const PARALLAX_MAX_OFFSET_Y = 0.35;
export const DEFAULT_PLATFORM_SURFACE_Y = -2.2;
export const DEFAULT_HUNTER_GROUND_X = -7.0;

const BACKDROP_REL_PATH = 'assets/sprites/backdrop-ashvalley-act1.jpg';
const FG_BRANCHES_REL_PATH = 'assets/sprites/fg-branches.png';
const BACKDROP_ASPECT = 16 / 9;

function normalizeBaseUrl(rawBase: string | undefined): string {
  const base = rawBase && rawBase.length > 0 ? rawBase : '/';
  return base.endsWith('/') ? base : `${base}/`;
}

export interface DioramaBackdropPaths {
  readonly backdrop: string;
  readonly foregroundBranches: string;
}

/** Resolves backdrop panorama and foreground branch frame paths with BASE_URL safety. */
export function resolveDioramaBackdropPaths(
  baseUrl?: string,
): DioramaBackdropPaths {
  const base = normalizeBaseUrl(baseUrl ?? import.meta.env.BASE_URL);
  return {
    backdrop: `${base}${BACKDROP_REL_PATH}`,
    foregroundBranches: `${base}${FG_BRANCHES_REL_PATH}`,
  };
}

export interface NodeBackdropProfile {
  readonly nodeId: number;
  readonly backdropScale: number;
  readonly backdropOffsetX: number;
  readonly backdropTintHex: number;
  readonly backdropMirrorX: 1 | -1;
  readonly foregroundScale: number;
  readonly foregroundParallaxFactor: number;
  readonly foregroundOpacity: number;
}

/**
 * Deterministic framing & atmosphere progression across Act I nodes (D1–D4).
 * Keeps dark Z=0 actors highly readable over toned parchment/ash skies and
 * guarantees overscan >= 1.08 (backdrop) / >= 1.06 (foreground) during parallax.
 */
export function computeNodeBackdropProfile(
  nodeId: number,
  mirrorHorizontal: boolean,
): NodeBackdropProfile {
  const backdropMirrorX: 1 | -1 = mirrorHorizontal ? -1 : 1;
  switch (nodeId) {
    case 1:
      return {
        nodeId,
        backdropScale: 1.08,
        backdropOffsetX: 0,
        backdropTintHex: 0xa5a097,
        backdropMirrorX,
        foregroundScale: 1.14,
        foregroundParallaxFactor: 1.25,
        foregroundOpacity: 0.92,
      };
    case 2:
      return {
        nodeId,
        backdropScale: 1.11,
        backdropOffsetX: -0.35 * backdropMirrorX,
        backdropTintHex: 0x90969e,
        backdropMirrorX,
        foregroundScale: 1.15,
        foregroundParallaxFactor: 1.25,
        foregroundOpacity: 0.94,
      };
    case 3:
      return {
        nodeId,
        backdropScale: 1.14,
        backdropOffsetX: 0.55 * backdropMirrorX,
        backdropTintHex: 0x7f838a,
        backdropMirrorX,
        foregroundScale: 1.16,
        foregroundParallaxFactor: 1.25,
        foregroundOpacity: 0.95,
      };
    case 4:
      return {
        nodeId,
        backdropScale: 1.22,
        backdropOffsetX: -1.15 * backdropMirrorX,
        backdropTintHex: 0x767275,
        backdropMirrorX,
        foregroundScale: 1.18,
        foregroundParallaxFactor: 1.25,
        foregroundOpacity: 0.96,
      };
    default:
      return {
        nodeId,
        backdropScale: 1.1,
        backdropOffsetX: 0,
        backdropTintHex: 0x8d8b86,
        backdropMirrorX,
        foregroundScale: 1.14,
        foregroundParallaxFactor: 1.25,
        foregroundOpacity: 0.94,
      };
  }
}

export type CrackedRockVisualState = 'intact' | 'broken';

/** Pure visual state helper mapping simulation trigger status to intact/broken cliff engraving. */
export function resolveCrackedRockVisualState(
  triggered: boolean,
): CrackedRockVisualState {
  return triggered ? 'broken' : 'intact';
}

export interface NodeCrackedRockLayout {
  readonly hazardX: number;
  readonly hazardY: number;
  readonly anchorScaleX: 1 | -1;
  readonly spriteOffsetX: number;
  readonly wallExtensionOffsetX: number;
  readonly wallExtensionWidth: number;
}

/**
 * Single source of truth for cracked rock cliff-ledge anchoring.
 * The engraving (`prop-cracked-rock.png`, 960x667) attaches to its right edge and overhangs left:
 * normal nodes (+4.2) keep scaleX=+1 anchored to the right wall;
 * Node 3 (mirrorHorizontal=true, -4.2) flips scaleX=-1 anchored to the left cliff wall,
 * keeping its golden fissure centered directly over the simulation hitbox `(±4.2, 5.4)`.
 */
export function computeNodeCrackedRockLayout(
  mirrorHorizontal: boolean,
): NodeCrackedRockLayout {
  const anchorScaleX: 1 | -1 = mirrorHorizontal ? -1 : 1;
  const hazardX = mirrorHorizontal ? -4.2 : 4.2;
  // Slightly push sprite back edge outward while extending a dark cliff buttress to the viewport rim
  return {
    hazardX,
    hazardY: 5.4,
    anchorScaleX,
    spriteOffsetX: 0.25 * anchorScaleX,
    wallExtensionOffsetX: 4.55 * anchorScaleX,
    wallExtensionWidth: 5.4,
  };
}

export const PLATFORM_SEAM_FEATHER_CONFIG = Object.freeze({
  platformBottomFadeStart: 0.0,
  platformBottomFadeEnd: 0.16,
  platformLeftFadeStart: 0.0,
  platformLeftFadeEnd: 0.05,
  rocksTopFadeStart: 0.68,
  rocksTopFadeEnd: 0.96,
  rocksSideFadeWidth: 0.1,
  rocksBottomFadeEnd: 0.12,
  rocksTintHex: 0x3a393d,
});

export interface PlatformMirrorLayout {
  readonly mirrorHorizontal: boolean;
  readonly groupScaleX: 1 | -1;
  readonly platformX: number;
  readonly rocksPrimaryX: number;
  readonly rocksButtressX: number;
  readonly abyssBaseX: number;
  readonly abyssBaseY: number;
  readonly abyssBaseWidth: number;
  readonly abyssBaseHeight: number;
}

const BASE_PLATFORM_X = -6.2;
const BASE_ROCKS_PRIMARY_X = -6.35;
const BASE_ROCKS_BUTTRESS_X = -4.85;
const BASE_ABYSS_SKIRT_X = -7.8;
const BASE_ABYSS_SKIRT_Y = DEFAULT_PLATFORM_SURFACE_Y - 5.1;
const BASE_ABYSS_SKIRT_WIDTH = 9.2;
const BASE_ABYSS_SKIRT_HEIGHT = 7.4;

export function computePlatformMirrorLayout(
  mirrorHorizontal: boolean,
): PlatformMirrorLayout {
  const groupScaleX: 1 | -1 = mirrorHorizontal ? -1 : 1;
  return {
    mirrorHorizontal,
    groupScaleX,
    platformX: BASE_PLATFORM_X * groupScaleX,
    rocksPrimaryX: BASE_ROCKS_PRIMARY_X * groupScaleX,
    rocksButtressX: BASE_ROCKS_BUTTRESS_X * groupScaleX,
    abyssBaseX: BASE_ABYSS_SKIRT_X * groupScaleX,
    abyssBaseY: BASE_ABYSS_SKIRT_Y,
    abyssBaseWidth: BASE_ABYSS_SKIRT_WIDTH,
    abyssBaseHeight: BASE_ABYSS_SKIRT_HEIGHT,
  };
}

const CAMERA_BASE_X = 0;
const CAMERA_BASE_Y = 1.5;
const CAMERA_BASE_Z = 16;
const CAMERA_BASE_FOV = 42;
export const CAMERA_DRAW_ZOOM_MAX = 1.032;
export const CAMERA_FOCUS_ZOOM_BONUS = 0.013;
const CAMERA_MAX_TOTAL_ZOOM = 1.045;
const CAMERA_ZOOM_IN_LAMBDA = 6.5;
const CAMERA_ZOOM_OUT_LAMBDA = 10.5;
const PARALLAX_DAMPING = 6.0;
const LOOK_AHEAD_MAX_X = 0.22;
const LOOK_AHEAD_MAX_Y = 0.12;
const INK_BLACK_HEX = 0x0e0e10;
const ASH_MOTE_COUNT = 36;

/** Computes bounded `[1.0, 1.045]` camera zoom target from bow draw ratio and focus state. */
export function computeDrawCameraZoomTarget(
  drawRatio: number,
  isFocusActive: boolean,
  isPaused: boolean,
): number {
  if (isPaused) return 1.0;
  const safeDraw = Number.isFinite(drawRatio)
    ? Math.max(0, Math.min(1, drawRatio))
    : 0;
  const focusBonus = isFocusActive ? CAMERA_FOCUS_ZOOM_BONUS : 0;
  const raw = 1.0 + safeDraw * (CAMERA_DRAW_ZOOM_MAX - 1.0) + focusBonus;
  return Math.max(1.0, Math.min(CAMERA_MAX_TOTAL_ZOOM, raw));
}

/** Frame-rate independent exponential camera zoom step (60 Hz / 144 Hz matched). */
export function stepCameraZoom(
  currentZoom: number,
  targetZoom: number,
  dt: number,
): number {
  const safeCurrent = Number.isFinite(currentZoom)
    ? Math.max(1.0, Math.min(CAMERA_MAX_TOTAL_ZOOM, currentZoom))
    : 1.0;
  const safeTarget = Number.isFinite(targetZoom)
    ? Math.max(1.0, Math.min(CAMERA_MAX_TOTAL_ZOOM, targetZoom))
    : 1.0;
  if (!Number.isFinite(dt) || dt <= 0) return safeCurrent;
  const clampDt = Math.min(dt, 0.1);
  const lambda =
    safeTarget > safeCurrent ? CAMERA_ZOOM_IN_LAMBDA : CAMERA_ZOOM_OUT_LAMBDA;
  const alpha = 1 - Math.exp(-lambda * clampDt);
  const next = safeCurrent + (safeTarget - safeCurrent) * alpha;
  return Math.max(1.0, Math.min(CAMERA_MAX_TOTAL_ZOOM, next));
}

export interface DioramaMetrics {
  drawCalls: number;
  triangles: number;
  textures: number;
  pixelRatio: number;
}

export interface DioramaSceneOptions {
  width?: number;
  height?: number;
}

export interface DioramaScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly skyLayer: THREE.Group;
  readonly midLayer: THREE.Group;
  readonly playLayer: THREE.Group;
  readonly foreLayer: THREE.Group;
  readonly postProcess: PostProcessPipeline;
  loadTexture4K(path: string): Promise<THREE.Texture>;
  mountDefaultArenaBackdrop(): Promise<void>;
  setParallaxTarget(normX: number, normY: number): void;
  setAimLookAhead(normX: number, normY: number): void;
  setFocusZoom(active: boolean, drawRatio?: number): void;
  setDrawCameraZoom(
    drawRatio: number,
    isFocusActive: boolean,
    isPaused?: boolean,
  ): void;
  resetCameraZoom(): void;
  ndcToWorld(
    ndcX: number,
    ndcY: number,
    planeZ?: number,
    out?: THREE.Vector3,
  ): THREE.Vector3;
  addCameraRecoil(kickX: number, kickY: number): void;
  setWindForce(windForce: number): void;
  setMirrorHorizontal(mirror: boolean): void;
  setNodeBackdropProfile(nodeId: number, mirrorHorizontal: boolean): void;
  update(dt: number): void;
  renderFrame(elapsedSec: number): void;
  resize(width: number, height: number): void;
  getMetrics(): DioramaMetrics;
  dispose(): void;
}

interface AshMote {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  baseSpeedX: number;
  fallSpeedY: number;
  swayPhase: number;
  swayFreq: number;
  rotSpeed: number;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}

export function createDioramaScene(
  container: HTMLElement,
  options: DioramaSceneOptions = {},
): DioramaScene {
  const initialWidth = Math.max(
    1,
    Math.floor(options.width ?? (container.clientWidth || window.innerWidth || 1280)),
  );
  const initialHeight = Math.max(
    1,
    Math.floor(options.height ?? (container.clientHeight || window.innerHeight || 720)),
  );

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
    alpha: false,
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setPixelRatio(clampDevicePixelRatio(window.devicePixelRatio || 1));
  renderer.setClearColor(INK_BLACK_HEX, 1);
  renderer.setSize(initialWidth, initialHeight);
  renderer.domElement.className = 'ch-diorama-canvas';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(INK_BLACK_HEX);

  const camera = new THREE.PerspectiveCamera(
    42,
    initialWidth / initialHeight,
    0.1,
    100,
  );
  camera.position.set(CAMERA_BASE_X, CAMERA_BASE_Y, CAMERA_BASE_Z);
  camera.lookAt(CAMERA_BASE_X, CAMERA_BASE_Y, 0);

  const skyLayer = new THREE.Group();
  skyLayer.name = 'skyLayer';
  skyLayer.position.z = DIORAMA_Z_SKY;

  const midLayer = new THREE.Group();
  midLayer.name = 'midLayer';
  midLayer.position.z = DIORAMA_Z_MID;

  const playLayer = new THREE.Group();
  playLayer.name = 'playLayer';
  playLayer.position.z = DIORAMA_Z_PLAY;

  const foreLayer = new THREE.Group();
  foreLayer.name = 'foreLayer';
  foreLayer.position.z = DIORAMA_Z_FORE;

  scene.add(skyLayer, midLayer, playLayer, foreLayer);

  const postProcess = createPostProcessPipeline(
    renderer,
    initialWidth,
    initialHeight,
  );

  const textureLoader = new THREE.TextureLoader();
  const managedTextures = new Set<THREE.Texture>();
  const managedGeometries = new Set<THREE.BufferGeometry>();
  const managedMaterials = new Set<THREE.Material>();
  const ashMotes: AshMote[] = [];

  let backdropMounted = false;
  let backdropMountInFlight = false;
  let contextLost = false;
  let skyMeshRef: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null =
    null;
  let foreMeshRef: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null =
    null;
  let midMistMeshRef: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null =
    null;
  let nearMistMeshRef: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null =
    null;
  let godRaysMeshRef: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null =
    null;
  let midMistMatRef: THREE.ShaderMaterial | null = null;
  let nearMistMatRef: THREE.ShaderMaterial | null = null;
  let godRaysMatRef: THREE.ShaderMaterial | null = null;
  let hasBackdropTexture = false;
  let activeBackdropProfile: NodeBackdropProfile = computeNodeBackdropProfile(
    1,
    false,
  );
  let activeAtmosphereProfile: AtmosphereProfile = computeAtmosphereProfile(
    1,
    false,
  );
  let atmosphereTime = 0;
  let midMistDriftX = 0;
  let nearMistDriftX = 0;
  let lastViewportAspect = initialWidth / initialHeight;

  const applyAtmosphereUniforms = (): void => {
    if (midMistMatRef) {
      midMistMatRef.uniforms['uColor']!.value.setHex(
        activeAtmosphereProfile.midMistColorHex,
      );
      midMistMatRef.uniforms['uOpacity']!.value =
        activeAtmosphereProfile.midMistOpacity;
    }
    if (nearMistMatRef) {
      nearMistMatRef.uniforms['uColor']!.value.setHex(
        activeAtmosphereProfile.nearMistColorHex,
      );
      nearMistMatRef.uniforms['uOpacity']!.value =
        activeAtmosphereProfile.nearMistOpacity;
    }
    if (godRaysMatRef) {
      godRaysMatRef.uniforms['uColor']!.value.setHex(
        activeAtmosphereProfile.godRayColorHex,
      );
      godRaysMatRef.uniforms['uIntensity']!.value =
        activeAtmosphereProfile.godRayIntensity;
      godRaysMatRef.uniforms['uSpread']!.value =
        activeAtmosphereProfile.godRaySpread;
      godRaysMatRef.uniforms['uLightOrigin']!.value.set(
        activeAtmosphereProfile.moonOriginX,
        activeAtmosphereProfile.moonOriginY,
      );
    }
  };

  const updateCoverPlaneSizes = (): void => {
    const safeAspect = Math.max(0.5, lastViewportAspect);
    if (skyMeshRef) {
      const skyDist = CAMERA_BASE_Z - DIORAMA_Z_SKY;
      const viewH = 2 * skyDist * Math.tan((CAMERA_BASE_FOV * Math.PI) / 360);
      const viewW = viewH * safeAspect;
      // Cover viewport preserving 16:9 image aspect regardless of window ratio
      const baseH = Math.max(viewH, viewW / BACKDROP_ASPECT);
      const baseW = baseH * BACKDROP_ASPECT;
      const scale = Math.max(1.08, activeBackdropProfile.backdropScale);
      skyMeshRef.scale.set(
        (baseW / (27.64 * BACKDROP_ASPECT)) *
          scale *
          activeBackdropProfile.backdropMirrorX,
        (baseH / 27.64) * scale,
        1,
      );
      skyMeshRef.material.color.setHex(
        hasBackdropTexture ? activeBackdropProfile.backdropTintHex : 0x26262c,
      );
    }
    if (midMistMeshRef) {
      const dist = CAMERA_BASE_Z - DIORAMA_Z_MID_MIST;
      const viewH = 2 * dist * Math.tan((CAMERA_BASE_FOV * Math.PI) / 360);
      const viewW = viewH * safeAspect;
      midMistMeshRef.scale.set(viewW * 1.18, viewH * 1.14, 1);
    }
    if (nearMistMeshRef) {
      const dist = CAMERA_BASE_Z - DIORAMA_Z_NEAR_MIST;
      const viewH = 2 * dist * Math.tan((CAMERA_BASE_FOV * Math.PI) / 360);
      const viewW = viewH * safeAspect;
      nearMistMeshRef.scale.set(viewW * 1.18, viewH * 1.14, 1);
    }
    if (godRaysMeshRef) {
      const dist = CAMERA_BASE_Z - DIORAMA_Z_GOD_RAYS;
      const viewH = 2 * dist * Math.tan((CAMERA_BASE_FOV * Math.PI) / 360);
      const viewW = viewH * safeAspect;
      const baseH = Math.max(viewH, viewW / BACKDROP_ASPECT);
      const baseW = baseH * BACKDROP_ASPECT;
      godRaysMeshRef.scale.set(baseW * 1.12, baseH * 1.12, 1);
    }
    if (foreMeshRef) {
      const foreDist = CAMERA_BASE_Z - DIORAMA_Z_FORE;
      const viewH = 2 * foreDist * Math.tan((CAMERA_BASE_FOV * Math.PI) / 360);
      const viewW = viewH * safeAspect;
      const baseH = Math.max(viewH, viewW / BACKDROP_ASPECT);
      const baseW = baseH * BACKDROP_ASPECT;
      const scale = Math.max(1.06, activeBackdropProfile.foregroundScale);
      foreMeshRef.scale.set(
        (baseW / (9.22 * BACKDROP_ASPECT)) *
          scale *
          activeBackdropProfile.backdropMirrorX,
        (baseH / 9.22) * scale,
        1,
      );
      foreMeshRef.material.opacity = activeBackdropProfile.foregroundOpacity;
    }
  };
  let targetNormX = 0;
  let targetNormY = 0;
  let lookAheadNormX = 0;
  let lookAheadNormY = 0;
  let currentOffsetX = 0;
  let currentOffsetY = 0;
  let recoilOffsetX = 0;
  let recoilOffsetY = 0;
  let targetDrawZoom = 1.0;
  let currentDrawZoom = 1.0;
  let targetDrawTension = 0;
  let currentDrawTension = 0;
  let targetFocusAmount = 0;
  let currentFocusAmount = 0;
  let currentWindForce = 0;
  let swayElapsedSec = 0;
  let disposed = false;

  const tmpRayOrigin = new THREE.Vector3();
  const tmpRayPoint = new THREE.Vector3();
  const tmpRayDir = new THREE.Vector3();

  const treeSwayUniforms = {
    uSwayTime: { value: 0 },
    uWindForce: { value: 0 },
    uMirrorSign: { value: 1 },
  };

  const onContextLost = (event: Event): void => {
    event.preventDefault();
    contextLost = true;
  };
  const onContextRestored = (): void => {
    contextLost = false;
    renderer.setPixelRatio(clampDevicePixelRatio(window.devicePixelRatio || 1));
  };
  renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
  renderer.domElement.addEventListener(
    'webglcontextrestored',
    onContextRestored,
    false,
  );

  const resolveAssetUrl = (path: string): string => {
    const base = import.meta.env.BASE_URL || '/';
    if (path.startsWith('/') && !path.startsWith('//')) {
      return `${base}${path.slice(1)}`;
    }
    return path;
  };

  const loadTexture4K = (path: string): Promise<THREE.Texture> =>
    new Promise((resolve, reject) => {
      textureLoader.load(
        resolveAssetUrl(path),
        (texture) => {
          if (disposed) {
            texture.dispose();
            reject(new Error('DioramaScene was disposed while loading texture.'));
            return;
          }
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.anisotropy = Math.max(
            1,
            Math.min(16, renderer.capabilities.getMaxAnisotropy()),
          );
          texture.minFilter = THREE.LinearMipmapLinearFilter;
          texture.magFilter = THREE.LinearFilter;
          texture.generateMipmaps = true;
          texture.needsUpdate = true;
          managedTextures.add(texture);
          resolve(texture);
        },
        undefined,
        (error) => {
          reject(
            error instanceof Error
              ? error
              : new Error(`Failed to load texture: ${path}`),
          );
        },
      );
    });

  const createAbyssCliffSkirtTexture = (): THREE.CanvasTexture => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Organic dark cliff under-skirt sloping down from the outer wall into the chasm
      ctx.fillStyle = '#0E0E10';
      ctx.beginPath();
      ctx.moveTo(0, 256);
      ctx.lineTo(0, 62);
      ctx.quadraticCurveTo(56, 56, 98, 78);
      ctx.quadraticCurveTo(142, 108, 168, 162);
      ctx.quadraticCurveTo(194, 210, 224, 256);
      ctx.closePath();
      ctx.fill();

      // Feather all 4 borders (top, bottom, left, right) so zero rectangular seam ever shows
      ctx.globalCompositeOperation = 'destination-in';
      const topFade = ctx.createLinearGradient(0, 0, 0, 256);
      topFade.addColorStop(0.0, 'rgba(255, 255, 255, 0)');
      topFade.addColorStop(0.28, 'rgba(255, 255, 255, 0.72)');
      topFade.addColorStop(0.72, 'rgba(255, 255, 255, 0.92)');
      topFade.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = topFade;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const sideFade = ctx.createLinearGradient(0, 0, 256, 0);
      sideFade.addColorStop(0.0, 'rgba(255, 255, 255, 0)');
      sideFade.addColorStop(0.14, 'rgba(255, 255, 255, 1)');
      sideFade.addColorStop(0.56, 'rgba(255, 255, 255, 0.52)');
      sideFade.addColorStop(0.92, 'rgba(255, 255, 255, 0)');
      sideFade.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = sideFade;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = 'source-over';
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    managedTextures.add(texture);
    return texture;
  };

  const mountDefaultArenaBackdrop = async (): Promise<void> => {
    if (backdropMounted || backdropMountInFlight || disposed) return;
    backdropMountInFlight = true;

    let platformTexture: THREE.Texture;
    let platformRocksTexture: THREE.Texture;
    let backdropTexture: THREE.Texture | null;
    let fgBranchesTexture: THREE.Texture | null;
    const backdropPaths = resolveDioramaBackdropPaths('/');
    try {
      [
        platformTexture,
        platformRocksTexture,
        backdropTexture,
        fgBranchesTexture,
      ] = await Promise.all([
        loadTexture4K('/assets/sprites/platform-000.png'),
        loadTexture4K('/assets/sprites/platform-rocks.png'),
        loadTexture4K(backdropPaths.backdrop).catch(() => null),
        loadTexture4K(backdropPaths.foregroundBranches).catch(() => null),
      ]);
    } catch (err) {
      backdropMountInFlight = false;
      throw err;
    }
    backdropMountInFlight = false;
    if (disposed) return;
    backdropMounted = true;
    hasBackdropTexture = backdropTexture !== null;

    const baseLayout = computePlatformMirrorLayout(false);

    // 1. skyLayer (Z=-20): panoramic Ash Valley & Black Tower engraving backdrop (overscan >= 1.08)
    // transparent: true keeps sky inside the single deterministic RENDER_ORDER sorted pass.
    const skyBaseHeight = 27.64;
    const skyBaseWidth = skyBaseHeight * BACKDROP_ASPECT;
    const skyGeometry = new THREE.PlaneGeometry(skyBaseWidth, skyBaseHeight);
    const skyMaterial = new THREE.MeshBasicMaterial({
      map: backdropTexture,
      color: hasBackdropTexture
        ? activeBackdropProfile.backdropTintHex
        : 0x26262c,
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const skyMesh = new THREE.Mesh(skyGeometry, skyMaterial);
    skyMesh.name = 'ashvalleyPanoramicBackdrop';
    skyMesh.position.set(activeBackdropProfile.backdropOffsetX, CAMERA_BASE_Y, 0);
    skyMesh.renderOrder = RENDER_ORDER.SKY;
    skyLayer.add(skyMesh);
    skyMeshRef = skyMesh;
    managedGeometries.add(skyGeometry);
    managedMaterials.add(skyMaterial);

    // 2. Single-pass 2-octave sine-free GLSL valley mist layers (MID_MIST Z=-12, NEAR_MIST Z=-3)
    const midMistGeo = new THREE.PlaneGeometry(1, 1);
    const midMistMat = createValleyMistMaterial({
      colorHex: activeAtmosphereProfile.midMistColorHex,
      opacity: activeAtmosphereProfile.midMistOpacity,
      scale: 3.4,
      bandBottom: 0.08,
      bandTop: 0.68,
    });
    const midMistMesh = new THREE.Mesh(midMistGeo, midMistMat);
    midMistMesh.name = 'midValleyMistLayer';
    midMistMesh.position.set(0, CAMERA_BASE_Y, DIORAMA_Z_MID_MIST - DIORAMA_Z_MID);
    midMistMesh.renderOrder = RENDER_ORDER.MID_MIST;
    midMistMesh.frustumCulled = false;
    midLayer.add(midMistMesh);
    midMistMeshRef = midMistMesh;
    midMistMatRef = midMistMat;
    managedGeometries.add(midMistGeo);
    managedMaterials.add(midMistMat);

    const nearMistGeo = new THREE.PlaneGeometry(1, 1);
    const nearMistMat = createValleyMistMaterial({
      colorHex: activeAtmosphereProfile.nearMistColorHex,
      opacity: activeAtmosphereProfile.nearMistOpacity,
      scale: 4.4,
      bandBottom: 0.02,
      bandTop: 0.42,
    });
    const nearMistMesh = new THREE.Mesh(nearMistGeo, nearMistMat);
    nearMistMesh.name = 'nearSilhouetteMistLayer';
    nearMistMesh.position.set(
      0,
      CAMERA_BASE_Y,
      DIORAMA_Z_NEAR_MIST - DIORAMA_Z_MID,
    );
    nearMistMesh.renderOrder = RENDER_ORDER.NEAR_MIST;
    nearMistMesh.frustumCulled = false;
    midLayer.add(nearMistMesh);
    nearMistMeshRef = nearMistMesh;
    nearMistMatRef = nearMistMat;
    managedGeometries.add(nearMistGeo);
    managedMaterials.add(nearMistMat);

    // 3. playLayer (Z=0): Heavy grounded cliff ledge (platform-000 + dual platform-rocks + soft skirt)
    // Subdivided vertical mesh allows upper gnarled branches (uv.y > 0.28) to sway gently
    // in the wind while keeping the standing rock ledge (uv.y <= 0.28) 100% LOCKED!
    const platformGroup = new THREE.Group();
    platformGroup.name = 'defaultCliffPlatformGroup';

    const platformSize = 10.0;
    const platformGeometry = new THREE.PlaneGeometry(platformSize, platformSize, 4, 16);
    const platformMaterial = new THREE.MeshBasicMaterial({
      map: platformTexture,
      transparent: true,
      alphaTest: 0.02,
      depthWrite: false,
    });
    platformMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uSwayTime = treeSwayUniforms.uSwayTime;
      shader.uniforms.uWindForce = treeSwayUniforms.uWindForce;
      shader.uniforms.uMirrorSign = treeSwayUniforms.uMirrorSign;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
uniform float uSwayTime;
uniform float uWindForce;
uniform float uMirrorSign;
varying vec2 vChPlatUv;`,
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vChPlatUv = uv;
float chSwayMask = smoothstep(0.28, 0.88, uv.y);
float chWave = sin(uSwayTime * 1.55 + position.y * 0.65) * 0.085 + sin(uSwayTime * 2.9) * 0.025;
transformed.x += (chWave + uWindForce * uMirrorSign * 0.05) * chSwayMask;`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
varying vec2 vChPlatUv;`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `float chPlatEdgeY = smoothstep(${PLATFORM_SEAM_FEATHER_CONFIG.platformBottomFadeStart.toFixed(2)}, ${PLATFORM_SEAM_FEATHER_CONFIG.platformBottomFadeEnd.toFixed(2)}, vChPlatUv.y);
float chPlatEdgeX = smoothstep(${PLATFORM_SEAM_FEATHER_CONFIG.platformLeftFadeStart.toFixed(2)}, ${PLATFORM_SEAM_FEATHER_CONFIG.platformLeftFadeEnd.toFixed(2)}, vChPlatUv.x);
gl_FragColor.a *= chPlatEdgeY * chPlatEdgeX;
#include <dithering_fragment>`,
      );
    };
    const platformMesh = new THREE.Mesh(platformGeometry, platformMaterial);
    platformMesh.name = 'defaultCliffPlatform';
    platformMesh.position.set(
      baseLayout.platformX,
      DEFAULT_PLATFORM_SURFACE_Y + 3.25,
      -0.04,
    );
    platformMesh.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS + 3;
    platformGroup.add(platformMesh);
    managedGeometries.add(platformGeometry);
    managedMaterials.add(platformMaterial);

    const rocksGeometry = new THREE.PlaneGeometry(10.4, 10.4);
    const rocksMaterial = new THREE.MeshBasicMaterial({
      map: platformRocksTexture,
      color: PLATFORM_SEAM_FEATHER_CONFIG.rocksTintHex,
      transparent: true,
      alphaTest: 0.02,
      depthWrite: false,
    });
    rocksMaterial.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
varying vec2 vChRockUv;`,
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vChRockUv = uv;`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
varying vec2 vChRockUv;`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `float chRockTop = 1.0 - smoothstep(${PLATFORM_SEAM_FEATHER_CONFIG.rocksTopFadeStart.toFixed(2)}, ${PLATFORM_SEAM_FEATHER_CONFIG.rocksTopFadeEnd.toFixed(2)}, vChRockUv.y);
float chRockBot = smoothstep(0.0, ${PLATFORM_SEAM_FEATHER_CONFIG.rocksBottomFadeEnd.toFixed(2)}, vChRockUv.y);
float chRockLeft = smoothstep(0.0, ${PLATFORM_SEAM_FEATHER_CONFIG.rocksSideFadeWidth.toFixed(2)}, vChRockUv.x);
float chRockRight = 1.0 - smoothstep(${(1 - PLATFORM_SEAM_FEATHER_CONFIG.rocksSideFadeWidth).toFixed(2)}, 1.0, vChRockUv.x);
gl_FragColor.a *= chRockTop * chRockBot * chRockLeft * chRockRight;
#include <dithering_fragment>`,
      );
    };
    const rocksPrimary = new THREE.Mesh(rocksGeometry, rocksMaterial);
    rocksPrimary.name = 'defaultCliffPlatformRocks';
    rocksPrimary.position.set(
      baseLayout.rocksPrimaryX,
      DEFAULT_PLATFORM_SURFACE_Y - 6.2,
      -0.05,
    );
    rocksPrimary.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS + 2;
    platformGroup.add(rocksPrimary);

    // Secondary overlapping rock buttress eliminates any floating overhang cut-off
    const rocksButtress = new THREE.Mesh(rocksGeometry, rocksMaterial);
    rocksButtress.name = 'defaultCliffPlatformButtress';
    rocksButtress.scale.set(0.92, 0.96, 1);
    rocksButtress.position.set(
      baseLayout.rocksButtressX,
      DEFAULT_PLATFORM_SURFACE_Y - 5.9,
      -0.06,
    );
    rocksButtress.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS + 1;
    platformGroup.add(rocksButtress);
    managedGeometries.add(rocksGeometry);
    managedMaterials.add(rocksMaterial);

    // Soft-feathered abyss cliff skirt anchoring the ledge seamlessly across both facings
    const abyssSkirtTexture = createAbyssCliffSkirtTexture();
    const abyssBaseGeo = new THREE.PlaneGeometry(
      baseLayout.abyssBaseWidth,
      baseLayout.abyssBaseHeight,
    );
    const abyssBaseMat = new THREE.MeshBasicMaterial({
      map: abyssSkirtTexture,
      transparent: true,
      depthWrite: false,
    });
    const abyssBaseMesh = new THREE.Mesh(abyssBaseGeo, abyssBaseMat);
    abyssBaseMesh.name = 'defaultCliffAbyssSkirt';
    abyssBaseMesh.position.set(
      baseLayout.abyssBaseX,
      baseLayout.abyssBaseY,
      -0.08,
    );
    abyssBaseMesh.renderOrder = RENDER_ORDER.PLATFORM_AND_PROPS;
    platformGroup.add(abyssBaseMesh);
    managedGeometries.add(abyssBaseGeo);
    managedMaterials.add(abyssBaseMat);

    playLayer.add(platformGroup);

    // 4. foreLayer (Z=+4): single-pass moonlight god rays (world Z=+2.2) & 1.25x branch frame
    const godRaysGeo = new THREE.PlaneGeometry(1, 1);
    const godRaysMat = createGodRaysMaterial({
      colorHex: activeAtmosphereProfile.godRayColorHex,
      intensity: activeAtmosphereProfile.godRayIntensity,
      spread: activeAtmosphereProfile.godRaySpread,
      lightOriginX: activeAtmosphereProfile.moonOriginX,
      lightOriginY: activeAtmosphereProfile.moonOriginY,
    });
    const godRaysMesh = new THREE.Mesh(godRaysGeo, godRaysMat);
    godRaysMesh.name = 'moonlightGodRaysLayer';
    godRaysMesh.position.set(
      0,
      CAMERA_BASE_Y,
      DIORAMA_Z_GOD_RAYS - DIORAMA_Z_FORE,
    );
    godRaysMesh.renderOrder = RENDER_ORDER.GOD_RAYS;
    godRaysMesh.frustumCulled = false;
    foreLayer.add(godRaysMesh);
    godRaysMeshRef = godRaysMesh;
    godRaysMatRef = godRaysMat;
    managedGeometries.add(godRaysGeo);
    managedMaterials.add(godRaysMat);

    const foreBaseHeight = 9.22;
    const foreBaseWidth = foreBaseHeight * BACKDROP_ASPECT;
    const foreGeometry = new THREE.PlaneGeometry(foreBaseWidth, foreBaseHeight);
    const foreMaterial = new THREE.MeshBasicMaterial({
      map: fgBranchesTexture,
      transparent: true,
      opacity: activeBackdropProfile.foregroundOpacity,
      alphaTest: fgBranchesTexture ? 0.02 : 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const foreMesh = new THREE.Mesh(foreGeometry, foreMaterial);
    foreMesh.name = 'foregroundBranchFrame';
    foreMesh.position.set(0, CAMERA_BASE_Y, 0);
    foreMesh.renderOrder = RENDER_ORDER.FOREGROUND_FRAME;
    foreMesh.visible = fgBranchesTexture !== null;
    foreLayer.add(foreMesh);
    foreMeshRef = foreMesh;
    managedGeometries.add(foreGeometry);
    managedMaterials.add(foreMaterial);

    updateCoverPlaneSizes();
    applyAtmosphereUniforms();

    // Pre-allocated foreground wind-borne ash particles (zero GC)
    const ashGeo = new THREE.PlaneGeometry(0.065, 0.028);
    managedGeometries.add(ashGeo);
    for (let i = 0; i < ASH_MOTE_COUNT; i++) {
      const ashMat = new THREE.MeshBasicMaterial({
        color: i % 3 === 0 ? 0xf2efe9 : 0xb4b0a8,
        transparent: true,
        opacity: 0.25 + (i % 4) * 0.11,
        depthWrite: false,
      });
      managedMaterials.add(ashMat);
      const mesh = new THREE.Mesh(ashGeo, ashMat);
      const startX = -10 + ((i * 3.7) % 20);
      const startY = -3.2 + ((i * 2.3) % 9.2);
      mesh.position.set(startX, startY, 0.1);
      mesh.renderOrder = RENDER_ORDER.FOREGROUND_FRAME + 1;
      foreLayer.add(mesh);
      ashMotes.push({
        mesh,
        baseSpeedX: -0.25 - (i % 5) * 0.12,
        fallSpeedY: 0.16 + (i % 4) * 0.08,
        swayPhase: i * 1.13,
        swayFreq: 1.4 + (i % 3) * 0.55,
        rotSpeed: (i % 2 === 0 ? 1 : -1) * (0.9 + (i % 4) * 0.35),
      });
    }
  };

  const setParallaxTarget = (normX: number, normY: number): void => {
    targetNormX = clampUnit(normX);
    targetNormY = clampUnit(normY);
  };

  const setAimLookAhead = (normX: number, normY: number): void => {
    lookAheadNormX = clampUnit(normX);
    lookAheadNormY = clampUnit(normY);
  };

  const setDrawCameraZoom = (
    drawRatio: number,
    isFocusActive: boolean,
    isPaused: boolean = false,
  ): void => {
    targetFocusAmount = !isPaused && isFocusActive ? 1 : 0;
    const safeDraw =
      !isPaused && Number.isFinite(drawRatio)
        ? Math.max(0, Math.min(1, drawRatio))
        : 0;
    targetDrawTension = isPaused
      ? 0
      : Math.max(safeDraw, isFocusActive ? 0.65 : 0);
    targetDrawZoom = computeDrawCameraZoomTarget(
      drawRatio,
      isFocusActive,
      isPaused,
    );
  };

  const setFocusZoom = (active: boolean, drawRatio: number = 0): void => {
    setDrawCameraZoom(drawRatio, active, false);
  };

  const resetCameraZoom = (): void => {
    targetDrawZoom = 1.0;
    currentDrawZoom = 1.0;
    targetDrawTension = 0;
    currentDrawTension = 0;
    targetFocusAmount = 0;
    currentFocusAmount = 0;
    if (camera.fov !== CAMERA_BASE_FOV || camera.zoom !== 1.0) {
      camera.fov = CAMERA_BASE_FOV;
      camera.zoom = 1.0;
      camera.updateProjectionMatrix();
    }
    postProcess.setUniforms({ uFocusAmount: 0, uDrawTension: 0 });
  };

  const ndcToWorld = (
    ndcX: number,
    ndcY: number,
    planeZ: number = 0,
    out: THREE.Vector3 = new THREE.Vector3(),
  ): THREE.Vector3 => {
    tmpRayOrigin.copy(camera.position);
    tmpRayPoint.set(ndcX, ndcY, 0.5).unproject(camera);
    tmpRayDir.subVectors(tmpRayPoint, tmpRayOrigin);
    if (Math.abs(tmpRayDir.z) < 1e-6) {
      return out.set(tmpRayOrigin.x, tmpRayOrigin.y, planeZ);
    }
    const t = (planeZ - tmpRayOrigin.z) / tmpRayDir.z;
    return out.copy(tmpRayOrigin).addScaledVector(tmpRayDir, t);
  };

  const addCameraRecoil = (kickX: number, kickY: number): void => {
    if (!Number.isFinite(kickX) || !Number.isFinite(kickY)) return;
    recoilOffsetX = Math.max(-0.5, Math.min(0.5, recoilOffsetX + kickX));
    recoilOffsetY = Math.max(-0.35, Math.min(0.35, recoilOffsetY + kickY));
  };

  const setWindForce = (windForce: number): void => {
    currentWindForce = Number.isFinite(windForce) ? windForce : 0;
  };

  const setMirrorHorizontal = (mirror: boolean): void => {
    treeSwayUniforms.uMirrorSign.value = mirror ? -1 : 1;
  };

  const setNodeBackdropProfile = (
    nodeId: number,
    mirrorHorizontal: boolean,
  ): void => {
    activeBackdropProfile = computeNodeBackdropProfile(nodeId, mirrorHorizontal);
    activeAtmosphereProfile = computeAtmosphereProfile(nodeId, mirrorHorizontal);
    setMirrorHorizontal(mirrorHorizontal);
    updateCoverPlaneSizes();
    applyAtmosphereUniforms();
  };

  const update = (dt: number): void => {
    if (disposed || !Number.isFinite(dt) || dt <= 0) return;
    const safeDt = Math.min(dt, 0.1);
    swayElapsedSec += safeDt;
    treeSwayUniforms.uSwayTime.value = swayElapsedSec;
    treeSwayUniforms.uWindForce.value = currentWindForce;

    atmosphereTime = wrapAtmosphereScalar(atmosphereTime + safeDt);
    midMistDriftX = wrapAtmosphereScalar(
      midMistDriftX + safeDt * (0.045 + currentWindForce * 0.018),
    );
    nearMistDriftX = wrapAtmosphereScalar(
      nearMistDriftX + safeDt * (0.08 + currentWindForce * 0.065),
    );
    if (midMistMatRef) {
      midMistMatRef.uniforms['uTime']!.value = atmosphereTime;
      midMistMatRef.uniforms['uDriftX']!.value = midMistDriftX;
    }
    if (nearMistMatRef) {
      nearMistMatRef.uniforms['uTime']!.value = atmosphereTime;
      nearMistMatRef.uniforms['uDriftX']!.value = nearMistDriftX;
    }
    if (godRaysMatRef) {
      godRaysMatRef.uniforms['uTime']!.value = atmosphereTime;
    }

    const factor = 1 - Math.exp(-PARALLAX_DAMPING * safeDt);
    const desiredX =
      targetNormX * PARALLAX_MAX_OFFSET_X + lookAheadNormX * LOOK_AHEAD_MAX_X;
    const desiredY =
      targetNormY * PARALLAX_MAX_OFFSET_Y + lookAheadNormY * LOOK_AHEAD_MAX_Y;

    currentOffsetX += (desiredX - currentOffsetX) * factor;
    currentOffsetY += (desiredY - currentOffsetY) * factor;

    // Spring-decay camera recoil kick cleanly back to zero
    const recoilDecay = Math.exp(-12.0 * safeDt);
    recoilOffsetX *= recoilDecay;
    recoilOffsetY *= recoilDecay;

    // Smooth Focus Lock breath vignette + draw-tension + aim-drift-free camera.zoom
    const focusLerp = 1 - Math.exp(-8.5 * safeDt);
    currentFocusAmount += (targetFocusAmount - currentFocusAmount) * focusLerp;
    if (Math.abs(currentFocusAmount - postProcess.getUniformValue('uFocusAmount')) > 0.002) {
      postProcess.setUniforms({ uFocusAmount: currentFocusAmount });
    }
    currentDrawTension += (targetDrawTension - currentDrawTension) * focusLerp;
    if (Math.abs(currentDrawTension - postProcess.getUniformValue('uDrawTension')) > 0.002) {
      postProcess.setUniforms({ uDrawTension: currentDrawTension });
    }

    currentDrawZoom = stepCameraZoom(currentDrawZoom, targetDrawZoom, safeDt);
    if (Math.abs(camera.zoom - currentDrawZoom) > 1e-5) {
      camera.zoom = currentDrawZoom;
      camera.updateProjectionMatrix();
    }

    camera.position.set(
      CAMERA_BASE_X + currentOffsetX + recoilOffsetX,
      CAMERA_BASE_Y + currentOffsetY + recoilOffsetY,
      CAMERA_BASE_Z,
    );
    camera.lookAt(
      CAMERA_BASE_X + lookAheadNormX * LOOK_AHEAD_MAX_X * 0.5,
      CAMERA_BASE_Y + lookAheadNormY * LOOK_AHEAD_MAX_Y * 0.5,
      0,
    );
    camera.updateMatrixWorld();

    if (skyMeshRef) {
      // Distant Ash Valley moves gently (~0.18x relative parallax), locked inside overscan
      skyMeshRef.position.x =
        activeBackdropProfile.backdropOffsetX + currentOffsetX * 0.18;
      skyMeshRef.position.y = CAMERA_BASE_Y + currentOffsetY * 0.12;
    }
    if (foreMeshRef) {
      const foreBoost = Math.max(
        0,
        activeBackdropProfile.foregroundParallaxFactor - 1.0,
      );
      foreMeshRef.position.x = -currentOffsetX * foreBoost;
      foreMeshRef.position.y = CAMERA_BASE_Y - currentOffsetY * foreBoost * 0.6;
    }

    for (let i = 0; i < ashMotes.length; i++) {
      const mote = ashMotes[i]!;
      mote.swayPhase += safeDt * mote.swayFreq;
      const vx = mote.baseSpeedX + currentWindForce * 0.42;
      const vy = -mote.fallSpeedY + Math.sin(mote.swayPhase) * 0.14;
      mote.mesh.position.x += vx * safeDt;
      mote.mesh.position.y += vy * safeDt;
      mote.mesh.rotation.z += mote.rotSpeed * safeDt;

      if (mote.mesh.position.x < -10.5) mote.mesh.position.x = 10.5;
      else if (mote.mesh.position.x > 10.5) mote.mesh.position.x = -10.5;

      if (mote.mesh.position.y < -3.8) mote.mesh.position.y = 6.2;
      else if (mote.mesh.position.y > 6.4) mote.mesh.position.y = -3.4;
    }
  };

  const renderFrame = (elapsedSec: number): void => {
    if (disposed || contextLost) return;
    postProcess.render(scene, camera, elapsedSec);
  };

  const resize = (width: number, height: number): void => {
    if (disposed) return;
    const safeWidth = Math.max(1, Math.floor(width));
    const safeHeight = Math.max(1, Math.floor(height));
    lastViewportAspect = safeWidth / safeHeight;
    camera.aspect = lastViewportAspect;
    camera.updateProjectionMatrix();
    updateCoverPlaneSizes();
    renderer.setPixelRatio(clampDevicePixelRatio(window.devicePixelRatio || 1));
    renderer.setSize(safeWidth, safeHeight);
    postProcess.resize(safeWidth, safeHeight);
  };

  const getMetrics = (): DioramaMetrics => ({
    drawCalls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    textures: renderer.info.memory.textures,
    pixelRatio: renderer.getPixelRatio(),
  });

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    for (const geometry of managedGeometries) {
      geometry.dispose();
    }
    managedGeometries.clear();

    for (const material of managedMaterials) {
      material.dispose();
    }
    managedMaterials.clear();

    for (const texture of managedTextures) {
      texture.dispose();
    }
    managedTextures.clear();

    ashMotes.length = 0;
    skyMeshRef = null;
    foreMeshRef = null;
    midMistMeshRef = null;
    nearMistMeshRef = null;
    godRaysMeshRef = null;
    midMistMatRef = null;
    nearMistMatRef = null;
    godRaysMatRef = null;
    renderer.domElement.removeEventListener(
      'webglcontextlost',
      onContextLost,
      false,
    );
    renderer.domElement.removeEventListener(
      'webglcontextrestored',
      onContextRestored,
      false,
    );
    scene.clear();
    postProcess.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  };

  return {
    renderer,
    scene,
    camera,
    skyLayer,
    midLayer,
    playLayer,
    foreLayer,
    postProcess,
    loadTexture4K,
    mountDefaultArenaBackdrop,
    setParallaxTarget,
    setAimLookAhead,
    setFocusZoom,
    setDrawCameraZoom,
    resetCameraZoom,
    ndcToWorld,
    addCameraRecoil,
    setWindForce,
    setMirrorHorizontal,
    setNodeBackdropProfile,
    update,
    renderFrame,
    resize,
    getMetrics,
    dispose,
  };
}
