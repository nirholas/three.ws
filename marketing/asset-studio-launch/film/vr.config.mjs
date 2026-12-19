// Render-only build of Asset Studio that exposes its internals to the film
// driver. Usage: TWS=<three.ws checkout> OUT=<dir> vite build --config vr.config.mjs
const TWS = process.env.TWS, OUT = process.env.OUT;
const hook = { name: 'expose', transform(code, id) {
  if (id.endsWith('/asset-studio/main.js')) return code + '\nwindow.__studio = { ctx, vp, field, terrain, scatter, world, WORKSPACES, openWorkspace };\n';
  if (id.endsWith('/asset-studio/ws-world.js')) return code + '\nwindow.__W = W;\n';
} };
export default {
  root: TWS, configFile: false, logLevel: 'warn', plugins: [hook],
  build: { outDir: OUT, emptyOutDir: true, minify: false, target: 'es2022',
    lib: { entry: TWS + '/src/asset-studio/main.js', formats: ['es'], fileName: () => 'studio.js' },
    rolldownOptions: { output: { codeSplitting: false } } },
};
