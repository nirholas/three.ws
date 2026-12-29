import { defineConfig } from 'vite';

// Standalone dev server for harness/index.html. In production the component
// renders inside Framer's own canvas bundler, so the local harness needs its
// own config with React's automatic JSX runtime.
export default defineConfig({
	esbuild: {
		jsx: 'automatic',
		jsxImportSource: 'react',
	},
});
