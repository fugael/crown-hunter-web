export interface InkPaperUniformValues {
  uTime: number;
  uLineBoilFps: number;
  uLineBoilStrength: number;
  uPaperGrainStrength: number;
  uInkContrast: number;
  uVignetteStrength: number;
  uNegativeFlash: number;
  uCorruption: number;
  uFocusAmount: number;
  uDrawTension: number;
}

export const DEFAULT_INK_PAPER_UNIFORMS: Readonly<InkPaperUniformValues> =
  Object.freeze({
    uTime: 0.0,
    uLineBoilFps: 7.0,
    uLineBoilStrength: 0.0014,
    uPaperGrainStrength: 0.032,
    uInkContrast: 1.04,
    uVignetteStrength: 0.28,
    uNegativeFlash: 0.0,
    uCorruption: 0.0,
    uFocusAmount: 0.0,
    uDrawTension: 0.0,
  });

export const INK_PAPER_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const INK_PAPER_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uTime;
uniform float uLineBoilFps;
uniform float uLineBoilStrength;
uniform float uPaperGrainStrength;
uniform float uInkContrast;
uniform float uVignetteStrength;
uniform float uNegativeFlash;
uniform float uCorruption;
uniform float uFocusAmount;
uniform float uDrawTension;

varying vec2 vUv;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);

  float a = hash12(i + vec2(0.0, 0.0));
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));

  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Convert linear WebGLRenderTarget output back to sRGB so Shader On/Off
// preserve identical brightness and dark-midtone engraving detail.
vec3 linearToSrgb(vec3 linear) {
  vec3 c = max(linear, vec3(0.0));
  vec3 safeC = max(c, vec3(1e-6));
  return mix(
    c * 12.92,
    1.055 * pow(safeC, vec3(1.0 / 2.4)) - 0.055,
    step(vec3(0.0031308), c)
  );
}

void main() {
  // 1. Quantized Line-Boil (~7 fps hand-drawn ink wobble)
  float boilStep = floor(uTime * uLineBoilFps);
  vec2 boilSeed = vUv * 24.0 + vec2(boilStep * 13.37, boilStep * 7.91);
  vec2 boilOffset = vec2(
    valueNoise(boilSeed) - 0.5,
    valueNoise(boilSeed + vec2(41.7, 19.3)) - 0.5
  ) * 2.0 * uLineBoilStrength;

  vec2 sampledUv = clamp(vUv + boilOffset, vec2(0.0), vec2(1.0));
  vec4 texel = texture2D(tDiffuse, sampledUv);
  vec3 color = linearToSrgb(texel.rgb);

  // 2. Monochrome mid-tone 9 fps hand-drawn paper grain (protects #0E0E10 silhouettes)
  float paperStep = floor(uTime * 9.0);
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float midtoneWeight = smoothstep(0.08, 0.32, luma) * (1.0 - smoothstep(0.78, 0.98, luma));
  float grainFine = hash12(vUv * 512.0 + vec2(paperStep * 3.1, paperStep * 1.7)) - 0.5;
  float grainFiber = valueNoise(vUv * vec2(180.0, 36.0) + vec2(paperStep * 0.7, 0.0)) - 0.5;
  float paperAmp = min(max(uPaperGrainStrength, 0.0), 0.032);
  float paperGrain = (grainFine * 0.65 + grainFiber * 0.35) * paperAmp * midtoneWeight;
  color += vec3(paperGrain);

  // 3. Gentle Ink Contrast (preserves shadow detail without crushing darks)
  color = clamp((color - 0.5) * uInkContrast + 0.5, 0.0, 1.0);

  // 4. Soft Edge Vignette toward Ink Black (#0E0E10) + draw-tension/Focus breath rim
  vec2 centered = vUv - 0.5;
  float dist = length(centered * vec2(1.12, 1.0));
  float focusAmt = clamp(uFocusAmount, 0.0, 1.0);
  float tensionAmt = clamp(uDrawTension, 0.0, 1.0);
  float vigStart = mix(0.42, 0.30, max(focusAmt, tensionAmt * 0.35));
  float vigStrength = clamp(uVignetteStrength + focusAmt * 0.30 + tensionAmt * 0.08, 0.0, 0.85);
  float vignette = smoothstep(vigStart, 0.96, dist) * vigStrength;
  vec3 inkBlack = vec3(0.055, 0.055, 0.063);
  color = mix(color, inkBlack, vignette);

  if (focusAmt > 0.001) {
    float goldRim = smoothstep(0.36, 0.62, dist) * (1.0 - smoothstep(0.62, 0.88, dist));
    vec3 oldGold = vec3(0.788, 0.643, 0.361);
    color = mix(color, oldGold, goldRim * 0.14 * focusAmt);
  }

  // 5. Act III Corruption edge bleed (#B81D24)
  float corruptionAmt = clamp(uCorruption, 0.0, 1.0);
  if (corruptionAmt > 0.001) {
    float edgeMask = smoothstep(0.32, 0.80, dist);
    float bleedNoise = valueNoise(vUv * 14.0 + vec2(uTime * 0.18, -uTime * 0.12));
    float stain = clamp(edgeMask * (0.45 + bleedNoise * 0.75) * corruptionAmt, 0.0, 1.0);
    vec3 bloodRed = vec3(0.722, 0.114, 0.141);
    color = mix(color, bloodRed, stain);
  }

  // 6. Parry Negative Engraving Flash (2-frame sharp black-white invert)
  float flashAmt = clamp(uNegativeFlash, 0.0, 1.0);
  color = mix(color, vec3(1.0) - color, flashAmt);

  gl_FragColor = vec4(clamp(color, 0.0, 1.0), texel.a);
}
`;
