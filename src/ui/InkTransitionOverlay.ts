export type InkTransitionKind = 'retry' | 'screen' | 'arena';

export interface InkTransitionSpec {
  readonly kind: InkTransitionKind;
  readonly closeMs: number;
  readonly minHoldMs: number;
  readonly openMs: number;
  readonly showBanner: boolean;
  readonly reducedMotion: boolean;
}

export interface InkTransitionRequest {
  readonly kind: InkTransitionKind;
  readonly title?: string;
  readonly subtitle?: string;
  readonly whisper?: string;
  readonly onMidpoint: () => void | Promise<void>;
}

export interface InkTransitionOverlay {
  runTransition(request: InkTransitionRequest): Promise<void>;
  isTransitioning(): boolean;
  dispose(): void;
}

const DEFAULT_MAP_WIDTH = 320;
const DEFAULT_MAP_HEIGHT = 180;

// Little-endian ABGR32 packing for #0E0E10 (Ink Black)
const INK_R = 0x0e;
const INK_G = 0x0e;
const INK_B = 0x10;
const INK_BLACK_ABGR32 = (0xff << 24) | (INK_B << 16) | (INK_G << 8) | INK_R;

// Subtle wet old-gold (#C9A45C) edge glint blended into ink bleed boundary
const GOLD_R = 0xc9;
const GOLD_G = 0xa4;
const GOLD_B = 0x5c;

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Pure transition timing & banner profile resolver (headless-testable). */
export function resolveTransitionSpec(
  kind: InkTransitionKind,
  reducedMotion: boolean,
): InkTransitionSpec {
  if (reducedMotion) {
    if (kind === 'retry') {
      return {
        kind,
        closeMs: 55,
        minHoldMs: 0,
        openMs: 55,
        showBanner: false,
        reducedMotion: true,
      };
    }
    return {
      kind,
      closeMs: 60,
      minHoldMs: 0,
      openMs: 60,
      showBanner: false,
      reducedMotion: true,
    };
  }

  switch (kind) {
    case 'retry':
      return {
        kind,
        closeMs: 90,
        minHoldMs: 0,
        openMs: 90,
        showBanner: false,
        reducedMotion: false,
      };
    case 'screen':
      return {
        kind,
        closeMs: 170,
        minHoldMs: 0,
        openMs: 170,
        showBanner: false,
        reducedMotion: false,
      };
    case 'arena':
      return {
        kind,
        closeMs: 220,
        minHoldMs: 360,
        openMs: 220,
        showBanner: true,
        reducedMotion: false,
      };
  }
}

function fract(x: number): number {
  return x - Math.floor(x);
}

// Sine-free deterministic hash (consistent across JS engines & GPUs)
function hash2(x: number, y: number): number {
  let px = fract(x * 0.1031);
  let py = fract(y * 0.1031);
  let pz = fract(x * 0.1031);
  const d = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
  px += d;
  py += d;
  pz += d;
  return fract((px + py) * pz);
}

function valueNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);

  const ab = a + (b - a) * ux;
  const cd = c + (d - c) * ux;
  return ab + (cd - ab) * uy;
}

function fbm2(x: number, y: number): number {
  return 0.64 * valueNoise2(x, y) + 0.36 * valueNoise2(x * 2.09 + 11.7, y * 2.09 + 5.3);
}

/**
 * Generates a normalized `[0.0, 1.0]` deterministic ink-bleed heightmap combining
 * sine-free 2-octave blotch noise, asymmetric edge-inward radial flow, and paper fiber.
 */
