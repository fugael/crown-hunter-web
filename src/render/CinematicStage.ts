import * as THREE from 'three';
import { clampDevicePixelRatio } from './dioramaConstants';

export const CINEMATIC_OPENING_DURATION_SEC = 28.0;
export const CINEMATIC_BEAT_1_END_SEC = 7.0;
export const CINEMATIC_BEAT_2_END_SEC = 16.0;
export const CINEMATIC_BEAT_3_END_SEC = 24.0;
export const CINEMATIC_ASH_PARTICLE_COUNT = 36;
export const CINEMATIC_CROW_COUNT = 3;

export type CinematicBeatId = 1 | 2 | 3 | 4;

export type CinematicAudioCueId =
  | 'beat1_charcoal'
  | 'beat2_awake'
  | 'beat3_crows'
  | 'beat4_bowstring';

export interface CinematicTimelineState {
  readonly elapsedSec: number;
  readonly beat: CinematicBeatId;
  readonly reveal: number;
  readonly camOffsetX: number;
  readonly camOffsetY: number;
  readonly zoom: number;
  readonly shakeX: number;
  readonly shakeY: number;
  readonly maskSlashProgress: number;
  readonly decreeGlow: number;
  readonly crowProgress: number;
  readonly subtitleKey: string;
  readonly subtitleStyle: 'narrator' | 'notebook' | 'whisper';
  readonly audioCue: CinematicAudioCueId;
}

const VERT_BASIC_UV = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// 2.5D Depth-Map Parallax + Radial fBM Ink-Bleed Reveal + Decree Highlight + Mask Ink Slash
const FRAG_CINEMATIC_STAGE = /* glsl */ `
precision mediump float;

uniform sampler2D uColorMap;
uniform sampler2D uDepthMap;
uniform float uReveal;
uniform float uTime;
uniform vec2 uCamOffset;
uniform float uZoom;
uniform vec2 uShakeOffset;
uniform float uDecreeGlow;
uniform float uSlashProgress;
uniform float uReducedMotion;

varying vec2 vUv;

float chHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float chNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(chHash(i), chHash(i + vec2(1.0, 0.0)), u.x),
    mix(chHash(i + vec2(0.0, 1.0)), chHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float chFbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 3; i++) {
    v += a * chNoise(p);
    p *= 2.03;
    a *= 0.48;
  }
  return v;
}

void main() {
  vec2 center = vec2(0.5, 0.5);
  float motionScale = 1.0 - clamp(uReducedMotion, 0.0, 1.0);

  // Safe zoomed UV with mild shake offset
  vec2 zoomedUv = (vUv - center) / max(1.0, uZoom) + center;
  zoomedUv += uShakeOffset * motionScale;

  // Sample smoothed depth map (bright=near, dark=far)
  vec2 depthSampleUv = clamp(zoomedUv + uCamOffset * 0.14 * motionScale, vec2(0.002), vec2(0.998));
  float depth = texture2D(uDepthMap, depthSampleUv).r;

  // Displace foreground more strongly than distant valley/sky for 2.5D depth parallax
  vec2 parallaxShift = uCamOffset * (depth - 0.34) * 0.072 * motionScale;
  vec2 sampleUv = clamp(zoomedUv + parallaxShift, vec2(0.002), vec2(0.998));
  vec3 col = texture2D(uColorMap, sampleUv).rgb;

  // Subtle parchment-red warmth on the lower-right red-tied decree scroll during Beat 2
  if (uDecreeGlow > 0.005) {
    vec2 decreeCenter = vec2(0.635, 0.185);
    float dDec = length((sampleUv - decreeCenter) * vec2(1.6, 1.0));
    float halo = (1.0 - smoothstep(0.05, 0.22, dDec)) * uDecreeGlow;
    float rim = (smoothstep(0.04, 0.07, dDec) - smoothstep(0.07, 0.14, dDec)) * uDecreeGlow;
    col = mix(col, col * vec3(1.18, 1.08, 0.90) + vec3(0.08, 0.055, 0.025), halo * 0.65);
    col = mix(col, vec3(0.72, 0.11, 0.14), rim * 0.36);
  }

  // Sharp Awakening Ink Brush Stroke across the lying Archer's X-X mask (Beat 2)
  if (uSlashProgress > 0.001 && uSlashProgress < 0.999) {
    float env = sin(uSlashProgress * 3.14159265);
    vec2 p = sampleUv - vec2(0.515, 0.595);
    float along = (p.x * 0.94 + p.y * 0.34);
    float across = (-p.x * 0.34 + p.y * 0.94);
    float sweep = mix(-0.14, 0.14, uSlashProgress);
    float headDist = abs(along - sweep);
    float streakMask = (1.0 - smoothstep(0.002, 0.011, abs(across)))
      * (1.0 - smoothstep(0.015, 0.085, headDist))
      * env;
    col = mix(col, vec3(0.055, 0.055, 0.063), streakMask * 0.92);
  }

  // Radial Ink-Bleed Reveal (#0E0E10 wet ink -> engraving) with paper grain & fBM edge
  float n = chFbm(vUv * 5.8 + vec2(uTime * 0.03, -uTime * 0.02));
  float grain = (chNoise(vUv * 120.0 + floor(uTime * 9.0) * 1.3) - 0.5) * 0.035;
  col += grain * (1.0 - smoothstep(0.0, 0.4, dot(col, vec3(0.333))));

  vec2 aspectUv = (vUv - vec2(0.5, 0.48)) * vec2(1.45, 1.0);
  float dist = length(aspectUv);
  float threshold = mix(-0.15, 1.18, clamp(uReveal, 0.0, 1.0));
  float inkField = dist + (n - 0.5) * 0.24 * motionScale;
  float revealMask = 1.0 - smoothstep(threshold - 0.14, threshold + 0.05, inkField);
  float edgeBand = (1.0 - smoothstep(0.0, 0.11, abs(inkField - threshold + 0.04)))
    * smoothstep(0.02, 0.12, uReveal)
    * (1.0 - smoothstep(0.88, 0.99, uReveal));

  // Soft ink vignette framing the 16:9 shot
  float vig = smoothstep(0.45, 1.02, length((vUv - center) * vec2(1.06, 1.0)));
  vec3 inkColor = vec3(0.0549, 0.0549, 0.0627);
  col = mix(col, inkColor, vig * 0.34);
  col = mix(col, vec3(0.075, 0.065, 0.065), edgeBand * 0.45);
  col = mix(inkColor, col, revealMask);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const FRAG_VALLEY_MIST = /* glsl */ `
