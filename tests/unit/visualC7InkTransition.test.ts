import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import enLocale from '../../src/data/locales/en.json';
import trLocale from '../../src/data/locales/tr.json';
import {
  buildInkHeightmap,
  createInkTransitionOverlay,
  rasterizeInkFrame,
  resolveTransitionSpec,
} from '../../src/ui/InkTransitionOverlay';

const ROOT_DIR = process.cwd();
const OVERLAY_SRC_PATH = path.resolve(
  ROOT_DIR,
  'src/ui/InkTransitionOverlay.ts',
);
const THEME_CSS_PATH = path.resolve(ROOT_DIR, 'src/ui/theme.css');

function extractPlaceholders(value: string): string[] {
  return [...value.matchAll(/\{([a-zA-Z0-9_]+)\}/g)]
    .map((match) => match[1] ?? '')
    .sort();
}

describe('PAKET C-7: organic ink-bleed transition, rotating iron-seal chapter card & <200ms retry', () => {
  it('enforces <=200ms banner-free fast retry, >=300ms arena chapter banner, and reduced-motion caps', () => {
    const retry = resolveTransitionSpec('retry', false);
    expect(retry.closeMs + retry.minHoldMs + retry.openMs).toBeLessThanOrEqual(
      200,
    );
    expect(retry.showBanner).toBe(false);

    const screen = resolveTransitionSpec('screen', false);
    expect(screen.showBanner).toBe(false);
    expect(screen.closeMs + screen.openMs).toBeLessThanOrEqual(400);

    const arena = resolveTransitionSpec('arena', false);
    expect(arena.showBanner).toBe(true);
    expect(arena.minHoldMs).toBeGreaterThanOrEqual(300);

    for (const kind of ['retry', 'screen', 'arena'] as const) {
      const rm = resolveTransitionSpec(kind, true);
      expect(rm.closeMs + rm.minHoldMs + rm.openMs).toBeLessThanOrEqual(120);
      expect(rm.minHoldMs).toBe(0);
      expect(rm.showBanner).toBe(false);
    }
  });

  it('produces normalized organic ink heightmap and exact 0/0.5/1 rasterizeInkFrame alpha boundaries', () => {
    const map = buildInkHeightmap(64, 36);
    expect(map.length).toBe(64 * 36);

    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    let sum = 0;
    for (let i = 0; i < map.length; i++) {
      const v = map[i]!;
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
    }
    const mean = sum / map.length;
    expect(min).toBeCloseTo(0, 5);
    expect(max).toBeCloseTo(1, 5);
    expect(mean).toBeGreaterThan(0.15);
    expect(mean).toBeLessThan(0.85);

    const pixels = new Uint32Array(map.length);

    rasterizeInkFrame(map, pixels, 0, 'close');
    for (let i = 0; i < pixels.length; i++) {
      expect((pixels[i]! >>> 24) & 0xff).toBe(0);
    }

    rasterizeInkFrame(map, pixels, 1, 'close');
    for (let i = 0; i < pixels.length; i++) {
      expect((pixels[i]! >>> 24) & 0xff).toBe(255);
      expect(pixels[i]! & 0xff).toBe(0x0e);
      expect((pixels[i]! >>> 8) & 0xff).toBe(0x0e);
      expect((pixels[i]! >>> 16) & 0xff).toBe(0x10);
    }

    rasterizeInkFrame(map, pixels, 0.5, 'close');
    let opaqueCount = 0;
    let transparentCount = 0;
    for (let i = 0; i < pixels.length; i++) {
      const a = (pixels[i]! >>> 24) & 0xff;
      if (a === 255) opaqueCount += 1;
      else if (a === 0) transparentCount += 1;
    }
    expect(opaqueCount).toBeGreaterThan(0);
    expect(transparentCount).toBeGreaterThan(0);
  });

  it('releases lock cleanly if onMidpoint throws/rejects and degrades safely in headless mode', async () => {
    const overlay = createInkTransitionOverlay(null);
    expect(overlay.isTransitioning()).toBe(false);

    await expect(
      overlay.runTransition({
        kind: 'screen',
        onMidpoint: async () => {
          throw new Error('simulated midpoint failure');
        },
      }),
    ).rejects.toThrow('simulated midpoint failure');

    expect(overlay.isTransitioning()).toBe(false);

    let ranAfterError = false;
    await overlay.runTransition({
      kind: 'retry',
      onMidpoint: () => {
        ranAfterError = true;
      },
    });
    expect(ranAfterError).toBe(true);
    expect(overlay.isTransitioning()).toBe(false);
    overlay.dispose();
  });

  it('blocks innerHTML/feTurbulence XSS risks and keeps theme.css transitions palette-clean with reduced-motion', () => {
    const overlaySrc = fs.readFileSync(OVERLAY_SRC_PATH, 'utf8');
    expect(overlaySrc).not.toMatch(/innerHTML/);
    expect(overlaySrc).not.toMatch(/feTurbulence/);
    expect(overlaySrc).toContain('createElementNS');

    const rasterStart = overlaySrc.indexOf('export function rasterizeInkFrame(');
    const svgStart = overlaySrc.indexOf('function createIronSealSvg(', rasterStart);
    expect(overlaySrc.slice(rasterStart, svgStart)).not.toMatch(/\bnew\s+/);

    const css = fs.readFileSync(THEME_CSS_PATH, 'utf8');
    const blockStart = css.indexOf('.ch-ink-transition {');
    expect(blockStart).toBeGreaterThan(-1);
    const block = css.slice(blockStart);
    expect(block).toContain('@media (prefers-reduced-motion: reduce)');
    expect(block).not.toContain('/assets/');
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,8}/);
  });

  it('maintains 1:1 tr/en transition locale key parity and matching placeholders', () => {
    const trKeys = Object.keys(trLocale).sort();
    const enKeys = Object.keys(enLocale).sort();
    expect(trKeys).toEqual(enKeys);

    const trDict = trLocale as Record<string, string>;
    const enDict = enLocale as Record<string, string>;
    for (const key of [
      'transition.chapterFormat',
      'transition.whisper.1',
      'transition.whisper.2',
      'transition.whisper.3',
      'transition.whisper.4',
    ]) {
      expect(trDict[key]).toBeTruthy();
      expect(enDict[key]).toBeTruthy();
      expect(extractPlaceholders(trDict[key]!)).toEqual(
        extractPlaceholders(enDict[key]!),
      );
    }
  });
});