export function buildInkHeightmap(
  width: number = DEFAULT_MAP_WIDTH,
  height: number = DEFAULT_MAP_HEIGHT,
): Float32Array {
  const w = Math.max(2, Math.floor(width));
  const h = Math.max(2, Math.floor(height));
  const map = new Float32Array(w * h);

  let minVal = Number.POSITIVE_INFINITY;
  let maxVal = Number.NEGATIVE_INFINITY;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const dy = (v - 0.48) * 1.15;
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1);
      const dx = (u - 0.52) * 1.32;
      const dist = Math.hypot(dx, dy);

      // Asymmetric ink drop spilling inward from outer borders with organic blotches
      const edgeBias = 1.0 - Math.min(1.0, dist * 0.92);
      const blotch = fbm2(u * 5.2 + 2.1, v * 3.8 + 1.4);
      const fiber = valueNoise2(u * 58.0, v * 12.0) * 0.14;
      const val = edgeBias * 0.48 + blotch * 0.52 + fiber;

      map[y * w + x] = val;
      if (val < minVal) minVal = val;
      if (val > maxVal) maxVal = val;
    }
  }

  const span = maxVal - minVal;
  if (span > 1e-6) {
    const invSpan = 1.0 / span;
    for (let i = 0; i < map.length; i++) {
      const norm = (map[i]! - minVal) * invSpan;
      map[i] = norm < 0 ? 0 : norm > 1 ? 1 : norm;
    }
  } else {
    map.fill(0.5);
  }
  return map;
}

/**
 * Zero-allocation ink-bleed rasterizer writing straight into a pre-allocated Uint32Array.
 * - `progress <= 0`: 100% transparent (`alpha = 0`)
 * - `progress >= 1`: 100% opaque Ink Black (`#0E0E10`, `alpha = 255`)
 */
export function rasterizeInkFrame(
  heightmap: Float32Array,
  outPixels32: Uint32Array,
  progress: number,
  mode: 'close' | 'open',
): void {
  const count = Math.min(heightmap.length, outPixels32.length);
  if (count === 0) return;

  const p = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
  if (p <= 0) {
    outPixels32.fill(0, 0, count);
    return;
  }
  if (p >= 1) {
    outPixels32.fill(INK_BLACK_ABGR32, 0, count);
    return;
  }

  const feather = 0.085;
  const threshold = p * (1.0 + feather * 2.0) - feather;
  const invBand = 1.0 / (feather * 2.0);
  const invertMap = mode === 'open';

  for (let i = 0; i < count; i++) {
    const rawH = heightmap[i]!;
    const h = invertMap ? 1.0 - rawH : rawH;
    const tRaw = (threshold - h + feather) * invBand;

    if (tRaw <= 0) {
      outPixels32[i] = 0;
      continue;
    }
    if (tRaw >= 1) {
      outPixels32[i] = INK_BLACK_ABGR32;
      continue;
    }

    const s = tRaw * tRaw * (3.0 - 2.0 * tRaw);
    const alpha = Math.round(s * 255);
    // Thin wet-ink old-gold glint concentrated along the advancing rim
    const rim = s * (1.0 - s) * 4.0 * 0.28;
    const r = Math.round(INK_R + (GOLD_R - INK_R) * rim);
    const g = Math.round(INK_G + (GOLD_G - INK_G) * rim);
    const b = Math.round(INK_B + (GOLD_B - INK_B) * rim);
    outPixels32[i] = (alpha << 24) | (b << 16) | (g << 8) | r;
  }
}

function createIronSealSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'ch-ink-seal');
  svg.setAttribute('viewBox', '0 0 96 96');
  svg.setAttribute('aria-hidden', 'true');

  const outerRing = document.createElementNS(SVG_NS, 'circle');
  outerRing.setAttribute('class', 'ch-ink-seal-ring-outer');
  outerRing.setAttribute('cx', '48');
  outerRing.setAttribute('cy', '48');
  outerRing.setAttribute('r', '40');
  outerRing.setAttribute('fill', 'none');
  outerRing.setAttribute('stroke', '#C9A45C');
  outerRing.setAttribute('stroke-width', '2');
  outerRing.setAttribute('stroke-dasharray', '10 4 3 4');

  const innerRing = document.createElementNS(SVG_NS, 'circle');
  innerRing.setAttribute('cx', '48');
  innerRing.setAttribute('cy', '48');
  innerRing.setAttribute('r', '28');
  innerRing.setAttribute('fill', 'none');
  innerRing.setAttribute('stroke', '#F2EFE9');
  innerRing.setAttribute('stroke-opacity', '0.55');
  innerRing.setAttribute('stroke-width', '1.2');

  const ticks = document.createElementNS(SVG_NS, 'path');
  ticks.setAttribute(
    'd',
    'M48 4 L52 16 L48 20 L44 16 Z M48 92 L52 80 L48 76 L44 80 Z M4 48 L16 52 L20 48 L16 44 Z M92 48 L80 52 L76 48 L80 44 Z',
  );
  ticks.setAttribute('fill', '#C9A45C');

  const core = document.createElementNS(SVG_NS, 'circle');
  core.setAttribute('class', 'ch-ink-seal-core');
  core.setAttribute('cx', '48');
  core.setAttribute('cy', '48');
  core.setAttribute('r', '5');
  core.setAttribute('fill', '#F2EFE9');

  svg.append(outerRing, innerRing, ticks, core);
  return svg;
}

