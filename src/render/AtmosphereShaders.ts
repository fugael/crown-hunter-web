import * as THREE from 'three';

/** Periodic wrap limit (< 1000) to prevent float precision loss in long sessions. */
export const ATMOSPHERE_TIME_WRAP = 960;

const BASE_MOON_ORIGIN_X = 0.62;
const BASE_MOON_ORIGIN_Y = 0.8;

export interface AtmosphereProfile {
  readonly nodeId: number;
  readonly midMistOpacity: number;
  readonly midMistColorHex: number;
  readonly nearMistOpacity: number;
  readonly nearMistColorHex: number;
  readonly moonOriginX: number;
  readonly moonOriginY: number;
  readonly godRayColorHex: number;
  readonly godRayIntensity: number;
  readonly godRaySpread: number;
}

export interface ValleyMistMaterialOptions {
  readonly colorHex?: number;
  readonly opacity?: number;
  readonly scale?: number;
  readonly bandBottom?: number;
  readonly bandTop?: number;
}

export interface GodRaysMaterialOptions {
  readonly colorHex?: number;
  readonly intensity?: number;
  readonly spread?: number;
  readonly lightOriginX?: number;
  readonly lightOriginY?: number;
}

/** Wraps time or drift scalars smoothly into `[0, ATMOSPHERE_TIME_WRAP)`. */
export function wrapAtmosphereScalar(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return ((value % ATMOSPHERE_TIME_WRAP) + ATMOSPHERE_TIME_WRAP) % ATMOSPHERE_TIME_WRAP;
}

/**
 * Deterministic Act I node atmosphere progression (D1–D4).
 * Mirrors the moonlight origin cleanly across `x = 0.5` on Node 3 (`mirrorHorizontal: true`).
 */
export function computeAtmosphereProfile(
  nodeId: number,
  mirrorHorizontal: boolean,
): AtmosphereProfile {
  const moonOriginX = mirrorHorizontal
    ? 1.0 - BASE_MOON_ORIGIN_X
    : BASE_MOON_ORIGIN_X;
  const moonOriginY = BASE_MOON_ORIGIN_Y;

  switch (nodeId) {
    case 1:
      return {
        nodeId,
        midMistOpacity: 0.24,
        midMistColorHex: 0xe8e4dc,
        nearMistOpacity: 0.16,
        nearMistColorHex: 0xd8d4cc,
        moonOriginX,
        moonOriginY,
        godRayColorHex: 0xf2efe9,
        godRayIntensity: 0.15,
        godRaySpread: 0.62,
      };
    case 2:
      return {
        nodeId,
        midMistOpacity: 0.29,
        midMistColorHex: 0xe0ddd6,
        nearMistOpacity: 0.2,
        nearMistColorHex: 0xd2cfc7,
        moonOriginX,
        moonOriginY,
        godRayColorHex: 0xebe8e0,
        godRayIntensity: 0.17,
        godRaySpread: 0.68,
      };
    case 3:
      return {
        nodeId,
        midMistOpacity: 0.32,
        midMistColorHex: 0xd8d5ce,
        nearMistOpacity: 0.22,
        nearMistColorHex: 0xcbc8c0,
        moonOriginX,
        moonOriginY,
        godRayColorHex: 0xe6e2d8,
        godRayIntensity: 0.18,
        godRaySpread: 0.66,
      };
    case 4:
      return {
        nodeId,
        midMistOpacity: 0.34,
        midMistColorHex: 0xdcd7cc,
        nearMistOpacity: 0.24,
        nearMistColorHex: 0xd0cbc2,
        moonOriginX,
        moonOriginY,
        godRayColorHex: 0xe8dec8,
        godRayIntensity: 0.21,
        godRaySpread: 0.72,
      };
    default:
      return {
        nodeId,
        midMistOpacity: 0.26,
        midMistColorHex: 0xe0ddd6,
        nearMistOpacity: 0.18,
        nearMistColorHex: 0xd4d0c8,
        moonOriginX,
        moonOriginY,
        godRayColorHex: 0xf2efe9,
        godRayIntensity: 0.16,
        godRaySpread: 0.64,
      };
  }
}

