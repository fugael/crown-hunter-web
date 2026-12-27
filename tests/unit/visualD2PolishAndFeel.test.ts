import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type ArenaSnapshot,
  createArenaSimulation,
} from '../../src/core/ArenaSimulation';
import { DEFAULT_GRAVITY } from '../../src/core/ballistics/BallisticsEngine';
import type { ArenaHazard } from '../../src/core/combat/EnvironmentHazardSystem';
import {
  parseBowsConfig,
  parseCrowsConfig,
  parseEncountersConfig,
} from '../../src/core/schemas/gameDataSchemas';
import bowsRaw from '../../src/data/bows.json';
import crowsRaw from '../../src/data/crows.json';
import encountersRaw from '../../src/data/encounters.json';
import {
  buildHazardVisual,
  syncHazardVisualState,
} from '../../src/render/ArenaController';
import {
  PLATFORM_SEAM_FEATHER_CONFIG,
  computeNodeCrackedRockLayout,
} from '../../src/render/DioramaScene';
import {
  AIM_ARC_DURATION_SEC,
  AIM_ARC_INK_HEX,
  AIM_ARC_SAMPLE_COUNT,
  computeBallisticAimArcSamples,
  createBallisticAimArc,
} from '../../src/render/ProjectileAndParticlePool';
import { createArenaHud } from '../../src/ui/ArenaHud';
import { CAMPAIGN_MAP_NODE_POSITIONS } from '../../src/ui/CampaignMapUI';
import { setLocale } from '../../src/ui/i18n';

interface AssetManifestEntry {
  id: string;
  path: string;
  width: number;
  height: number;
  colorType: number;
  hasAlpha: boolean;
  bytes: number;
  sha256: string;
}

const ROOT_DIR = process.cwd();
const MANIFEST_PATH = path.resolve(ROOT_DIR, 'src/data/asset-manifest.json');
const ROCK_PATH = path.resolve(ROOT_DIR, 'public/assets/sprites/prop-cracked-rock.png');
const LORE_PATH = path.resolve(ROOT_DIR, 'public/assets/sprites/lore-000.png');
const DIORAMA_PATH = path.resolve(ROOT_DIR, 'src/render/DioramaScene.ts');
const POOL_PATH = path.resolve(ROOT_DIR, 'src/render/ProjectileAndParticlePool.ts');
const THEME_CSS_PATH = path.resolve(ROOT_DIR, 'src/ui/theme.css');

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodeRgbaPng(buf: Buffer): {
  width: number;
  height: number;
  pixels: Uint8Array;
} {
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const idat: Buffer[] = [];
  let offset = 8;
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    if (type === 'IDAT') idat.push(buf.subarray(offset + 8, offset + 8 + len));
    else if (type === 'IEND') break;
    offset += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = 4;
  const stride = width * bpp;
  const pixels = new Uint8Array(height * stride);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++] ?? 0;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const byte = raw[pos++] ?? 0;
      const a = x >= bpp ? (pixels[row + x - bpp] ?? 0) : 0;
      const b = y > 0 ? (pixels[row - stride + x] ?? 0) : 0;
      const c = y > 0 && x >= bpp ? (pixels[row - stride + x - bpp] ?? 0) : 0;
      let val = byte;
      if (filter === 1) val = (byte + a) & 0xff;
      else if (filter === 2) val = (byte + b) & 0xff;
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (byte + paeth(a, b, c)) & 0xff;
      pixels[row + x] = val;
    }
  }
  return { width, height, pixels };
}

type Listener = (event?: unknown) => void;

class FakeClassList {
  private readonly set = new Set<string>();
  add(...tokens: string[]): void {
    for (const tok of tokens) this.set.add(tok);
  }
  remove(...tokens: string[]): void {
    for (const tok of tokens) this.set.delete(tok);
  }
  toggle(token: string, force?: boolean): boolean {
    if (force === undefined) {
      if (this.set.has(token)) {
        this.set.delete(token);
        return false;
      }
      this.set.add(token);
      return true;
    }
    if (force) this.set.add(token);
    else this.set.delete(token);
    return force;
  }
  contains(token: string): boolean {
    return this.set.has(token);
  }
}

class FakeStyle {
  private readonly props = new Map<string, string>();
  display = '';
  width = '';
  left = '';
  top = '';
  background = '';
  transform = '';
  setProperty(name: string, value: string): void {
    this.props.set(name, value);
  }
  getPropertyValue(name: string): string {
    return this.props.get(name) ?? '';
  }
}

