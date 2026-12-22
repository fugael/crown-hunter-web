import * as THREE from 'three';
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
export const DIORAMA_Z_MID = -10;
export const DIORAMA_Z_PLAY = 0;
export const DIORAMA_Z_FORE = 4;

export const MAX_RENDER_PIXEL_RATIO = MAX_DEVICE_PIXEL_RATIO;
export const PARALLAX_MAX_OFFSET_X = 0.65;
export const PARALLAX_MAX_OFFSET_Y = 0.35;
export const DEFAULT_PLATFORM_SURFACE_Y = -2.2;
export const DEFAULT_HUNTER_GROUND_X = -7.0;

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
const CAMERA_FOCUS_FOV = 39.2;
const PARALLAX_DAMPING = 6.0;
const LOOK_AHEAD_MAX_X = 0.22;
const LOOK_AHEAD_MAX_Y = 0.12;
const INK_BLACK_HEX = 0x0e0e10;
const ASH_MOTE_COUNT = 36;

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
  addCameraRecoil(kickX: number, kickY: number): void;
  setWindForce(windForce: number): void;
  setMirrorHorizontal(mirror: boolean): void;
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
  const driftingLayers: { mesh: THREE.Mesh; speedX: number; wrapX: number }[] = [];
  const ashMotes: AshMote[] = [];

  let backdropMounted = false;
  let backdropMountInFlight = false;
  let contextLost = false;
  let targetNormX = 0;
  let targetNormY = 0;
  let lookAheadNormX = 0;
  let lookAheadNormY = 0;
  let currentOffsetX = 0;
  let currentOffsetY = 0;
  let recoilOffsetX = 0;
  let recoilOffsetY = 0;
  let targetFov = CAMERA_BASE_FOV;
  let currentFov = CAMERA_BASE_FOV;
  let targetFocusAmount = 0;
  let currentFocusAmount = 0;
  let currentWindForce = 0;
  let swayElapsedSec = 0;
  let disposed = false;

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
          texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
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

  const createGothicSkyTexture = (): THREE.CanvasTexture => {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 576;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      // Deep engraving ash-night sky: darker slate zenith -> soft luminous parchment-ash horizon
      const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
      grad.addColorStop(0.0, '#101217');
      grad.addColorStop(0.28, '#1F222A');
      grad.addColorStop(0.62, '#3D3E3D');
      grad.addColorStop(0.84, '#54524C');
      grad.addColorStop(1.0, '#222226');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Soft veiled moonlight bleeding through fog (no hard flat white circle!)
      const glowX = canvas.width * 0.67;
      const glowY = canvas.height * 0.34;
      const moonHaze = ctx.createRadialGradient(
        glowX,
        glowY,
        10,
        glowX,
        glowY,
        360,
      );
      moonHaze.addColorStop(0.0, 'rgba(242, 239, 233, 0.36)');
      moonHaze.addColorStop(0.14, 'rgba(225, 220, 212, 0.24)');
      moonHaze.addColorStop(0.38, 'rgba(155, 152, 146, 0.14)');
      moonHaze.addColorStop(0.7, 'rgba(72, 71, 68, 0.06)');
      moonHaze.addColorStop(1.0, 'rgba(16, 18, 23, 0.0)');
      ctx.fillStyle = moonHaze;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Subtle misty cloud veil cutting across the moonlit haze
      const cloudVeil = ctx.createLinearGradient(0, glowY - 40, 0, glowY + 90);
      cloudVeil.addColorStop(0.0, 'rgba(24, 26, 32, 0.0)');
      cloudVeil.addColorStop(0.45, 'rgba(26, 28, 34, 0.34)');
      cloudVeil.addColorStop(1.0, 'rgba(24, 26, 32, 0.0)');
      ctx.fillStyle = cloudVeil;
      ctx.fillRect(0, glowY - 40, canvas.width, 130);

      // Fine engraving sky crosshatch texture lines
      ctx.strokeStyle = 'rgba(14, 14, 16, 0.07)';
      ctx.lineWidth = 1;
      for (let y = 8; y < canvas.height; y += 6) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y + ((y % 18) - 9) * 0.15);
        ctx.stroke();
      }
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    managedTextures.add(texture);
    return texture;
  };

  const createValleyBlackTowerTexture = (): THREE.CanvasTexture => {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Far-distance Ashvalley misty ridge (soft atmospheric perspective)
      ctx.beginPath();
      ctx.moveTo(0, canvas.height);
      ctx.lineTo(0, 342);
      ctx.bezierCurveTo(110, 316, 190, 336, 310, 304);
      ctx.bezierCurveTo(420, 276, 515, 328, 635, 290);
      ctx.bezierCurveTo(735, 258, 845, 268, 945, 294);
      ctx.lineTo(canvas.width, 310);
      ctx.lineTo(canvas.width, canvas.height);
      ctx.closePath();

      const farGrad = ctx.createLinearGradient(0, 240, 0, canvas.height);
      farGrad.addColorStop(0.0, 'rgba(42, 43, 47, 0.72)');
      farGrad.addColorStop(0.55, 'rgba(28, 29, 33, 0.84)');
      farGrad.addColorStop(1.0, 'rgba(18, 18, 21, 0.92)');
      ctx.fillStyle = farGrad;
      ctx.fill();

      // Iconic Black Tower (Siyah Kule) rising from the distant eastern crag
      const towerX = 742;
      const towerBaseY = 278;
      const towerTopY = 112;

      ctx.save();
      const towerGrad = ctx.createLinearGradient(0, towerTopY, 0, towerBaseY + 40);
      towerGrad.addColorStop(0.0, 'rgba(22, 22, 26, 0.88)');
      towerGrad.addColorStop(0.65, 'rgba(26, 26, 30, 0.78)');
      towerGrad.addColorStop(1.0, 'rgba(34, 34, 38, 0.55)');
      ctx.fillStyle = towerGrad;

      // Craggy rocky spire foundation
      ctx.beginPath();
      ctx.moveTo(towerX - 52, towerBaseY + 28);
      ctx.lineTo(towerX - 28, towerBaseY - 12);
      ctx.lineTo(towerX - 18, towerTopY + 34);
      // Fractured gothic crown battlements
      ctx.lineTo(towerX - 24, towerTopY + 26);
      ctx.lineTo(towerX - 21, towerTopY + 6);
      ctx.lineTo(towerX - 13, towerTopY + 14);
      ctx.lineTo(towerX - 7, towerTopY - 8);
      ctx.lineTo(towerX - 1, towerTopY + 12);
      ctx.lineTo(towerX + 8, towerTopY - 4);
      ctx.lineTo(towerX + 16, towerTopY + 16);
      ctx.lineTo(towerX + 23, towerTopY + 8);
      ctx.lineTo(towerX + 21, towerTopY + 32);
      ctx.lineTo(towerX + 19, towerBaseY - 10);
      ctx.lineTo(towerX + 46, towerBaseY + 28);
      ctx.closePath();
      ctx.fill();

      // Narrow glowing lancet slit catching faint mist light
      ctx.fillStyle = 'rgba(201, 164, 92, 0.32)';
      ctx.fillRect(towerX - 2, towerTopY + 42, 4, 18);
      ctx.fillRect(towerX - 1.5, towerTopY + 76, 3, 12);

      // Tiny distant crows circling the Black Tower spire
      ctx.strokeStyle = 'rgba(20, 20, 24, 0.65)';
      ctx.lineWidth = 1.6;
      const specks = [
        [towerX - 46, towerTopY + 18, 6],
        [towerX - 30, towerTopY - 6, 5],
        [towerX + 36, towerTopY + 10, 6],
        [towerX + 54, towerTopY + 28, 5],
        [towerX + 12, towerTopY - 22, 4],
      ] as const;
      for (const [sx, sy, sz] of specks) {
        ctx.beginPath();
        ctx.moveTo(sx - sz, sy + 2);
        ctx.quadraticCurveTo(sx - sz * 0.4, sy - 3, sx, sy);
        ctx.quadraticCurveTo(sx + sz * 0.4, sy - 3, sx + sz, sy + 2);
        ctx.stroke();
      }
      ctx.restore();

      // Closer silhouetted valley crags with gnarled dead pines
      ctx.beginPath();
      ctx.moveTo(0, canvas.height);
      ctx.lineTo(0, 386);
      ctx.bezierCurveTo(170, 362, 290, 405, 455, 376);
      ctx.bezierCurveTo(610, 350, 770, 388, 910, 352);
      ctx.lineTo(canvas.width, 368);
      ctx.lineTo(canvas.width, canvas.height);
      ctx.closePath();
      ctx.fillStyle = 'rgba(18, 18, 22, 0.86)';
      ctx.fill();

      // Low valley mist dissolving the base organically
      const baseMist = ctx.createLinearGradient(0, 330, 0, canvas.height);
      baseMist.addColorStop(0.0, 'rgba(180, 176, 168, 0.0)');
      baseMist.addColorStop(0.42, 'rgba(145, 142, 136, 0.16)');
      baseMist.addColorStop(1.0, 'rgba(14, 14, 16, 0.55)');
      ctx.fillStyle = baseMist;
      ctx.fillRect(0, 330, canvas.width, canvas.height - 330);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    managedTextures.add(texture);
    return texture;
  };

  const createSoftEdgeMaskTexture = (): THREE.CanvasTexture => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, 256, 256);

      // Smooth elliptical alpha mask that fades cloud/fog quad borders seamlessly to zero
      const grad = ctx.createRadialGradient(128, 128, 34, 128, 128, 124);
      grad.addColorStop(0.0, '#ffffff');
      grad.addColorStop(0.58, '#dcdcdc');
      grad.addColorStop(0.84, '#444444');
      grad.addColorStop(1.0, '#000000');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 256, 256);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    managedTextures.add(texture);
    return texture;
  };

  const createForegroundFrameTexture = (): THREE.CanvasTexture => {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 576;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(12, 12, 14, 0.92)';
      ctx.strokeStyle = 'rgba(12, 12, 14, 0.92)';
      ctx.lineCap = 'round';

      // Top-right overhanging gnarled dead branch framing the upper edge
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(canvas.width + 10, 22);
      ctx.quadraticCurveTo(canvas.width - 130, 36, canvas.width - 235, 78);
      ctx.stroke();

      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(canvas.width - 110, 34);
      ctx.quadraticCurveTo(canvas.width - 155, 75, canvas.width - 185, 118);
      ctx.stroke();

      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(canvas.width - 185, 58);
      ctx.quadraticCurveTo(canvas.width - 245, 52, canvas.width - 295, 72);
      ctx.stroke();

      // Top-left subtle overhanging twig
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(-10, 14);
      ctx.quadraticCurveTo(85, 28, 165, 62);
      ctx.stroke();

      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(78, 30);
      ctx.quadraticCurveTo(112, 62, 134, 96);
      ctx.stroke();

      // Bottom-right dark foreground rock shoulder (extreme corner only)
      ctx.beginPath();
      ctx.moveTo(canvas.width, canvas.height);
      ctx.lineTo(canvas.width - 190, canvas.height);
      ctx.quadraticCurveTo(
        canvas.width - 140,
        canvas.height - 52,
        canvas.width - 68,
        canvas.height - 88,
      );
      ctx.lineTo(canvas.width, canvas.height - 120);
      ctx.closePath();
      ctx.fill();
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    managedTextures.add(texture);
    return texture;
  };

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
      ctx.lineTo(0, 48);
      ctx.quadraticCurveTo(54, 44, 96, 68);
      ctx.quadraticCurveTo(138, 96, 166, 152);
      ctx.quadraticCurveTo(192, 206, 232, 256);
      ctx.closePath();
      ctx.fill();

      // Feather top edge so the skirt merges seamlessly behind platform rocks
      ctx.globalCompositeOperation = 'destination-in';
      const topFade = ctx.createLinearGradient(0, 0, 0, 128);
      topFade.addColorStop(0, 'rgba(255, 255, 255, 0)');
      topFade.addColorStop(0.55, 'rgba(255, 255, 255, 0.72)');
      topFade.addColorStop(1, 'rgba(255, 255, 255, 1)');
      ctx.fillStyle = topFade;
      ctx.fillRect(0, 0, canvas.width, 128);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 128, canvas.width, canvas.height - 128);

      // Feather inner chasm edge so no sharp rectangular seam appears when mirrored
      const sideFade = ctx.createLinearGradient(112, 0, 244, 0);
      sideFade.addColorStop(0, 'rgba(255, 255, 255, 1)');
      sideFade.addColorStop(0.58, 'rgba(255, 255, 255, 0.55)');
      sideFade.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, 112, canvas.height);
      ctx.fillStyle = sideFade;
      ctx.fillRect(112, 0, canvas.width - 112, canvas.height);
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
    let cloudTexture: THREE.Texture;
    let fogTexture: THREE.Texture;
    try {
      [platformTexture, platformRocksTexture, cloudTexture, fogTexture] =
        await Promise.all([
          loadTexture4K('/assets/sprites/platform-000.png'),
          loadTexture4K('/assets/sprites/platform-rocks.png'),
          loadTexture4K('/assets/sprites/cloud.png'),
          loadTexture4K('/assets/sprites/fog-1.png'),
        ]);
    } catch (err) {
      backdropMountInFlight = false;
      throw err;
    }
    backdropMountInFlight = false;
    if (disposed) return;
    backdropMounted = true;

    const baseLayout = computePlatformMirrorLayout(false);

    // 1. skyLayer (Z=-20): deep engraving night sky + soft moonlit mist haze
    // transparent: true keeps sky inside the single deterministic RENDER_ORDER sorted pass.
    const skyTexture = createGothicSkyTexture();
    const skyHeight = 31;
    const skyWidth = skyHeight * (16 / 9);
    const skyGeometry = new THREE.PlaneGeometry(skyWidth, skyHeight);
    const skyMaterial = new THREE.MeshBasicMaterial({
      map: skyTexture,
      transparent: true,
      depthWrite: false,
    });
    const skyMesh = new THREE.Mesh(skyGeometry, skyMaterial);
    skyMesh.name = 'defaultGothicSkyBackdrop';
    skyMesh.position.set(0, CAMERA_BASE_Y, 0);
    skyMesh.renderOrder = RENDER_ORDER.SKY;
    skyLayer.add(skyMesh);
    managedGeometries.add(skyGeometry);
    managedMaterials.add(skyMaterial);

    // 2. midLayer (Z=-10): Ashvalley cliffs + Black Tower silhouette + hand-drawn clouds & fog
    const valleyTexture = createValleyBlackTowerTexture();
    const valleyGeometry = new THREE.PlaneGeometry(42, 21);
    const valleyMaterial = new THREE.MeshBasicMaterial({
      map: valleyTexture,
      transparent: true,
      depthWrite: false,
    });
    const valleyMesh = new THREE.Mesh(valleyGeometry, valleyMaterial);
    valleyMesh.name = 'ashvalleyBlackTowerSilhouette';
    valleyMesh.position.set(0, -0.35, -0.4);
    valleyMesh.renderOrder = RENDER_ORDER.TOWER_AND_LANDMARKS;
    midLayer.add(valleyMesh);
    managedGeometries.add(valleyGeometry);
    managedMaterials.add(valleyMaterial);

    const softEdgeAlphaMap = createSoftEdgeMaskTexture();

    const cloudConfigs = [
      { x: -13, y: 6.6, w: 15.5, h: 7.8, opacity: 0.34, speedX: 0.2 },
      { x: 2.0, y: 7.5, w: 17.0, h: 8.4, opacity: 0.28, speedX: 0.14 },
      { x: 15.5, y: 6.0, w: 14.5, h: 7.2, opacity: 0.3, speedX: 0.25 },
    ];
    for (const cfg of cloudConfigs) {
      const geo = new THREE.PlaneGeometry(cfg.w, cfg.h);
      const mat = new THREE.MeshBasicMaterial({
        map: cloudTexture,
        alphaMap: softEdgeAlphaMap,
        transparent: true,
        opacity: cfg.opacity,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(cfg.x, cfg.y, -0.6);
      mesh.renderOrder = RENDER_ORDER.MID_MIST;
      midLayer.add(mesh);
      managedGeometries.add(geo);
      managedMaterials.add(mat);
      driftingLayers.push({ mesh, speedX: cfg.speedX, wrapX: 29 });
    }

    const fogConfigs = [
      { x: -15, y: -3.2, w: 21, h: 10.2, opacity: 0.34, speedX: -0.32 },
      { x: -1, y: -2.5, w: 23, h: 11.0, opacity: 0.3, speedX: -0.22 },
      { x: 12, y: -3.4, w: 22, h: 10.4, opacity: 0.32, speedX: -0.38 },
      { x: 22, y: -2.9, w: 20, h: 9.6, opacity: 0.28, speedX: -0.28 },
    ];
    for (const cfg of fogConfigs) {
      const geo = new THREE.PlaneGeometry(cfg.w, cfg.h);
      const mat = new THREE.MeshBasicMaterial({
        map: fogTexture,
        alphaMap: softEdgeAlphaMap,
        transparent: true,
        opacity: cfg.opacity,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(cfg.x, cfg.y, 0.5);
      mesh.renderOrder = RENDER_ORDER.NEAR_MIST;
      midLayer.add(mesh);
      managedGeometries.add(geo);
      managedMaterials.add(mat);
      driftingLayers.push({ mesh, speedX: cfg.speedX, wrapX: 33 });
    }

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
uniform float uMirrorSign;`,
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float chSwayMask = smoothstep(0.28, 0.88, uv.y);
float chWave = sin(uSwayTime * 1.55 + position.y * 0.65) * 0.085 + sin(uSwayTime * 2.9) * 0.025;
transformed.x += (chWave + uWindForce * uMirrorSign * 0.05) * chSwayMask;`,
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
      transparent: true,
      alphaTest: 0.02,
      depthWrite: false,
    });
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

    // 4. foreLayer (Z=+4): 1.33x parallax foreground branches/crag framing + drifting ash motes
    const foreTexture = createForegroundFrameTexture();
    const foreHeight = 10.6;
    const foreWidth = foreHeight * (16 / 9);
    const foreGeometry = new THREE.PlaneGeometry(foreWidth, foreHeight);
    const foreMaterial = new THREE.MeshBasicMaterial({
      map: foreTexture,
      transparent: true,
      depthWrite: false,
    });
    const foreMesh = new THREE.Mesh(foreGeometry, foreMaterial);
    foreMesh.name = 'foregroundBranchFrame';
    foreMesh.position.set(0, CAMERA_BASE_Y, 0);
    foreMesh.renderOrder = RENDER_ORDER.FOREGROUND_FRAME;
    foreLayer.add(foreMesh);
    managedGeometries.add(foreGeometry);
    managedMaterials.add(foreMaterial);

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

  const setFocusZoom = (active: boolean, drawRatio: number = 0): void => {
    const safeDraw = Math.max(0, Math.min(1, Number.isFinite(drawRatio) ? drawRatio : 0));
    targetFocusAmount = active ? 1 : 0;
    // Focus Lock zooms 42 -> 39.2; subtle draw tension zooms up to 0.7 deg
    targetFov = active ? CAMERA_FOCUS_FOV : CAMERA_BASE_FOV - safeDraw * 0.7;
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

  const update = (dt: number): void => {
    if (disposed || !Number.isFinite(dt) || dt <= 0) return;
    const safeDt = Math.min(dt, 0.1);
    swayElapsedSec += safeDt;
    treeSwayUniforms.uSwayTime.value = swayElapsedSec;
    treeSwayUniforms.uWindForce.value = currentWindForce;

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

    // Smooth Focus Lock breath vignette + subtle FOV zoom
    const focusLerp = 1 - Math.exp(-8.5 * safeDt);
    currentFocusAmount += (targetFocusAmount - currentFocusAmount) * focusLerp;
    if (Math.abs(currentFocusAmount - postProcess.getUniformValue('uFocusAmount')) > 0.002) {
      postProcess.setUniforms({ uFocusAmount: currentFocusAmount });
    }

    currentFov += (targetFov - currentFov) * focusLerp;
    if (Math.abs(camera.fov - currentFov) > 0.01) {
      camera.fov = currentFov;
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

    for (let i = 0; i < driftingLayers.length; i++) {
      const layer = driftingLayers[i]!;
      const effectiveSpeed = layer.speedX + currentWindForce * 0.08;
      layer.mesh.position.x += effectiveSpeed * safeDt;
      if (effectiveSpeed > 0 && layer.mesh.position.x > layer.wrapX) {
        layer.mesh.position.x = -layer.wrapX;
      } else if (effectiveSpeed < 0 && layer.mesh.position.x < -layer.wrapX) {
        layer.mesh.position.x = layer.wrapX;
      }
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
    camera.aspect = safeWidth / safeHeight;
    camera.updateProjectionMatrix();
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

    driftingLayers.length = 0;
    ashMotes.length = 0;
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
    addCameraRecoil,
    setWindForce,
    setMirrorHorizontal,
    update,
    renderFrame,
    resize,
    getMetrics,
    dispose,
  };
}