const SHARED_PASSTHROUGH_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// Dave Hoskins sine-free hash12 + 2-octave smooth value noise (consistent across GPUs)
const NOISE_2_OCTAVE_GLSL = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);

  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));

  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm2(vec2 p) {
  float v = 0.64 * valueNoise(p);
  v += 0.36 * valueNoise(p * 2.07 + vec2(17.1, 9.2));
  return v;
}
`;

export const VALLEY_MIST_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform float uDriftX;
uniform vec3 uColor;
uniform float uOpacity;
uniform float uScale;
uniform float uBandBottom;
uniform float uBandTop;

varying vec2 vUv;

${NOISE_2_OCTAVE_GLSL}

void main() {
  vec2 p = vec2(vUv.x * uScale + uDriftX, vUv.y * (uScale * 0.62) + uTime * 0.015);
  float n1 = fbm2(p);
  float n2 = fbm2(p * 1.45 + vec2(-uDriftX * 0.35 + 4.3, uTime * 0.02 + 2.1));
  float density = smoothstep(0.32, 0.84, mix(n1, n2, 0.45));

  // Soft vertical band + gentle horizontal vignette to eliminate quad seams & wrap pops
  float bandUp = smoothstep(uBandBottom, min(uBandBottom + 0.18, uBandTop), vUv.y);
  float bandDown = 1.0 - smoothstep(max(uBandBottom, uBandTop - 0.22), uBandTop, vUv.y);
  float edgeX = smoothstep(0.0, 0.12, vUv.x) * (1.0 - smoothstep(0.88, 1.0, vUv.x));

  float alpha = clamp(density * bandUp * bandDown * edgeX * uOpacity, 0.0, 0.65);
  if (alpha < 0.004) discard;

  gl_FragColor = vec4(uColor, alpha);
  #include <colorspace_fragment>
}
`;

export const GOD_RAYS_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform vec2 uLightOrigin;
uniform vec3 uColor;
uniform float uIntensity;
uniform float uSpread;

varying vec2 vUv;

${NOISE_2_OCTAVE_GLSL}

void main() {
  vec2 offset = vUv - uLightOrigin;
  float dist = length(offset);
  vec2 dir = offset / max(dist, 0.0001);

  // Diagonal downward cone mask from moon position (no raymarching)
  float coneMask = smoothstep(0.12, -0.06, offset.y);
  float radialFade = exp(-dist * 1.85);
  float radialCore = smoothstep(0.0, 0.16, dist);

  // Two counter-drifting angular noise sheets create breathing moonlight shafts
  float angleCoord = (dir.x * 1.35 + dir.y * 0.25) / max(uSpread, 0.1);
  float s1 = fbm2(vec2(angleCoord * 4.5 + uTime * 0.025, dist * 1.8 - uTime * 0.012));
  float s2 = fbm2(vec2(angleCoord * 7.2 - uTime * 0.018 + 9.7, dist * 2.1 + uTime * 0.01));
  float shaft = smoothstep(0.36, 0.86, s1 * 0.58 + s2 * 0.42);
  float beam = pow(max(shaft, 0.0001), 1.45);

  float edgeFade = smoothstep(0.0, 0.08, vUv.x)
                 * (1.0 - smoothstep(0.92, 1.0, vUv.x))
                 * smoothstep(0.0, 0.1, vUv.y)
                 * (1.0 - smoothstep(0.92, 1.0, vUv.y));

  float alpha = clamp(beam * coneMask * radialFade * radialCore * edgeFade * uIntensity, 0.0, 0.22);
  if (alpha < 0.003) discard;

  gl_FragColor = vec4(uColor, alpha);
  #include <colorspace_fragment>
}
`;

/** Creates a single-pass, sine-free 2-octave drifting valley mist ShaderMaterial. */
export function createValleyMistMaterial(
  options: ValleyMistMaterialOptions = {},
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uDriftX: { value: 0 },
      uColor: { value: new THREE.Color(options.colorHex ?? 0xe8e4dc) },
      uOpacity: { value: options.opacity ?? 0.24 },
      uScale: { value: options.scale ?? 3.6 },
      uBandBottom: { value: options.bandBottom ?? 0.05 },
      uBandTop: { value: options.bandTop ?? 0.62 },
    },
    vertexShader: SHARED_PASSTHROUGH_VERTEX_SHADER,
    fragmentShader: VALLEY_MIST_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    blending: THREE.NormalBlending,
  });
}

/** Creates a single-pass, non-raymarched moonlight god rays ShaderMaterial (NormalBlending). */
export function createGodRaysMaterial(
  options: GodRaysMaterialOptions = {},
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uLightOrigin: {
        value: new THREE.Vector2(
          options.lightOriginX ?? BASE_MOON_ORIGIN_X,
          options.lightOriginY ?? BASE_MOON_ORIGIN_Y,
        ),
      },
      uColor: { value: new THREE.Color(options.colorHex ?? 0xf2efe9) },
      uIntensity: { value: options.intensity ?? 0.15 },
      uSpread: { value: options.spread ?? 0.62 },
    },
    vertexShader: SHARED_PASSTHROUGH_VERTEX_SHADER,
    fragmentShader: GOD_RAYS_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    blending: THREE.NormalBlending,
  });
}
