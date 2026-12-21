import * as THREE from 'three';
import {
  type PostProcessPipeline,
  createPostProcessPipeline,
} from './PostProcessPipeline';

export const DIORAMA_Z_SKY = -20;
export const DIORAMA_Z_MID = -10;
export const DIORAMA_Z_PLAY = 0;
export const DIORAMA_Z_FORE = 4;

export const MAX_RENDER_PIXEL_RATIO = 2;
export const PARALLAX_MAX_OFFSET_X = 0.65;
export const PARALLAX_MAX_OFFSET_Y = 0.35;

const CAMERA_BASE_X = 0;
const CAMERA_BASE_Y = 1.5;
const CAMERA_BASE_Z = 16;
const PARALLAX_DAMPING = 6.0;
const INK_BLACK_HEX = 0x0e0e10;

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
  update(dt: number): void;
  renderFrame(elapsedSec: number): void;
  resize(width: number, height: number): void;
  getMetrics(): DioramaMetrics;
  dispose(): void;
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
  renderer.setPixelRatio(
    Math.min(window.devicePixelRatio || 1, MAX_RENDER_PIXEL_RATIO),
  );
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

  let targetNormX = 0;
  let targetNormY = 0;
  let currentOffsetX = 0;
  let currentOffsetY = 0;
  let disposed = false;

  const loadTexture4K = (path: string): Promise<THREE.Texture> =>
    new Promise((resolve, reject) => {
      textureLoader.load(
        path,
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
      // Base night-charcoal vertical gradient (#0E0E10 -> #1B1C22 -> #0E0E10)
      const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
      grad.addColorStop(0.0, '#0E0E10');
      grad.addColorStop(0.42, '#1B1C22');
      grad.addColorStop(0.76, '#232328');
      grad.addColorStop(1.0, '#0E0E10');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Pale moon / mist halo (#2E2D2B)
      const moonX = canvas.width * 0.68;
      const moonY = canvas.height * 0.30;
      const halo = ctx.createRadialGradient(moonX, moonY, 18, moonX, moonY, 260);
      halo.addColorStop(0.0, 'rgba(242, 239, 233, 0.24)');
      halo.addColorStop(0.18, 'rgba(180, 176, 168, 0.14)');
      halo.addColorStop(0.45, 'rgba(46, 45, 43, 0.42)');
      halo.addColorStop(1.0, 'rgba(14, 14, 16, 0.0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Crisp pale moon disc
      ctx.beginPath();
      ctx.arc(moonX, moonY, 34, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(242, 239, 233, 0.26)';
      ctx.fill();

      // Subtle low horizon mist band
      const mist = ctx.createLinearGradient(0, canvas.height * 0.62, 0, canvas.height);
      mist.addColorStop(0.0, 'rgba(46, 45, 43, 0.0)');
      mist.addColorStop(0.55, 'rgba(107, 107, 112, 0.14)');
      mist.addColorStop(1.0, 'rgba(14, 14, 16, 0.65)');
      ctx.fillStyle = mist;
      ctx.fillRect(0, canvas.height * 0.62, canvas.width, canvas.height * 0.38);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    managedTextures.add(texture);
    return texture;
  };

  const createMidSilhouetteTexture = (): THREE.CanvasTexture => {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Distant jagged gothic cliff/ridge silhouette
      ctx.beginPath();
      ctx.moveTo(0, canvas.height);
      ctx.lineTo(0, 320);
      ctx.lineTo(140, 290);
      ctx.lineTo(250, 335);
      ctx.lineTo(410, 255);
      ctx.lineTo(540, 310);
      ctx.lineTo(680, 240);
      ctx.lineTo(810, 295);
      ctx.lineTo(930, 260);
      ctx.lineTo(canvas.width, 305);
      ctx.lineTo(canvas.width, canvas.height);
      ctx.closePath();

      const ridgeGrad = ctx.createLinearGradient(0, 220, 0, canvas.height);
      ridgeGrad.addColorStop(0.0, 'rgba(20, 20, 24, 0.88)');
      ridgeGrad.addColorStop(1.0, 'rgba(14, 14, 16, 0.96)');
      ctx.fillStyle = ridgeGrad;
      ctx.fill();

      // Soft fog veil drifting along the lower ridge
      const fog = ctx.createLinearGradient(0, 250, 0, 470);
      fog.addColorStop(0.0, 'rgba(180, 176, 168, 0.0)');
      fog.addColorStop(0.5, 'rgba(107, 107, 112, 0.12)');
      fog.addColorStop(1.0, 'rgba(14, 14, 16, 0.0)');
      ctx.fillStyle = fog;
      ctx.fillRect(0, 250, canvas.width, 220);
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
    const platformTexture = await loadTexture4K('/assets/sprites/platform-000.png');
    if (disposed) return;

    // skyLayer (Z=-20): clean procedural gothic night/paper gradient with moon halo
    const skyTexture = createGothicSkyTexture();
    const skyHeight = 31;
    const skyWidth = skyHeight * (16 / 9);
    const skyGeometry = new THREE.PlaneGeometry(skyWidth, skyHeight);
    const skyMaterial = new THREE.MeshBasicMaterial({
      map: skyTexture,
      depthWrite: false,
    });
    const skyMesh = new THREE.Mesh(skyGeometry, skyMaterial);
    skyMesh.name = 'defaultGothicSkyBackdrop';
    skyMesh.position.set(0, CAMERA_BASE_Y, 0);
    skyLayer.add(skyMesh);
    managedGeometries.add(skyGeometry);
    managedMaterials.add(skyMaterial);

    // midLayer (Z=-10): dark cliff silhouette and mist veil
    const midTexture = createMidSilhouetteTexture();
    const midGeometry = new THREE.PlaneGeometry(38, 19);
    const midMaterial = new THREE.MeshBasicMaterial({
      map: midTexture,
      transparent: true,
      depthWrite: false,
    });
    const midMesh = new THREE.Mesh(midGeometry, midMaterial);
    midMesh.name = 'defaultMidRidgeSilhouette';
    midMesh.position.set(0, -1.6, 0);
    midLayer.add(midMesh);
    managedGeometries.add(midGeometry);
    managedMaterials.add(midMaterial);

    // playLayer (Z=0): left cliff platform from Unity's Platform000.png
    const platformGeometry = new THREE.PlaneGeometry(8.2, 8.2);
    const platformMaterial = new THREE.MeshBasicMaterial({
      map: platformTexture,
      transparent: true,
      alphaTest: 0.02,
      depthWrite: true,
    });
    const platformMesh = new THREE.Mesh(platformGeometry, platformMaterial);
    platformMesh.name = 'defaultCliffPlatform';
    platformMesh.position.set(-5.6, -2.55, 0);
    playLayer.add(platformMesh);
    managedGeometries.add(platformGeometry);
    managedMaterials.add(platformMaterial);
  };

  const setParallaxTarget = (normX: number, normY: number): void => {
    targetNormX = clampUnit(normX);
    targetNormY = clampUnit(normY);
  };

  const update = (dt: number): void => {
    if (disposed || !Number.isFinite(dt) || dt <= 0) return;
    const factor = 1 - Math.exp(-PARALLAX_DAMPING * dt);
    const desiredX = targetNormX * PARALLAX_MAX_OFFSET_X;
    const desiredY = targetNormY * PARALLAX_MAX_OFFSET_Y;

    currentOffsetX += (desiredX - currentOffsetX) * factor;
    currentOffsetY += (desiredY - currentOffsetY) * factor;

    camera.position.set(
      CAMERA_BASE_X + currentOffsetX,
      CAMERA_BASE_Y + currentOffsetY,
      CAMERA_BASE_Z,
    );
    camera.lookAt(CAMERA_BASE_X, CAMERA_BASE_Y, 0);
  };

  const renderFrame = (elapsedSec: number): void => {
    if (disposed) return;
    postProcess.render(scene, camera, elapsedSec);
  };

  const resize = (width: number, height: number): void => {
    if (disposed) return;
    const safeWidth = Math.max(1, Math.floor(width));
    const safeHeight = Math.max(1, Math.floor(height));
    camera.aspect = safeWidth / safeHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, MAX_RENDER_PIXEL_RATIO),
    );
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
    update,
    renderFrame,
    resize,
    getMetrics,
    dispose,
  };
}
