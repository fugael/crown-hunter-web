import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import enLocale from '../../src/data/locales/en.json';
import trLocale from '../../src/data/locales/tr.json';
import { createI18n } from '../../src/ui/i18n';

const ROOT_DIR = process.cwd();
const THEME_CSS_PATH = path.resolve(ROOT_DIR, 'src/ui/theme.css');
const INDEX_HTML_PATH = path.resolve(ROOT_DIR, 'index.html');
const UI_DIR = path.resolve(ROOT_DIR, 'src/ui');

const FORBIDDEN_TERMS = [
  'Arial',
  'LiberationSans',
  'Helvetica',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
];

const REQUIRED_PALETTE_HEX = [
  '#0E0E10',
  '#F2EFE9',
  '#B81D24',
  '#29B6C9',
  '#C9A45C',
];

const REQUIRED_FONTS = ['Cinzel', 'Cormorant Garamond', 'EB Garamond'];

function extractPlaceholders(value: string): string[] {
  return [...value.matchAll(/\{([a-zA-Z0-9_]+)\}/g)]
    .map((match) => match[1] ?? '')
    .sort();
}

describe('i18n locale parity and behavior', () => {
  it('has identical non-empty keys and matching placeholders in tr.json and en.json', () => {
    const trKeys = Object.keys(trLocale).sort();
    const enKeys = Object.keys(enLocale).sort();
    expect(trKeys).toEqual(enKeys);

    const trDict = trLocale as Record<string, string>;
    const enDict = enLocale as Record<string, string>;
    const combinedTr = Object.values(trDict).join(' ');

    expect(/[çğıİöşü]/.test(combinedTr)).toBe(true);

    for (const key of trKeys) {
      const trVal = trDict[key] ?? '';
      const enVal = enDict[key] ?? '';
      expect(trVal.trim().length, `Empty tr value for ${key}`).toBeGreaterThan(
        0,
      );
      expect(enVal.trim().length, `Empty en value for ${key}`).toBeGreaterThan(
        0,
      );
      expect(extractPlaceholders(trVal)).toEqual(extractPlaceholders(enVal));
    }
  });

  it('switches locale, interpolates params, and unsubscribes cleanly', () => {
    const i18n = createI18n('tr');
    const seen: string[] = [];
    const unsubscribe = i18n.subscribeLocale((loc) => seen.push(loc));

    expect(i18n.getLocale()).toBe('tr');
    expect(i18n.t('app.versionLabel', { version: '0.1.0' })).toBe(
      'Sürüm 0.1.0',
    );

    i18n.setLocale('en');
    expect(i18n.getLocale()).toBe('en');
    expect(i18n.t('app.versionLabel', { version: '0.1.0' })).toBe(
      'Version 0.1.0',
    );
    expect(seen).toEqual(['en']);

    unsubscribe();
    i18n.setLocale('tr');
    expect(i18n.getLocale()).toBe('tr');
    expect(seen).toEqual(['en']);

    // Verify newly added HUD and debug keys switch cleanly between TR and EN
    expect(i18n.t('hud.waveLabel', { current: 1, total: 2, crows: 3 })).toBe(
      'Dalga 1/2 · Karga 3',
    );
    expect(i18n.t('hud.windCalm')).toBe('Sakin');
    expect(i18n.t('debug.shaderOn')).toBe('Shader: Açık');

    i18n.setLocale('en');
    expect(i18n.t('hud.waveLabel', { current: 1, total: 2, crows: 3 })).toBe(
      'Wave 1/2 · Crows 3',
    );
    expect(i18n.t('hud.windCalm')).toBe('Calm');
    expect(i18n.t('debug.shaderOn')).toBe('Shader: On');
  });
});

describe('theme tokens and offline OFL fonts', () => {
  it('defines the strict 4-color palette and 3 OFL fonts with zero forbidden terms', () => {
    const css = fs.readFileSync(THEME_CSS_PATH, 'utf8');
    for (const hex of REQUIRED_PALETTE_HEX) {
      expect(css.toUpperCase()).toContain(hex.toUpperCase());
    }
    for (const fontName of REQUIRED_FONTS) {
      expect(css).toContain(fontName);
    }

    const filesToScan = [
      INDEX_HTML_PATH,
      ...fs
        .readdirSync(UI_DIR, { withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => path.join(UI_DIR, d.name)),
    ];

    for (const filePath of filesToScan) {
      const content = fs.readFileSync(filePath, 'utf8');
      for (const term of FORBIDDEN_TERMS) {
        expect(content, `Forbidden term "${term}" in ${filePath}`).not.toContain(
          term,
        );
      }
    }
  });

  it('ships local latin-ext woff2 files for all 3 OFL font packages', () => {
    const packages = ['cinzel', 'cormorant-garamond', 'eb-garamond'];
    for (const pkg of packages) {
      const filesDir = path.resolve(
        ROOT_DIR,
        `node_modules/@fontsource/${pkg}/files`,
      );
      expect(fs.existsSync(filesDir), `Missing font files dir: ${filesDir}`).toBe(
        true,
      );
      const latinExtWoff2 = fs
        .readdirSync(filesDir)
        .filter(
          (name) => name.includes('latin-ext') && name.endsWith('.woff2'),
        );
      expect(latinExtWoff2.length).toBeGreaterThan(0);
    }
  });
});
