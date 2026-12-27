import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import c01Raw from '../../src/data/cutscenes/c01_opening.json';
import enLocale from '../../src/data/locales/en.json';
import trLocale from '../../src/data/locales/tr.json';
import {
  CINEMATIC_OPENING_DURATION_SEC,
  computeCinematicBeatTimeline,
  createCinematicStage,
} from '../../src/render/CinematicStage';
import {
  createCutsceneDirector,
  extractCutsceneMediaOptions,
  resolveCutsceneRenderMode,
} from '../../src/render/CutsceneDirector';

const ROOT_DIR = process.cwd();
const DEPTH_PATH = path.resolve(ROOT_DIR, 'public/assets/sprites/lore-000-depth.png');
const MANIFEST_PATH = path.resolve(ROOT_DIR, 'src/data/asset-manifest.json');

interface ManifestEntry {
  id: string;
  path: string;
  width: number;
  height: number;
  colorType: number;
  hasAlpha: boolean;
  bytes: number;
  sha256: string;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodeGrayscalePng(buf: Buffer): { width: number; height: number; pixels: Uint8Array } {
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
  const pixels = new Uint8Array(width * height);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++] ?? 0;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const byte = raw[pos++] ?? 0;
      const a = x >= 1 ? (pixels[row + x - 1] ?? 0) : 0;
      const b = y > 0 ? (pixels[row - width + x] ?? 0) : 0;
      const c = y > 0 && x >= 1 ? (pixels[row - width + x - 1] ?? 0) : 0;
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

describe('PAKET SİNEMATİK-1: 2.5D depth-parallax opening stage & hybrid video hook', () => {
  it('validates lore-000-depth.png exists, stays < 150 KB, has strong near/far contrast, and matches manifest SHA-256', () => {
    expect(fs.existsSync(DEPTH_PATH)).toBe(true);
    const buf = fs.readFileSync(DEPTH_PATH);
    expect(buf.length).toBeGreaterThan(2 * 1024);
    expect(buf.length).toBeLessThan(150 * 1024);

    const decoded = decodeGrayscalePng(buf);
    expect(decoded.width).toBe(800);
    expect(decoded.height).toBe(450);

    let minVal = 255;
    let maxVal = 0;
    for (let i = 0; i < decoded.pixels.length; i++) {
      const v = decoded.pixels[i] ?? 0;
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
    }
    expect(minVal / 255).toBeLessThanOrEqual(0.2);
    expect(maxVal / 255).toBeGreaterThanOrEqual(0.85);
    expect((maxVal - minVal) / 255).toBeGreaterThanOrEqual(0.75);

    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as ManifestEntry[];
    const entry = manifest.find((m) => m.id === 'lore-000-depth');
    expect(entry).toBeDefined();
    expect(entry!.path).toBe('/assets/sprites/lore-000-depth.png');
    expect(entry!.bytes).toBe(buf.length);
    expect(entry!.sha256).toBe(crypto.createHash('sha256').update(buf).digest('hex'));
  });

  it('progresses deterministically across all 4 storyboard beats with correct cues and TR/EN subtitle keys', () => {
    const tr = trLocale as Record<string, string>;
    const en = enLocale as Record<string, string>;

    const b1Start = computeCinematicBeatTimeline(0.0);
    const b1Mid = computeCinematicBeatTimeline(3.2);
    const b2Slash = computeCinematicBeatTimeline(7.9);
    const b2Decree = computeCinematicBeatTimeline(12.0);
    const b3Crows = computeCinematicBeatTimeline(20.0);
    const b4Close = computeCinematicBeatTimeline(27.5);

    expect(b1Start.beat).toBe(1);
    expect(b1Start.reveal).toBeCloseTo(0, 4);
    expect(b1Start.audioCue).toBe('beat1_charcoal');
    expect(b1Mid.reveal).toBeGreaterThan(0.5);

    expect(b2Slash.beat).toBe(2);
    expect(b2Slash.maskSlashProgress).toBeGreaterThan(0.2);
    expect(b2Slash.audioCue).toBe('beat2_awake');
    expect(b2Decree.decreeGlow).toBeGreaterThan(0.9);
    expect(b2Decree.subtitleKey).toBe('c01.decree');

    expect(b3Crows.beat).toBe(3);
    expect(b3Crows.crowProgress).toBeGreaterThan(0.2);
    expect(b3Crows.crowProgress).toBeLessThan(0.95);
    expect(b3Crows.camOffsetX).toBeGreaterThan(b2Decree.camOffsetX);
    expect(b3Crows.audioCue).toBe('beat3_crows');

    expect(b4Close.beat).toBe(4);
    expect(b4Close.reveal).toBeLessThan(0.25);
    expect(b4Close.audioCue).toBe('beat4_bowstring');

    for (const s of [b1Start, b2Decree, b3Crows, b4Close]) {
      expect(tr[s.subtitleKey], `Missing tr key ${s.subtitleKey}`).toBeTruthy();
      expect(en[s.subtitleKey], `Missing en key ${s.subtitleKey}`).toBeTruthy();
    }
    expect(tr['cutscene.quickSkip']).toBeTruthy();
    expect(en['cutscene.quickSkip']).toBeTruthy();
    expect(tr['cutscene.decreeSeal']).toBeTruthy();
    expect(en['cutscene.decreeSeal']).toBeTruthy();
    expect(CINEMATIC_OPENING_DURATION_SEC).toBe(28.0);
  });

  it('supports instant single-press [Space / Esc] skip and leaks zero audio/stage/DOM resources on dispose', () => {
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    const makeEl = (tag: string): Record<string, unknown> => {
      const children: Record<string, unknown>[] = [];
      const classSet = new Set<string>();
      const el: Record<string, unknown> = {
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        hidden: false,
        style: {},
        clientWidth: 1280,
        clientHeight: 720,
        children,
        classList: {
          toggle: (c: string, on?: boolean) => {
            if (on === undefined ? !classSet.has(c) : on) classSet.add(c);
            else classSet.delete(c);
          },
          remove: (c: string) => classSet.delete(c),
        },
        appendChild: (child: Record<string, unknown>) => {
          children.push(child);
          child['parentElement'] = el;
          return child;
        },
        append: (...items: Record<string, unknown>[]) => {
          for (const it of items) {
            children.push(it);
            it['parentElement'] = el;
          }
        },
        replaceChildren: () => {
          children.length = 0;
        },
        setAttribute: () => undefined,
        removeAttribute: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        querySelector: (sel: string): Record<string, unknown> | null => {
          const want = sel.toUpperCase();
          for (const ch of children) {
            if (ch['tagName'] === want) return ch;
            const nested = (ch['querySelector'] as (s: string) => Record<string, unknown> | null)(sel);
            if (nested) return nested;
          }
          return null;
        },
        get childElementCount() {
          return children.length;
        },
        remove: () => {
          const p = el['parentElement'] as { children: Record<string, unknown>[] } | undefined;
          if (p) {
            const idx = p.children.indexOf(el);
            if (idx >= 0) p.children.splice(idx, 1);
          }
        },
      };
      return el;
    };

    const g = globalThis as unknown as Record<string, unknown>;
    const prevDoc = g['document'];
    const prevWin = g['window'];
    g['document'] = {
      createElement: (t: string) => makeEl(t),
      createElementNS: (_ns: string, t: string) => makeEl(t),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    g['window'] = {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 1,
      addEventListener: (ev: string, fn: (e: unknown) => void) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: (e: unknown) => void) => {
        listeners.get(ev)?.delete(fn);
      },
    };

    const fireKey = (code: string) => {
      const ev = { code, preventDefault: () => undefined };
      for (const fn of [...(listeners.get('keydown') ?? [])]) fn(ev);
    };

    try {
      const container = makeEl('div') as unknown as HTMLElement;
      const director = createCutsceneDirector(container);
      const cues: string[] = [];
      let audioCancelled = 0;
      let finished: { skipped: boolean; handoffNodeId: number | null }[] = [];

      director.play(c01Raw, {
        onCinematicCue: (cue) => cues.push(cue),
        onCancelAudio: () => {
          audioCancelled += 1;
        },
        onFinish: (res) => {
          finished.push({ skipped: res.skipped, handoffNodeId: res.handoffNodeId });
        },
      });

      expect(director.isPlaying()).toBe(true);
      expect(director.getRenderMode()).toBe('stage_25d');
      expect(cues).toEqual(['beat1_charcoal']);

      // Instant Escape skip (single press, zero hold delay)
      fireKey('Escape');
      expect(director.isPlaying()).toBe(false);
      expect(audioCancelled).toBe(1);
      expect(finished).toEqual([{ skipped: true, handoffNodeId: 1 }]);

      // Restart and skip via Space
      finished = [];
      director.play(c01Raw, {
        onCancelAudio: () => {
          audioCancelled += 1;
        },
        onFinish: (res) => {
          finished.push({ skipped: res.skipped, handoffNodeId: res.handoffNodeId });
        },
      });
      fireKey('Space');
      expect(director.isPlaying()).toBe(false);
      expect(finished).toEqual([{ skipped: true, handoffNodeId: 1 }]);

      // Double dispose is safe, removes root overlay & detaches all window listeners
      director.dispose();
      director.dispose();
      expect((container as unknown as { childElementCount: number }).childElementCount).toBe(0);
      expect(listeners.get('keydown')?.size ?? 0).toBe(0);
    } finally {
      g['document'] = prevDoc;
      g['window'] = prevWin;
    }
  });

  it('selects hybrid <video> mode when defined and falls back cleanly to stage_25d when missing or errored', () => {
    const withVideo = extractCutsceneMediaOptions({
      ...c01Raw,
      video: {
        webm: '/assets/video/opening.webm',
        poster: '/assets/sprites/lore-000.png',
      },
    });
    expect(resolveCutsceneRenderMode(withVideo, false)).toBe('video');
    expect(resolveCutsceneRenderMode(withVideo, true)).toBe('stage_25d');

    const withoutVideo = extractCutsceneMediaOptions(c01Raw);
    expect(resolveCutsceneRenderMode(withoutVideo, false)).toBe('stage_25d');

    // Runtime <video> error event triggers immediate clean fallback to stage_25d
    let capturedVideo: Record<string, unknown> | null = null;
    const makeEl = (tag: string): Record<string, unknown> => {
      const children: Record<string, unknown>[] = [];
      const classSet = new Set<string>();
      const el: Record<string, unknown> = {
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        hidden: false,
        style: {},
        clientWidth: 1280,
        clientHeight: 720,
        currentTime: 0,
        muted: false,
        children,
        classList: {
          toggle: (c: string, on?: boolean) => {
            if (on === undefined ? !classSet.has(c) : on) classSet.add(c);
            else classSet.delete(c);
          },
          remove: (c: string) => classSet.delete(c),
        },
        appendChild: (child: Record<string, unknown>) => {
          children.push(child);
          child['parentElement'] = el;
          return child;
        },
        append: (...items: Record<string, unknown>[]) => {
          for (const it of items) {
            children.push(it);
            it['parentElement'] = el;
          }
        },
        replaceChildren: () => {
          children.length = 0;
        },
        setAttribute: () => undefined,
        removeAttribute: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        play: () => Promise.resolve(),
        pause: () => undefined,
        load: () => undefined,
        remove: () => {
          const p = el['parentElement'] as { children: Record<string, unknown>[] } | undefined;
          if (p) {
            const idx = p.children.indexOf(el);
            if (idx >= 0) p.children.splice(idx, 1);
          }
        },
      };
      if (tag === 'video') capturedVideo = el;
      return el;
    };

    const g = globalThis as unknown as Record<string, unknown>;
    const prevDoc = g['document'];
    const prevWin = g['window'];
    g['document'] = {
      createElement: (t: string) => makeEl(t),
      createElementNS: (_ns: string, t: string) => makeEl(t),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    g['window'] = {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 1,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };

    try {
      const container = makeEl('div') as unknown as HTMLElement;
      const director = createCutsceneDirector(container);
      director.play({
        ...c01Raw,
        video: {
          webm: '/assets/video/missing.webm',
          poster: '/assets/sprites/lore-000.png',
        },
      });
      expect(director.getRenderMode()).toBe('video');
      expect(capturedVideo).not.toBeNull();
      const onError = capturedVideo!['onerror'] as (() => void) | null;
      expect(typeof onError).toBe('function');
      onError!();
      expect(director.getRenderMode()).toBe('stage_25d');
      director.dispose();
    } finally {
      g['document'] = prevDoc;
      g['window'] = prevWin;
    }
  });

  it('runs 300 consecutive CinematicStage update() ticks zero-GC/NaN-free and respects prefers-reduced-motion', () => {
    const stage = createCinematicStage(null, { reducedMotion: false });
    const stageReduced = createCinematicStage(null, { reducedMotion: true });

    for (let i = 0; i < 300; i++) {
      const s = stage.update(1 / 10);
      expect(Number.isFinite(s.reveal)).toBe(true);
      expect(Number.isFinite(s.camOffsetX)).toBe(true);
      expect(Number.isFinite(s.camOffsetY)).toBe(true);
      expect(Number.isFinite(s.zoom)).toBe(true);
      expect(Number.isFinite(s.crowProgress)).toBe(true);

      const sr = stageReduced.update(1 / 10);
      expect(sr.camOffsetX).toBe(0);
      expect(sr.camOffsetY).toBe(0);
      expect(sr.shakeX).toBe(0);
      expect(sr.shakeY).toBe(0);
    }

    const stageSrc = fs.readFileSync(
      path.resolve(ROOT_DIR, 'src/render/CinematicStage.ts'),
      'utf8',
    );
    const updateStart = stageSrc.indexOf('const update = (dt: number');
    const updateEnd = stageSrc.indexOf('const dispose = (): void =>', updateStart);
    expect(stageSrc.slice(updateStart, updateEnd)).not.toContain('new THREE.');

    stage.dispose();
    stageReduced.dispose();
  });
});
