/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { devApi } from './server/dev-api.ts';
import { licenses } from './scripts/licenses.mjs';
import packageJson from './package.json' with { type: 'json' };

export default defineConfig({
  plugins: [react(), devApi(), licenses()],
  define: { __APP_VERSION__: JSON.stringify(packageJson.version) },
  build: {
    rollupOptions: {
      // The app, and the kit gallery that shows its parts.
      input: { main: 'index.html', gallery: 'gallery.html' },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'server/**/*.test.ts', 'scripts/**/*.test.ts'],
    setupFiles: ['src/test/setup.ts'],
    restoreMocks: true,
    // The kit's token checks read stylesheets as text; without this Vitest hands them over empty.
    css: true,
  },
});