precision mediump float;
uniform float uTime;
uniform float uOpacity;
uniform float uSpeed;
uniform float uScale;
uniform vec3 uColor;
varying vec2 vUv;

float mHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float mNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mHash(i), mHash(i + vec2(1.0, 0.0)), u.x),
    mix(mHash(i + vec2(0.0, 1.0)), mHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec2 uv = vec2(vUv.x * uScale + uTime * uSpeed, vUv.y * 2.1);
  float n = mNoise(uv) * 0.62 + mNoise(uv * 2.07 + vec2(-uTime * uSpeed * 0.5, 1.7)) * 0.38;
  float band = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.45, 0.95, vUv.y));
  float alpha = smoothstep(0.32, 0.85, n) * band * uOpacity;
  gl_FragColor = vec4(uColor, alpha);
}
`;

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - (1 - x) * (1 - x) * (1 - x);
}

function easeInOutQuad(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Pure deterministic 4-beat storyboard state evaluator for "Uçurumun Dibinde" (c01_opening).
 * Shared by both the live WebGL stage and headless Vitest verification.
 */
export function computeCinematicBeatTimeline(
  rawElapsedSec: number,
  reducedMotion = false,
): CinematicTimelineState {
  const elapsedSec = Number.isFinite(rawElapsedSec)
    ? Math.max(0, Math.min(CINEMATIC_OPENING_DURATION_SEC, rawElapsedSec))
    : 0;
  const motion = reducedMotion ? 0 : 1;

  if (elapsedSec < CINEMATIC_BEAT_1_END_SEC) {
    // Beat 1 (00-07s): Radial ink-bleed reveal from black + slow pull-back
    const p = elapsedSec / CINEMATIC_BEAT_1_END_SEC;
    const reveal = easeOutCubic(Math.min(1, elapsedSec / 5.0));
    const camE = easeInOutQuad(p);
    return {
      elapsedSec,
      beat: 1,
      reveal,
      camOffsetX: reducedMotion ? 0 : lerp(0.0, -0.18, camE),
      camOffsetY: reducedMotion ? 0 : lerp(-0.1, 0.0, camE),
      zoom: lerp(1.16, 1.04, camE * (reducedMotion ? 0.25 : 1)),
      shakeX: 0,
      shakeY: 0,
      maskSlashProgress: 0,
      decreeGlow: 0,
      crowProgress: 0,
      subtitleKey: 'c01.awakening',
      subtitleStyle: 'narrator',
      audioCue: 'beat1_charcoal',
    };
  }

  if (elapsedSec < CINEMATIC_BEAT_2_END_SEC) {
    // Beat 2 (07-16s): Awakening ink slash across mask + push toward Archer & red-tied decree
    const local = elapsedSec - CINEMATIC_BEAT_1_END_SEC;
    const p = local / (CINEMATIC_BEAT_2_END_SEC - CINEMATIC_BEAT_1_END_SEC);
    const camE = easeInOutQuad(p);
    const slashProgress =
      local >= 0.5 && local <= 1.35 ? (local - 0.5) / 0.85 : 0;
    const shakeEnv =
      local >= 0.55 && local <= 1.25
        ? Math.sin(((local - 0.55) / 0.7) * Math.PI) * 0.011 * motion
        : 0;
    const decreeGlow =
      local >= 1.2 ? easeOutCubic(Math.min(1, (local - 1.2) / 1.4)) : 0;
    return {
      elapsedSec,
      beat: 2,
      reveal: 1,
      camOffsetX: reducedMotion ? 0 : lerp(-0.18, 0.26, camE),
      camOffsetY: reducedMotion ? 0 : lerp(0.0, -0.22, camE),
      zoom: lerp(1.04, 1.14, camE * (reducedMotion ? 0.25 : 1)),
      shakeX: reducedMotion || shakeEnv === 0 ? 0 : Math.sin(elapsedSec * 52) * shakeEnv,
      shakeY:
        reducedMotion || shakeEnv === 0 ? 0 : Math.cos(elapsedSec * 47) * shakeEnv * 0.65,
      maskSlashProgress: slashProgress,
      decreeGlow,
      crowProgress: 0,
      subtitleKey: 'c01.decree',
      subtitleStyle: 'notebook',
      audioCue: 'beat2_awake',
    };
  }

  if (elapsedSec < CINEMATIC_BEAT_3_END_SEC) {
    // Beat 3 (16-24s): Glide up-right to Black Tower & stormy clouds as 3 crow shadows glide across
    const local = elapsedSec - CINEMATIC_BEAT_2_END_SEC;
    const p = local / (CINEMATIC_BEAT_3_END_SEC - CINEMATIC_BEAT_2_END_SEC);
    const camE = easeInOutQuad(p);
    const crowProgress = easeInOutQuad(Math.min(1, Math.max(0, (local - 0.3) / 6.8)));
    return {
      elapsedSec,
      beat: 3,
      reveal: 1,
      camOffsetX: reducedMotion ? 0 : lerp(0.26, 0.78, camE),
      camOffsetY: reducedMotion ? 0 : lerp(-0.22, 0.42, camE),
      zoom: lerp(1.14, 1.09, camE * (reducedMotion ? 0.25 : 1)),
      shakeX: 0,
      shakeY: 0,
      maskSlashProgress: 0,
      decreeGlow: Math.max(0, 1 - local / 1.4),
      crowProgress,
      subtitleKey: 'c01.crowWhisper',
      subtitleStyle: 'whisper',
      audioCue: 'beat3_crows',
    };
  }

  // Beat 4 (24-28s): Tension zoom + rapid wet ink close -> handoff to Node 1
  const local = elapsedSec - CINEMATIC_BEAT_3_END_SEC;
  const p = local / (CINEMATIC_OPENING_DURATION_SEC - CINEMATIC_BEAT_3_END_SEC);
  const closeReveal =
    local >= 1.6 ? 1 - easeInOutQuad(Math.min(1, (local - 1.6) / 2.2)) : 1;
  return {
    elapsedSec,
    beat: 4,
    reveal: closeReveal,
    camOffsetX: reducedMotion ? 0 : lerp(0.78, 0.62, p),
    camOffsetY: reducedMotion ? 0 : lerp(0.42, 0.26, p),
    zoom: lerp(1.09, 1.18, easeInOutQuad(p) * (reducedMotion ? 0.25 : 1)),
    shakeX: 0,
    shakeY: 0,
    maskSlashProgress: 0,
    decreeGlow: 0,
    crowProgress: 1,
    subtitleKey: 'c01.drawCliff',
    subtitleStyle: 'whisper',
    audioCue: 'beat4_bowstring',
  };
}

interface AshParticleSlot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vRot: number;
  scaleX: number;
  scaleY: number;
  phase: number;
}

interface CrowBezierTrack {
  p0x: number;
  p0y: number;
  p1x: number;
  p1y: number;
  p2x: number;
  p2y: number;
  delay: number;
  speed: number;
  flapFreq: number;
  scale: number;
}

function buildCrowSilhouetteTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 36;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, 64, 36);
  ctx.fillStyle = '#0E0E10';
  ctx.beginPath();
  ctx.moveTo(32, 18);
  ctx.quadraticCurveTo(18, 4, 2, 12);
  ctx.quadraticCurveTo(18, 16, 26, 22);
  ctx.lineTo(32, 24);
  ctx.lineTo(38, 22);
  ctx.quadraticCurveTo(46, 16, 62, 10);
  ctx.quadraticCurveTo(46, 4, 32, 18);
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function resolveStageAssetUrl(path: string): string {
  const base = import.meta.env.BASE_URL || '/';
  if (path.startsWith('/') && !path.startsWith('//')) {
    return `${base}${path.slice(1)}`;
  }
  return path;
}

function seededRand(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export interface CinematicStageOptions {
  readonly colorMapUrl?: string;
  readonly depthMapUrl?: string;
  readonly reducedMotion?: boolean;
}

export interface CinematicStage {
  update(dt: number, elapsedSec?: number): CinematicTimelineState;
  resize(width: number, height: number): void;
  getState(): CinematicTimelineState;
  isReducedMotion(): boolean;
  isWebGLActive(): boolean;
  dispose(): void;
}

/**
 * 60 FPS Zero-GC Three.js 2.5D Live Engraving Stage for c01_opening ("Uçurumun Dibinde").
 * Degrades cleanly to headless/no-WebGL mode without throwing when run under Vitest/jsdom.
 */
export function createCinematicStage(
  container: HTMLElement | null,
  options: CinematicStageOptions = {},
): CinematicStage {
  const colorUrl = resolveStageAssetUrl(
    options.colorMapUrl ?? '/assets/sprites/lore-000.png',
  );
  const depthUrl = resolveStageAssetUrl(
    options.depthMapUrl ?? '/assets/sprites/lore-000-depth.png',
  );

  const reducedMotion =
    options.reducedMotion ??
    (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false);

  let internalElapsed = 0;
  let lastState: CinematicTimelineState = computeCinematicBeatTimeline(
    0,
    reducedMotion,
  );
  let disposed = false;

  // Pre-allocated particle & crow pools (ZERO allocation in update loop!)
  const ashSlots: AshParticleSlot[] = [];
  for (let i = 0; i < CINEMATIC_ASH_PARTICLE_COUNT; i++) {
    const isFeather = i % 5 === 0;
    ashSlots.push({
      x: (seededRand(i * 3.1 + 1) - 0.5) * 1.9,
      y: (seededRand(i * 5.7 + 2) - 0.5) * 1.1,
      vx: -0.055 - seededRand(i * 2.3 + 4) * 0.08,
      vy: -0.025 - seededRand(i * 7.1 + 3) * 0.045,
      rot: seededRand(i * 9.3) * Math.PI * 2,
      vRot: (seededRand(i * 4.9 + 5) - 0.5) * (isFeather ? 2.1 : 0.9),
      scaleX: isFeather ? 0.028 : 0.0085,
      scaleY: isFeather ? 0.009 : 0.0085,
      phase: seededRand(i * 11.7) * Math.PI * 2,
    });
  }

  const crowTracks: readonly CrowBezierTrack[] = [
    {
      p0x: -0.75,
      p0y: -0.14,
      p1x: 0.08,
      p1y: 0.34,
      p2x: 0.72,
      p2y: 0.24,
      delay: 0.0,
      speed: 1.0,
      flapFreq: 7.4,
      scale: 0.145,
    },
    {
      p0x: -0.62,
      p0y: -0.26,
      p1x: 0.22,
      p1y: 0.18,
      p2x: 0.78,
      p2y: 0.28,
      delay: 0.12,
      speed: 1.08,
      flapFreq: 8.6,
      scale: 0.112,
    },
    {
      p0x: -0.82,
      p0y: 0.08,
      p1x: -0.05,
      p1y: 0.44,
      p2x: 0.68,
      p2y: 0.21,
      delay: 0.22,
      speed: 1.15,
      flapFreq: 6.8,
      scale: 0.088,
    },
  ];

  // Try creating WebGL renderer safely (degrades gracefully in jsdom/headless unit tests)
  let renderer: THREE.WebGLRenderer | null = null;
  let scene: THREE.Scene | null = null;
  let camera: THREE.OrthographicCamera | null = null;
  let stageMat: THREE.ShaderMaterial | null = null;
  let mistBackMat: THREE.ShaderMaterial | null = null;
  let mistFrontMat: THREE.ShaderMaterial | null = null;
  let ashInstanced: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null =
    null;
  let crowMeshes: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];
  const disposableTex: THREE.Texture[] = [];

  // Reusable ZERO-GC matrix/vector/euler scratch objects
  const scratchMatrix = new THREE.Matrix4();
  const scratchPos = new THREE.Vector3();
  const scratchQuat = new THREE.Quaternion();
  const scratchScale = new THREE.Vector3();
  const scratchEuler = new THREE.Euler();

  const frameEl =
    container && typeof document !== 'undefined'
      ? document.createElement('div')
      : null;
  if (frameEl && container) {
    frameEl.className = 'ch-cinematic-stage-frame';
    container.appendChild(frameEl);
  }

  try {
    const testCanvas =
      typeof document !== 'undefined' ? document.createElement('canvas') : null;
    const canAttemptWebgl =
      frameEl !== null &&
      testCanvas !== null &&
      typeof testCanvas.getContext === 'function' &&
      typeof window !== 'undefined';
    if (canAttemptWebgl) {
      const r = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
      r.outputColorSpace = THREE.SRGBColorSpace;
      r.toneMapping = THREE.NoToneMapping;
      r.setClearColor(0x0e0e10, 1);
      r.setPixelRatio(clampDevicePixelRatio(window.devicePixelRatio || 1));
      r.domElement.style.display = 'block';
      r.domElement.style.width = '100%';
      r.domElement.style.height = '100%';
      frameEl.appendChild(r.domElement);
      renderer = r;

      scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0e0e10);
      camera = new THREE.OrthographicCamera(-0.8889, 0.8889, 0.5, -0.5, 0.1, 10);
      camera.position.set(0, 0, 2);
      camera.lookAt(0, 0, 0);

      // 1x1 dark ink fallback textures until async high-res PNGs load
      const fallbackColor = new THREE.DataTexture(
        new Uint8Array([14, 14, 16, 255]),
        1,
        1,
      );
      fallbackColor.colorSpace = THREE.SRGBColorSpace;
      fallbackColor.needsUpdate = true;
      const fallbackDepth = new THREE.DataTexture(
        new Uint8Array([128, 128, 128, 255]),
        1,
        1,
      );
      fallbackDepth.needsUpdate = true;
      disposableTex.push(fallbackColor, fallbackDepth);

      const baseGeo = new THREE.PlaneGeometry(1.7778, 1.0);
      stageMat = new THREE.ShaderMaterial({
        vertexShader: VERT_BASIC_UV,
        fragmentShader: FRAG_CINEMATIC_STAGE,
        depthWrite: false,
        uniforms: {
          uColorMap: { value: fallbackColor },
          uDepthMap: { value: fallbackDepth },
          uReveal: { value: 0 },
          uTime: { value: 0 },
          uCamOffset: { value: new THREE.Vector2(0, 0) },
          uZoom: { value: 1.16 },
          uShakeOffset: { value: new THREE.Vector2(0, 0) },
          uDecreeGlow: { value: 0 },
          uSlashProgress: { value: 0 },
          uReducedMotion: { value: reducedMotion ? 1 : 0 },
        },
      });
      const baseMesh = new THREE.Mesh(baseGeo, stageMat);
      baseMesh.renderOrder = 1;
      scene.add(baseMesh);
      disposableGeos.push(baseGeo);
      disposableMats.push(stageMat);

      // 2 scrolling translucent valley mist ribbons
      const mistGeo = new THREE.PlaneGeometry(1.86, 0.65);
      mistBackMat = new THREE.ShaderMaterial({
        vertexShader: VERT_BASIC_UV,
        fragmentShader: FRAG_VALLEY_MIST,
        transparent: true,
        depthWrite: false,
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: 0.24 },
          uSpeed: { value: 0.045 },
          uScale: { value: 2.6 },
          uColor: { value: new THREE.Color(0xd2cdc2) },
        },
      });
      const mistBack = new THREE.Mesh(mistGeo, mistBackMat);
      mistBack.position.set(0, -0.06, 0.2);
      mistBack.renderOrder = 2;
      scene.add(mistBack);

      mistFrontMat = new THREE.ShaderMaterial({
        vertexShader: VERT_BASIC_UV,
        fragmentShader: FRAG_VALLEY_MIST,
        transparent: true,
        depthWrite: false,
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: 0.16 },
          uSpeed: { value: -0.072 },
          uScale: { value: 3.4 },
          uColor: { value: new THREE.Color(0xe5e0d4) },
        },
      });
      const mistFront = new THREE.Mesh(mistGeo, mistFrontMat);
      mistFront.position.set(0, -0.26, 0.35);
      mistFront.renderOrder = 3;
      scene.add(mistFront);
      disposableGeos.push(mistGeo);
      disposableMats.push(mistBackMat, mistFrontMat);

      // Single draw-call InstancedMesh ash & black crow feather pool (ZERO-GC)
      const ashGeo = new THREE.PlaneGeometry(1, 1);
      const ashMat = new THREE.MeshBasicMaterial({
        color: 0x121216,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      });
      ashInstanced = new THREE.InstancedMesh(
        ashGeo,
        ashMat,
        CINEMATIC_ASH_PARTICLE_COUNT,
      );
      ashInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      ashInstanced.frustumCulled = false;
      ashInstanced.position.z = 0.5;
      ashInstanced.renderOrder = 5;
      scene.add(ashInstanced);
      disposableGeos.push(ashGeo);
      disposableMats.push(ashMat);

      // 3 pre-allocated crow silhouette meshes gliding along Bézier paths in Beat 3
      const crowTex = buildCrowSilhouetteTexture();
      if (crowTex) disposableTex.push(crowTex);
      const crowGeo = new THREE.PlaneGeometry(1, 0.56);
      const crowMat = new THREE.MeshBasicMaterial({
        map: crowTex,
        color: 0x0e0e10,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
      });
      disposableGeos.push(crowGeo);
      disposableMats.push(crowMat);
      for (let i = 0; i < CINEMATIC_CROW_COUNT; i++) {
        const cm = new THREE.Mesh(crowGeo, crowMat);
        cm.visible = false;
        cm.position.z = 0.45;
        cm.renderOrder = 4;
        scene.add(cm);
        crowMeshes.push(cm);
      }

      // Async high-resolution texture loading with crisp filtering
      const loader = new THREE.TextureLoader();
      const maxAniso = Math.max(1, Math.min(16, r.capabilities.getMaxAnisotropy()));
      loader.load(
        colorUrl,
        (tex) => {
          if (disposed || !stageMat) {
            tex.dispose();
            return;
          }
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.anisotropy = maxAniso;
          tex.needsUpdate = true;
          disposableTex.push(tex);
          stageMat.uniforms['uColorMap']!.value = tex;
        },
        undefined,
        () => {
          // Keep safe fallback ink color on load failure
        },
      );
      loader.load(
        depthUrl,
        (tex) => {
          if (disposed || !stageMat) {
            tex.dispose();
            return;
          }
          tex.minFilter = THREE.LinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.needsUpdate = true;
          disposableTex.push(tex);
          stageMat.uniforms['uDepthMap']!.value = tex;
        },
        undefined,
        () => {
          // Keep neutral 0.5 depth fallback
        },
      );

      resize(
        container?.clientWidth || window.innerWidth || 1280,
        container?.clientHeight || window.innerHeight || 720,
      );
    }
  } catch {
    renderer = null;
    scene = null;
    camera = null;
  }

  function resize(width: number, height: number): void {
    if (disposed || !renderer || !frameEl) return;
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    const targetAspect = 16 / 9;
    let frameW = safeW;
    let frameH = safeW / targetAspect;
    if (frameH > safeH) {
      frameH = safeH;
      frameW = safeH * targetAspect;
    }
    frameEl.style.width = `${Math.floor(frameW)}px`;
    frameEl.style.height = `${Math.floor(frameH)}px`;
    renderer.setPixelRatio(clampDevicePixelRatio(window.devicePixelRatio || 1));
    renderer.setSize(Math.floor(frameW), Math.floor(frameH), false);
  }

  const update = (dt: number, explicitElapsedSec?: number): CinematicTimelineState => {
    if (disposed) return lastState;
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    if (explicitElapsedSec !== undefined && Number.isFinite(explicitElapsedSec)) {
      internalElapsed = Math.max(0, explicitElapsedSec);
    } else {
      internalElapsed += safeDt;
    }

    const st = computeCinematicBeatTimeline(internalElapsed, reducedMotion);
    lastState = st;

    // Step ZERO-GC ash/feather pool in place
    for (let i = 0; i < CINEMATIC_ASH_PARTICLE_COUNT; i++) {
      const slot = ashSlots[i]!;
      if (!reducedMotion && safeDt > 0) {
        slot.x += slot.vx * safeDt;
        slot.y += (slot.vy + Math.sin(internalElapsed * 1.4 + slot.phase) * 0.018) * safeDt;
        slot.rot += slot.vRot * safeDt;
        if (slot.x < -0.98) slot.x = 0.98;
        if (slot.y < -0.56) slot.y = 0.56;
      }
      if (ashInstanced) {
        scratchPos.set(slot.x, slot.y, 0);
        scratchEuler.set(0, 0, slot.rot);
        scratchQuat.setFromEuler(scratchEuler);
        scratchScale.set(slot.scaleX, slot.scaleY, 1);
        scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
        ashInstanced.setMatrixAt(i, scratchMatrix);
      }
    }
    if (ashInstanced) {
      ashInstanced.instanceMatrix.needsUpdate = true;
      ashInstanced.visible = st.reveal > 0.05;
    }

    // Update 3 crow silhouettes flying along Bézier arcs toward Black Tower (Beat 3)
    for (let i = 0; i < crowMeshes.length; i++) {
      const mesh = crowMeshes[i]!;
      const track = crowTracks[i]!;
      const localT = (st.crowProgress - track.delay) * track.speed;
      if (localT > 0 && localT < 1 && st.beat === 3) {
        const inv = 1 - localT;
        const bx =
          inv * inv * track.p0x + 2 * inv * localT * track.p1x + localT * localT * track.p2x;
        const by =
          inv * inv * track.p0y + 2 * inv * localT * track.p1y + localT * localT * track.p2y;
        const flap = reducedMotion
          ? 1
          : 0.72 + Math.abs(Math.sin(internalElapsed * track.flapFreq + i)) * 0.38;
        const distScale = lerp(1.0, 0.36, localT) * track.scale;
        mesh.visible = true;
        mesh.position.set(bx, by, 0.45);
        mesh.scale.set(distScale, distScale * flap, 1);
        mesh.rotation.z = lerp(0.18, -0.06, localT);
      } else {
        mesh.visible = false;
      }
    }

    // Update GLSL shader uniforms in place (ZERO-GC)
    if (stageMat) {
      stageMat.uniforms['uReveal']!.value = st.reveal;
      stageMat.uniforms['uTime']!.value = internalElapsed;
      stageMat.uniforms['uCamOffset']!.value.set(st.camOffsetX, st.camOffsetY);
      stageMat.uniforms['uZoom']!.value = st.zoom;
      stageMat.uniforms['uShakeOffset']!.value.set(st.shakeX, st.shakeY);
      stageMat.uniforms['uDecreeGlow']!.value = st.decreeGlow;
      stageMat.uniforms['uSlashProgress']!.value = st.maskSlashProgress;
    }
    if (mistBackMat) {
      mistBackMat.uniforms['uTime']!.value = internalElapsed;
      mistBackMat.uniforms['uOpacity']!.value = st.reveal * 0.22;
    }
    if (mistFrontMat) {
      mistFrontMat.uniforms['uTime']!.value = internalElapsed;
      mistFrontMat.uniforms['uOpacity']!.value = st.reveal * 0.14;
    }

    if (renderer && scene && camera) {
      renderer.render(scene, camera);
    }

    return st;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    for (const g of disposableGeos) g.dispose();
    for (const m of disposableMats) m.dispose();
    for (const t of disposableTex) t.dispose();
    crowMeshes = [];
    ashInstanced = null;
    stageMat = null;
    mistBackMat = null;
    mistFrontMat = null;
    if (renderer) {
      renderer.dispose();
      renderer.domElement.remove();
      renderer = null;
    }
    scene = null;
    camera = null;
    frameEl?.remove();
  };

  return {
    update,
    resize,
    getState: () => lastState,
    isReducedMotion: () => reducedMotion,
    isWebGLActive: () => renderer !== null,
    dispose,
  };
}