class FakeElement {
  readonly tagName: string;
  readonly classList = new FakeClassList();
  readonly style = new FakeStyle();
  readonly dataset: Record<string, string> = {};
  readonly children: FakeElement[] = [];
  readonly attrs = new Map<string, string>();
  private readonly listeners = new Map<string, Listener[]>();
  hidden = false;
  disabled = false;
  type = '';
  title = '';
  src = '';
  alt = '';
  textContent = '';

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }

  get className(): string {
    return this.attrs.get('class') ?? '';
  }
  set className(val: string) {
    this.attrs.set('class', val);
    for (const token of val.split(/\s+/)) {
      if (token) this.classList.add(token);
    }
  }

  get innerHTML(): string {
    return '';
  }
  set innerHTML(val: string) {
    if (val === '') this.children.length = 0;
  }

  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }
  appendChild(node: FakeElement): FakeElement {
    this.children.push(node);
    return node;
  }
  remove(): void {
    this.children.length = 0;
  }
  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
    if (name === 'class') {
      for (const token of value.split(/\s+/)) {
        if (token) this.classList.add(token);
      }
    }
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  addEventListener(event: string, cb: Listener): void {
    const arr = this.listeners.get(event) ?? [];
    arr.push(cb);
    this.listeners.set(event, arr);
  }
  removeEventListener(event: string, cb: Listener): void {
    const arr = this.listeners.get(event);
    if (!arr) return;
    const idx = arr.indexOf(cb);
    if (idx >= 0) arr.splice(idx, 1);
  }
}

function findByClass(root: FakeElement, cls: string): FakeElement[] {
  const out: FakeElement[] = [];
  const walk = (node: FakeElement): void => {
    if (node.classList.contains(cls)) out.push(node);
    for (const child of node.children) walk(child);
  };
  walk(root);
  return out;
}

function makeFakeSnapshot(
  focusActive: boolean,
  outcome: ArenaSnapshot['outcome'] = 'ongoing',
): ArenaSnapshot {
  const sim = createArenaSimulation({
    seed: 1,
    bowsConfig: parseBowsConfig(bowsRaw),
    crowsConfig: parseCrowsConfig(crowsRaw),
    encounter: parseEncountersConfig(encountersRaw).encounters[0]!,
  });
  const base = sim.getSnapshot();
  return {
    ...base,
    outcome,
    focusAndParry: {
      ...base.focusAndParry,
      focusActive,
      focusRemainingSec: focusActive ? 1.5 : 2.0,
      focusRatio: focusActive ? 0.75 : 1.0,
    },
  };
}

let restoreDom: (() => void) | null = null;

afterEach(() => {
  if (restoreDom) {
    restoreDom();
    restoreDom = null;
  }
  setLocale('tr');
});