function prefersReducedMotionNow(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Zero-GC organic Canvas2D ink-bleed screen transition & Iron-Seal chapter card.
 * Safely degrades to direct midpoint execution in headless/Node environments.
 */
export function createInkTransitionOverlay(
  container?: HTMLElement | null,
): InkTransitionOverlay {
  const canAnimateDom =
    Boolean(container) &&
    typeof document !== 'undefined' &&
    typeof window !== 'undefined' &&
    typeof window.requestAnimationFrame === 'function';

  let transitioning = false;
  let disposed = false;
  let activeRafId = 0;
  let activeTimerId: ReturnType<typeof setTimeout> | null = null;

  const cancelPending = (): void => {
    if (activeRafId !== 0 && typeof window !== 'undefined') {
      window.cancelAnimationFrame(activeRafId);
      activeRafId = 0;
    }
    if (activeTimerId !== null) {
      clearTimeout(activeTimerId);
      activeTimerId = null;
    }
  };

  if (!canAnimateDom || !container) {
    return {
      runTransition: async (request: InkTransitionRequest): Promise<void> => {
        if (disposed || transitioning) return;
        transitioning = true;
        try {
          await request.onMidpoint();
        } finally {
          transitioning = false;
        }
      },
      isTransitioning: () => transitioning,
      dispose: () => {
        disposed = true;
        transitioning = false;
      },
    };
  }

  const root = document.createElement('div');
  root.className = 'ch-ink-transition';
  root.setAttribute('aria-hidden', 'true');
  root.hidden = true;

  const canvas = document.createElement('canvas');
  canvas.className = 'ch-ink-transition-canvas';
  canvas.width = DEFAULT_MAP_WIDTH;
  canvas.height = DEFAULT_MAP_HEIGHT;

  const ctx = canvas.getContext('2d');
  const heightmap = buildInkHeightmap(DEFAULT_MAP_WIDTH, DEFAULT_MAP_HEIGHT);
  const imageData = ctx
    ? ctx.createImageData(DEFAULT_MAP_WIDTH, DEFAULT_MAP_HEIGHT)
    : null;
  const pixelBuffer32 = imageData
    ? new Uint32Array(imageData.data.buffer)
    : null;

  const banner = document.createElement('div');
  banner.className = 'ch-ink-transition-banner';
  banner.setAttribute('aria-hidden', 'true');
  banner.hidden = true;

  const sealSvg = createIronSealSvg();
  const titleEl = document.createElement('div');
  titleEl.className = 'ch-ink-transition-title';
  const subtitleEl = document.createElement('div');
  subtitleEl.className = 'ch-ink-transition-subtitle';
  const whisperEl = document.createElement('p');
  whisperEl.className = 'ch-ink-transition-whisper';

  banner.append(sealSvg, titleEl, subtitleEl, whisperEl);
  root.append(canvas, banner);
  container.append(root);

  const drawFrame = (progress: number, mode: 'close' | 'open'): void => {
    if (!ctx || !imageData || !pixelBuffer32) {
      root.style.opacity = Math.max(0, Math.min(1, progress)).toFixed(3);
      return;
    }
    rasterizeInkFrame(heightmap, pixelBuffer32, progress, mode);
    ctx.putImageData(imageData, 0, 0);
  };

  const animatePhase = (
    durationMs: number,
    onTick: (t: number) => void,
  ): Promise<void> =>
    new Promise((resolve) => {
      if (disposed || durationMs <= 0) {
        onTick(1);
        resolve();
        return;
      }
      const startMs =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        cancelPending();
        if (!disposed) onTick(1);
        resolve();
      };

      const step = (nowMs: number): void => {
        if (disposed || settled) {
          finish();
          return;
        }
        const elapsed = Math.max(0, nowMs - startMs);
        const t = Math.min(1, elapsed / durationMs);
        onTick(t);
        if (t >= 1) {
          finish();
          return;
        }
        activeRafId = window.requestAnimationFrame(step);
      };

      // Safety timer prevents stuck black screen if rAF is throttled in background tabs
      activeTimerId = setTimeout(finish, durationMs + 140);
      activeRafId = window.requestAnimationFrame(step);
    });

  const waitHold = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      if (disposed || ms <= 0) {
        resolve();
        return;
      }
      activeTimerId = setTimeout(() => {
        activeTimerId = null;
        resolve();
      }, ms);
    });

  const hideOverlay = (): void => {
    banner.hidden = true;
    banner.setAttribute('aria-hidden', 'true');
    root.hidden = true;
    root.classList.remove('ch-ink-transition--reduced');
    root.style.opacity = '';
    root.setAttribute('aria-hidden', 'true');
  };

  const runTransition = async (
    request: InkTransitionRequest,
  ): Promise<void> => {
    if (disposed || transitioning) return;
    transitioning = true;

    const reduced = prefersReducedMotionNow();
    const spec = resolveTransitionSpec(request.kind, reduced);

    root.hidden = false;
    root.setAttribute('aria-hidden', 'false');
    root.classList.toggle('ch-ink-transition--reduced', reduced);
    root.style.opacity = reduced ? '0' : '1';

    if (spec.showBanner) {
      titleEl.textContent = request.title ?? '';
      subtitleEl.textContent = request.subtitle ?? '';
      whisperEl.textContent = request.whisper ?? '';
      banner.hidden = false;
      banner.setAttribute('aria-hidden', 'false');
    } else {
      banner.hidden = true;
      banner.setAttribute('aria-hidden', 'true');
    }

    let hasMidpointError = false;
    let midpointError: unknown = null;
    const holdStartMs =
      typeof performance !== 'undefined' ? performance.now() : Date.now();

    try {
      await animatePhase(spec.closeMs, (t) => {
        if (reduced) {
          root.style.opacity = t.toFixed(3);
        } else {
          drawFrame(t, 'close');
        }
      });

      await request.onMidpoint();
    } catch (err) {
      hasMidpointError = true;
      midpointError = err;
    } finally {
      try {
        if (!disposed) {
          if (!hasMidpointError && spec.minHoldMs > 0) {
            const nowMs =
              typeof performance !== 'undefined'
                ? performance.now()
                : Date.now();
            const remainingHold = Math.max(
              0,
              spec.minHoldMs - (nowMs - holdStartMs - spec.closeMs),
            );
            await waitHold(remainingHold);
          }

          if (!disposed) {
            banner.hidden = true;
            banner.setAttribute('aria-hidden', 'true');
            await animatePhase(spec.openMs, (t) => {
              const rev = 1.0 - t;
              if (reduced) {
                root.style.opacity = rev.toFixed(3);
              } else {
                drawFrame(rev, 'open');
              }
            });
          }
        }
      } finally {
        if (!disposed) {
          hideOverlay();
        }
        cancelPending();
        transitioning = false;
      }
    }

    if (hasMidpointError) {
      throw midpointError;
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    cancelPending();
    transitioning = false;
    root.remove();
  };

  return {
    runTransition,
    isTransitioning: () => transitioning,
    dispose,
  };
}
