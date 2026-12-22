import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const CORE_DIR = path.resolve(process.cwd(), 'src/core');

const FORBIDDEN_GLOBALS = [
  'window',
  'document',
  'globalThis',
  'self',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'navigator',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'HTMLElement',
  'HTMLCanvasElement',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'AudioContext',
  'webkitAudioContext',
  'performance',
  'setTimeout',
  'setInterval',
  'clearTimeout',
  'clearInterval',
  'process',
  'Buffer',
  '__dirname',
  '__filename',
];

const FORBIDDEN_NODE_MODULES = new Set([
  'fs',
  'path',
  'crypto',
  'os',
  'url',
  'child_process',
  'http',
  'https',
  'net',
  'worker_threads',
  'dgram',
  'tls',
  'dns',
  'cluster',
  'vm',
  'module',
]);

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function extractModuleSpecifiers(code: string): string[] {
  const specifiers: string[] = [];
  const staticImportExport =
    /\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  const dynamicImport = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  const commonJsRequire = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

  for (const match of code.matchAll(staticImportExport)) {
    if (match[1]) specifiers.push(match[1]);
  }
  for (const match of code.matchAll(dynamicImport)) {
    if (match[1]) specifiers.push(match[1]);
  }
  for (const match of code.matchAll(commonJsRequire)) {
    if (match[1]) specifiers.push(match[1]);
  }
  return specifiers;
}

function isForbiddenSpecifier(specifier: string): boolean {
  const normalized = specifier.replace(/\\/g, '/');
  if (
    normalized === 'three' ||
    normalized.startsWith('three/') ||
    normalized === 'howler' ||
    normalized.startsWith('howler/') ||
    normalized.startsWith('node:') ||
    FORBIDDEN_NODE_MODULES.has(normalized)
  ) {
    return true;
  }

  return /(?:^|\/)(?:render|audio|ui)(?:\/|$)/.test(normalized);
}

describe('src/core architectural boundary', () => {
  const files = collectTsFiles(CORE_DIR);

  it('scans at least one TypeScript file including src/core/version.ts', () => {
    expect(files.length).toBeGreaterThanOrEqual(1);
    const relative = files.map((file) =>
      path.relative(process.cwd(), file).replace(/\\/g, '/'),
    );
    expect(relative).toContain('src/core/version.ts');
  });

  it('forbids external render/audio/ui imports and browser globals in src/core', () => {
    const violations: string[] = [];

    for (const file of files) {
      const relative = path.relative(process.cwd(), file).replace(/\\/g, '/');
      const raw = fs.readFileSync(file, 'utf8');
      const code = stripComments(raw);

      for (const specifier of extractModuleSpecifiers(code)) {
        if (isForbiddenSpecifier(specifier)) {
          violations.push(`${relative}: forbidden import "${specifier}"`);
        }
      }

      for (const globalName of FORBIDDEN_GLOBALS) {
        const pattern = new RegExp(`(?<!\\.)\\b${globalName}\\b`);
        if (pattern.test(code)) {
          violations.push(`${relative}: forbidden global "${globalName}"`);
        }
      }

      if (/\brequire\s*\(/.test(code)) {
        violations.push(`${relative}: forbidden CommonJS require()`);
      }

      if (/\bMath\s*\.\s*random\s*\(/.test(code)) {
        violations.push(`${relative}: forbidden non-deterministic Math.random()`);
      }
    }

    expect(violations).toEqual([]);
  });
});
