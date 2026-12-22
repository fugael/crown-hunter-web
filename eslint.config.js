import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['dist/', 'node_modules/'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
  },
  {
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'three',
              message: 'src/core must remain pure and cannot import three.',
            },
            {
              name: 'howler',
              message: 'src/core must remain pure and cannot import howler.',
            },
          ],
          patterns: [
            {
              group: [
                'three/*',
                'howler/*',
                'node:*',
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
                '**/render/**',
                '**/audio/**',
                '**/ui/**',
                '../render*',
                '../audio*',
                '../ui*',
                '../../render*',
                '../../audio*',
                '../../ui*',
              ],
              message:
                'src/core cannot import rendering, audio, UI, or Node built-in modules.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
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
      ],
    },
  },
);