describe('PAKET D-2: Gothic art integration, seam removal, ballistic aim arc, focus vignette & map framing', () => {
  it('validates new prop-cracked-rock.png border transparency, 0% halo, low stone saturation & manifest SHA-256', () => {
    const buf = fs.readFileSync(ROCK_PATH);
    expect(buf.length).toBeLessThan(Math.floor(1.2 * 1024 * 1024));
    const { width, height, pixels } = decodeRgbaPng(buf);
    expect(Math.max(width, height)).toBeLessThanOrEqual(1024);

    const alphaAt = (x: number, y: number) => pixels[(y * width + x) * 4 + 3] ?? 0;
    expect(alphaAt(0, 0)).toBe(0);
    expect(alphaAt(width - 1, 0)).toBe(0);
    expect(alphaAt(0, height - 1)).toBe(0);
    expect(alphaAt(width - 1, height - 1)).toBe(0);

    let borderTotal = 0;
    let borderTransparent = 0;
    for (let x = 0; x < width; x++) {
      borderTotal += 2;
      if (alphaAt(x, 0) === 0) borderTransparent += 1;
      if (alphaAt(x, height - 1) === 0) borderTransparent += 1;
    }
    for (let y = 0; y < height; y++) {
      borderTotal += 2;
      if (alphaAt(0, y) === 0) borderTransparent += 1;
      if (alphaAt(width - 1, y) === 0) borderTransparent += 1;
    }
    expect(borderTransparent / borderTotal).toBeGreaterThanOrEqual(0.95);

    let haloCount = 0;
    let dirtyZero = 0;
    let satSum = 0;
    let opaqueCount = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i] ?? 0;
      const g = pixels[i + 1] ?? 0;
      const b = pixels[i + 2] ?? 0;
      const a = pixels[i + 3] ?? 0;
      if (a > 10 && a < 200 && Math.min(r, g, b) > 220) haloCount += 1;
      if (a === 0 && (r !== 0 || g !== 0 || b !== 0)) dirtyZero += 1;
      if (a > 200) {
        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        satSum += mx > 0 ? (mx - mn) / mx : 0;
        opaqueCount += 1;
      }
    }
    expect(haloCount).toBe(0);
    expect(dirtyZero).toBe(0);
    expect(opaqueCount).toBeGreaterThan(10000);
    expect(satSum / opaqueCount).toBeLessThan(0.18);

    const manifest = JSON.parse(
      fs.readFileSync(MANIFEST_PATH, 'utf8'),
    ) as AssetManifestEntry[];
    const entry = manifest.find((m) => m.id === 'prop-cracked-rock')!;
    expect(entry.width).toBe(width);
    expect(entry.height).toBe(height);
    expect(entry.bytes).toBe(buf.length);
    expect(entry.sha256).toBe(
      crypto.createHash('sha256').update(buf).digest('hex'),
    );
  });

  it('validates new widescreen 16:9 lore-000.png (< 1.5 MB) and manifest SHA-256', () => {
    expect(fs.existsSync(LORE_PATH)).toBe(true);
    const buf = fs.readFileSync(LORE_PATH);
    expect(buf.length).toBeLessThan(Math.floor(1.5 * 1024 * 1024));
    expect(
      buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toBe(true);

    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    expect(Math.max(width, height)).toBeLessThanOrEqual(1600);
    expect(width / height).toBeCloseTo(16 / 9, 2);

    const manifest = JSON.parse(
      fs.readFileSync(MANIFEST_PATH, 'utf8'),
    ) as AssetManifestEntry[];
    const entry = manifest.find((m) => m.id === 'lore-000')!;
    expect(entry.width).toBe(width);
    expect(entry.height).toBe(height);
    expect(entry.bytes).toBe(buf.length);
    expect(entry.sha256).toBe(
      crypto.createHash('sha256').update(buf).digest('hex'),
    );

    const css = fs.readFileSync(THEME_CSS_PATH, 'utf8');
    expect(css).toMatch(/\.ch-outcome-art\s*\{[^}]*aspect-ratio:\s*16\s*\/\s*9/);
  });

  it('anchors Node 3 cracked rock to its cliff wall buttress and feathers all platform/rock seam edges', () => {
    const normalLayout = computeNodeCrackedRockLayout(false);
    const node3Layout = computeNodeCrackedRockLayout(true);
    expect(normalLayout.hazardX).toBe(4.2);
    expect(normalLayout.anchorScaleX).toBe(1);
    expect(node3Layout.hazardX).toBe(-4.2);
    expect(node3Layout.anchorScaleX).toBe(-1);
    expect(node3Layout.wallExtensionOffsetX).toBeLessThan(0);

    const hazard: ArenaHazard = {
      id: 7,
      kind: 'cracked_rock',
      x: node3Layout.hazardX,
      y: node3Layout.hazardY,
      hitRadius: 0.85,
      triggered: false,
    };
    const visual = buildHazardVisual(hazard, { crackedRockTexture: null });
    syncHazardVisualState(visual, hazard, 0, 0, true, 0);
    expect(visual.group.position.x).toBe(-4.2);
    expect(visual.propMesh.scale.x).toBe(-1);
    expect(visual.cliffButtressMesh).toBeDefined();
    expect(visual.cliffButtressMesh!.position.x).toBeCloseTo(
      node3Layout.wallExtensionOffsetX,
      4,
    );
    expect(visual.cliffButtressMesh!.material.opacity).toBeGreaterThan(0.5);

    for (const geo of visual.geometries) geo.dispose();
    for (const mat of visual.materials) mat.dispose();
    for (const tex of visual.ownedTextures) tex.dispose();

    expect(PLATFORM_SEAM_FEATHER_CONFIG.rocksTopFadeStart).toBeLessThan(
      PLATFORM_SEAM_FEATHER_CONFIG.rocksTopFadeEnd,
    );
    expect(PLATFORM_SEAM_FEATHER_CONFIG.platformBottomFadeEnd).toBeGreaterThan(0.1);
    const dioramaSrc = fs.readFileSync(DIORAMA_PATH, 'utf8');
    expect(dioramaSrc).toContain('chPlatEdgeY');
    expect(dioramaSrc).toContain('chRockTop');
    expect(dioramaSrc).toContain('chRockLeft');
    expect(dioramaSrc).toContain('chRockRight');
  });

  it('computes a gravity-curved short ink ballistic aim arc (#0E0E10, 0.30–0.42s) with zero-GC updates', () => {
    expect(AIM_ARC_DURATION_SEC).toBeGreaterThanOrEqual(0.3);
    expect(AIM_ARC_DURATION_SEC).toBeLessThanOrEqual(0.42);
    expect(AIM_ARC_INK_HEX).toBe(0x0e0e10);

    const xs = new Float32Array(AIM_ARC_SAMPLE_COUNT);
    const ys = new Float32Array(AIM_ARC_SAMPLE_COUNT);
    const angles = new Float32Array(AIM_ARC_SAMPLE_COUNT);
    const angleRad = 0.25;
    const speed = 21.5;

    const count = computeBallisticAimArcSamples(
      0,
      2,
      angleRad,
      speed,
      0,
      1,
      DEFAULT_GRAVITY,
      xs,
      ys,
      angles,
    );
    expect(count).toBe(AIM_ARC_SAMPLE_COUNT);

    // Every sample drops strictly below the straight-line ray due to gravity
    const lastIdx = count - 1;
    const straightY = 2 + Math.tan(angleRad) * xs[lastIdx]!;
    expect(ys[lastIdx]!).toBeLessThan(straightY - 0.15);
    expect(angles[lastIdx]!).toBeLessThan(angleRad);

    const parent = new THREE.Group();
    const arc = createBallisticAimArc(parent);
    expect(arc.getDashCount()).toBe(AIM_ARC_SAMPLE_COUNT);
    expect(arc.getVisibleCount()).toBe(0);
    arc.update(0, 2, angleRad, speed, 2, 1, DEFAULT_GRAVITY, 0.85);
    expect(arc.getVisibleCount()).toBe(AIM_ARC_SAMPLE_COUNT);
    arc.hide();
    expect(arc.getVisibleCount()).toBe(0);
    arc.dispose();

    const poolSrc = fs.readFileSync(POOL_PATH, 'utf8');
    const fnStart = poolSrc.indexOf('export function createBallisticAimArc');
    const bodyStart = poolSrc.indexOf('const update =', fnStart);
    const bodyEnd = poolSrc.indexOf('const dispose =', bodyStart);
    const updateBody = poolSrc.slice(bodyStart, bodyEnd);
    expect(updateBody).not.toContain('new THREE.');
    expect(updateBody).not.toContain('new Float32Array');
    expect(updateBody).not.toContain('new Array');
  });

  it('toggles ArenaHud Focus vignette cleanly across active, inactive, and ended states', () => {
    const prevDoc = (globalThis as Record<string, unknown>).document;
    const prevWin = (globalThis as Record<string, unknown>).window;
    const container = new FakeElement('div');
    Object.defineProperty(globalThis, 'document', {
      value: {
        createElement: (tag: string) => new FakeElement(tag),
        createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
        body: container,
      },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: { innerWidth: 1280, innerHeight: 720 },
      configurable: true,
    });
    restoreDom = () => {
      Object.defineProperty(globalThis, 'document', { value: prevDoc, configurable: true });
      Object.defineProperty(globalThis, 'window', { value: prevWin, configurable: true });
    };

    const hud = createArenaHud(container as unknown as HTMLElement);
    const vignette = findByClass(container, 'ch-focus-vignette')[0]!;
    expect(vignette).toBeDefined();
    expect(vignette.classList.contains('ch-focus-vignette--active')).toBe(false);

    hud.update(makeFakeSnapshot(true, 'ongoing'));
    expect(vignette.classList.contains('ch-focus-vignette--active')).toBe(true);

    hud.update(makeFakeSnapshot(false, 'ongoing'));
    expect(vignette.classList.contains('ch-focus-vignette--active')).toBe(false);

    hud.update(makeFakeSnapshot(true, 'victory'));
    expect(vignette.classList.contains('ch-focus-vignette--active')).toBe(false);

    const css = fs.readFileSync(THEME_CSS_PATH, 'utf8');
    const vStart = css.indexOf('.ch-focus-vignette {');
    const vBlock = css.slice(vStart, css.indexOf('}', vStart) + 1);
    expect(vBlock).toContain('pointer-events: none');
    expect(vBlock).toContain('transition: opacity');

    hud.dispose();
  });

  it('keeps all 12 Campaign Map nodes inside the painted Ashvalley map bounds (no right-side void)', () => {
    for (let nodeId = 1; nodeId <= 12; nodeId++) {
      const pos = CAMPAIGN_MAP_NODE_POSITIONS[nodeId];
      expect(pos, `Missing position for node ${nodeId}`).toBeDefined();
      expect(pos!.x, `node ${nodeId} x too far left`).toBeGreaterThanOrEqual(16);
      expect(pos!.x, `node ${nodeId} x floating past painted right edge`).toBeLessThanOrEqual(78);
      expect(pos!.y, `node ${nodeId} y too high`).toBeGreaterThanOrEqual(14);
      expect(pos!.y, `node ${nodeId} y too low`).toBeLessThanOrEqual(88);
    }

    const css = fs.readFileSync(THEME_CSS_PATH, 'utf8');
    expect(css).toMatch(/\.ch-map-stage\s*\{[^}]*aspect-ratio:\s*16\s*\/\s*9/);
  });
});
