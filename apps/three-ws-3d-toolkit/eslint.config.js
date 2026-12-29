import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'test/.tmp/**', 'bench/models/**', 'bench/out/**', 'demo/out/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts', 'test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['renderer/**/*.js'],
    languageOptions: { globals: { window: 'readonly', document: 'readonly', performance: 'readonly', HTMLCanvasElement: 'readonly', HTMLImageElement: 'readonly', ImageBitmap: 'readonly', EventTarget: 'readonly', Image: 'readonly', Map: 'readonly' } },
  },
  {
    files: ['scripts/**/*.mjs', 'workers/**/*.mjs', 'demo/**/*.mjs', 'eslint.config.js'],
    languageOptions: { globals: { process: 'readonly', console: 'readonly', Buffer: 'readonly', URL: 'readonly', fetch: 'readonly', performance: 'readonly', window: 'readonly' } },
  },
);
