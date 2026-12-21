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
export const DEFAULT_PLATFORM_SURFACE_Y = -2.2;
export const DEFAULT_HUNTER_GROUND_X = -7.0;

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
  const driftingLayers: { mesh: THREE.Mesh; speedX: number; wrapX: number }[] = [];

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
      // Misty ash-silver night sky (#181A20 top -> #4A4946 misty parchment horizon)
      // so black-ink crows and the gnarled cliff tree read razor-sharp.
      const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
      grad.addColorStop(0.0, '#181A20');
      grad.addColorStop(0.38, '#2B2D33');
      grad.addColorStop(0.76, '#4A4946');
      grad.addColorStop(1.0, '#2B2B2E');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Soft pale engraving moon / mist halo
      const moonX = canvas.width * 0.68;
      const moonY = canvas.height * 0.32;
      const halo = ctx.createRadialGradient(moonX, moonY, 18, moonX, moonY, 290);
      halo.addColorStop(0.0, 'rgba(242, 239, 233, 0.55)');
      halo.addColorStop(0.18, 'rgba(205, 200, 192, 0.28)');
      halo.addColorStop(0.55, 'rgba(110, 108, 104, 0.18)');
      halo.addColorStop(1.0, 'rgba(24, 26, 32, 0.0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.beginPath();
      ctx.arc(moonX, moonY, 34, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(242, 239, 233, 0.62)';
      ctx.fill();

      // Luminous horizon mist glow
      const mist = ctx.createLinearGradient(0, canvas.height * 0.56, 0, canvas.height);
      mist.addColorStop(0.0, 'rgba(180, 176, 168, 0.0)');
      mist.addColorStop(0.55, 'rgba(180, 176, 168, 0.22)');
      mist.addColorStop(1.0, 'rgba(28, 28, 32, 0.45)');
      ctx.fillStyle = mist;
      ctx.fillRect(0, canvas.height * 0.56, canvas.width, canvas.height * 0.44);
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
    const [platformTexture, platformRocksTexture, cloudTexture, fogTexture] =
      await Promise.all([
        loadTexture4K('/assets/sprites/platform-000.png'),
        loadTexture4K('/assets/sprites/platform-rocks.png'),
        loadTexture4K('/assets/sprites/cloud.png'),
        loadTexture4K('/assets/sprites/fog-1.png'),
      ]);
    if (disposed) return;

    // skyLayer (Z=-20): luminous misty ash-silver night sky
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

    // midLayer (Z=-10): authentic Unity hand-drawn clouds and drifting valley fog
    const cloudConfigs = [
      { x: -12, y: 6.4, w: 12.5, h: 6.8, opacity: 0.42, speedX: 0.22 },
      { x: 2.5, y: 7.4, w: 14.5, h: 7.4, opacity: 0.36, speedX: 0.16 },
      { x: 14.5, y: 5.8, w: 11.5, h: 6.2, opacity: 0.38, speedX: 0.28 },
    ];
    for (const cfg of cloudConfigs) {
      const geo = new THREE.PlaneGeometry(cfg.w, cfg.h);
      const mat = new THREE.MeshBasicMaterial({
        map: cloudTexture,
        transparent: true,
        opacity: cfg.opacity,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(cfg.x, cfg.y, 0.2);
      midLayer.add(mesh);
      managedGeometries.add(geo);
      managedMaterials.add(mat);
      driftingLayers.push({ mesh, speedX: cfg.speedX, wrapX: 24 });
    }

    const fogConfigs = [
      { x: -13, y: -3.2, w: 19, h: 9.5, opacity: 0.36, speedX: -0.35 },
      { x: 3.5, y: -2.6, w: 22, h: 10.5, opacity: 0.32, speedX: -0.26 },
      { x: 17, y: -3.5, w: 20, h: 9.8, opacity: 0.34, speedX: -0.4 },
    ];
    for (const cfg of fogConfigs) {
      const geo = new THREE.PlaneGeometry(cfg.w, cfg.h);
      const mat = new THREE.MeshBasicMaterial({
        map: fogTexture,
        transparent: true,
        opacity: cfg.opacity,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(cfg.x, cfg.y, 0.5);
      midLayer.add(mesh);
      managedGeometries.add(geo);
      managedMaterials.add(mat);
      driftingLayers.push({ mesh, speedX: cfg.speedX, wrapX: 26 });
    }

    // playLayer (Z=0): left cliff ledge (platform-000.png) + cliff rock base (platform-rocks.png)
    // Standing ledge of platform-000.png sits at ~17.5% from bottom -> aligned to DEFAULT_PLATFORM_SURFACE_Y (-2.2).
    const platformGroup = new THREE.Group();
    platformGroup.name = 'defaultCliffPlatformGroup';

    const platformSize = 10.0;
    const platformGeometry = new THREE.PlaneGeometry(platformSize, platformSize);
    const platformMaterial = new THREE.MeshBasicMaterial({
      map: platformTexture,
      transparent: true,
      alphaTest: 0.02,
      depthWrite: true,
    });
    const platformMesh = new THREE.Mesh(platformGeometry, platformMaterial);
    platformMesh.name = 'defaultCliffPlatform';
    platformMesh.position.set(-6.2, DEFAULT_PLATFORM_SURFACE_Y + 3.25, -0.04);
    platformGroup.add(platformMesh);
    managedGeometries.add(platformGeometry);
    managedMaterials.add(platformMaterial);

    const rocksGeometry = new THREE.PlaneGeometry(platformSize, platformSize);
    const rocksMaterial = new THREE.MeshBasicMaterial({
      map: platformRocksTexture,
      transparent: true,
      alphaTest: 0.02,
      depthWrite: true,
    });
    const rocksMesh = new THREE.Mesh(rocksGeometry, rocksMaterial);
    rocksMesh.name = 'defaultCliffPlatformRocks';
    rocksMesh.position.set(-6.2, DEFAULT_PLATFORM_SURFACE_Y - 6.55, -0.05);
    platformGroup.add(rocksMesh);
    managedGeometries.add(rocksGeometry);
    managedMaterials.add(rocksMaterial);

    playLayer.add(platformGroup);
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

    for (let i = 0; i < driftingLayers.length; i++) {
      const layer = driftingLayers[i]!;
      layer.mesh.position.x += layer.speedX * dt;
      if (layer.speedX > 0 && layer.mesh.position.x > layer.wrapX) {
        layer.mesh.position.x = -layer.wrapX;
      } else if (layer.speedX < 0 && layer.mesh.position.x < -layer.wrapX) {
        layer.mesh.position.x = layer.wrapX;
      }
    }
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

    driftingLayers.length = 0;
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
