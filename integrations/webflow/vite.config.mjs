import { defineConfig } from 'vite';

// Standalone dev server for harness/index.html. In production this package
// renders inside Webflow's own devlink bundler, so the local harness sets up the
// React automatic JSX runtime itself.
export default defineConfig({
	esbuild: {
		jsx: 'automatic',
		jsxImportSource: 'react',
	},
});
