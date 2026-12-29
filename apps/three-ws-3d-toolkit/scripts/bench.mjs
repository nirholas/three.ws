#!/usr/bin/env node
// Measure each tool on real models and optimize_model's size reduction + SSIM.
// Usage: npm run build && node scripts/bench.mjs [--dir <models dir>] [--size 320]
// Writes bench/results.json and bench/RESULTS.md. Models are downloaded once (not committed).
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const dir = path.resolve(arg('--dir', path.join(root, 'bench', 'models')));
const size = Number(arg('--size', 320));
const COMMIT = '6927e3f720516e33929f0361d564a2c075f4b3d2';
const MODELS = ['ABeautifulGame', 'AntiqueCamera', 'Corset', 'BoomBox', 'Lantern'];

const { makeConfig } = await import(path.join(root, 'dist/config.js'));
const { Workspace } = await import(path.join(root, 'dist/security/paths.js'));
const { RenderEngine } = await import(path.join(root, 'dist/render/engine.js'));
const { openSource } = await import(path.join(root, 'dist/io/source.js'));
const { loadModel } = await import(path.join(root, 'dist/io/model.js'));
const { analyze } = await import(path.join(root, 'dist/tools/analyze.js'));
const { validateSource } = await import(path.join(root, 'dist/tools/validate.js'));
const { checkBudget } = await import(path.join(root, 'dist/tools/budget.js'));
const { renderModelTool } = await import(path.join(root, 'dist/tools/render.js'));
const { optimizeModelTool } = await import(path.join(root, 'dist/tools/optimize.js'));
const { generateEmbedTool } = await import(path.join(root, 'dist/tools/embed.js'));

fs.mkdirSync(dir, { recursive: true });
const hashes = {};
for (const m of MODELS) {
  const file = path.join(dir, `${m}.glb`);
  if (!fs.existsSync(file)) {
    const url = `https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/${COMMIT}/Models/${m}/glTF-Binary/${m}.glb`;
    process.stderr.write(`downloading ${m}…\n`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  hashes[m] = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

// A 43 MB model with 700 MB of textures rendered by SwiftShader on a shared CPU can exceed the
// interactive 180 s per-call limit; the bench measures time, so it allows 15 min per call.
const config = makeConfig({ root: dir, limits: { requestTimeoutMs: 900_000 } });
const engine = new RenderEngine(config);
const env = { config, workspace: new Workspace(dir), engine };
const time = async (fn) => {
  const t = performance.now();
  const r = await fn();
  return [r, Math.round(performance.now() - t)];
};
const results = [];
try {
  // Warm the renderer once so per-model numbers reflect steady state (cold start reported separately).
  const [, cold] = await time(() => renderModelTool(env, { model: `${MODELS.at(-1)}.glb`, size: 128, views: ['front'] }));
  for (const m of MODELS) {
    const f = `${m}.glb`;
    process.stderr.write(`benchmarking ${m}…\n`);
    const r = { model: m, sha256: hashes[m] };
    const [model, tLoad] = await time(async () => loadModel(await openSource(f, env), config.limits));
    const [a, tAnalyze] = await time(async () => analyze(model));
    r.inspectMs = tLoad + tAnalyze;
    r.triangles = a.counts.renderedTriangles;
    r.bytes = a.bytes.total;
    r.textureGpu = a.bytes.textureGpu;
    const [v, tVal] = await time(async () => validateSource(await openSource(f, env)));
    r.validateMs = tVal;
    r.validator = `${v.counts.errors} errors, ${v.counts.warnings} warnings`;
    const [, tBudget] = await time(async () => checkBudget(analyze(await loadModel(await openSource(f, env), config.limits), { treeLimit: 0, topologyMaxTriangles: 0 }), 'mobile-web'));
    r.budgetMs = tBudget;
    const [, tRender] = await time(() => renderModelTool(env, { model: f, size: 400 }));
    r.renderMs = tRender;
    const [, tEmbed] = await time(() => generateEmbedTool(env, { model: f, target: 'three' }));
    r.embedMs = tEmbed;
    for (const preset of ['web', 'mobile']) {
      const out = `out/${m}.${preset}.glb`;
      const [o, tOpt] = await time(() => optimizeModelTool(env, { model: f, preset, output: out, overwrite: true, size, on_regression: 'warn' }));
      const d = o.data;
      r[preset] = {
        ms: tOpt,
        bytesAfter: d.bytesAfter,
        reduction: +(1 - d.bytesAfter / d.bytesBefore).toFixed(4),
        trianglesAfter: d.trianglesAfter,
        textureGpuAfter: d.textureGpuAfter,
        minSsim: +Math.min(...d.ssim.map((s) => s.ssim)).toFixed(4),
        meanSsim: +(d.ssim.reduce((s, x) => s + x.ssim, 0) / d.ssim.length).toFixed(4),
        regressed: d.regressed,
      };
      if (preset === 'web') fs.writeFileSync(path.join(dir, 'out', `${m}.web-proof.png`), o.images[0].data);
    }
    results.push(r);
  }
  const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
  const host = `${os.cpus().length}× ${os.cpus()[0]?.model ?? 'cpu'}, load average ${os.loadavg()[0].toFixed(1)} at the end, Node ${process.version}, no GPU (SwiftShader)`;
  const md = [
    '# Benchmark results',
    '',
    `Run on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by \`node scripts/bench.mjs\`. Host: ${host}.`,
    `Models: KhronosGroup/glTF-Sample-Assets @ ${COMMIT.slice(0, 12)} (see bench/MODELS.md). Cold renderer start (first render after launch): ${(cold / 1000).toFixed(1)} s.`,
    '',
    '## optimize_model',
    '',
    `Proof renders: 6 views at ${size} px, same cameras before and after; SSIM over the object's pixels (1 = identical).`,
    '⚠ = at least one view is below the preset\'s default `min_ssim` (0.97 web, 0.93 mobile): with the default `on_regression: "refuse"` that result is not written. The bench runs with `warn` so every number is measured.',
    '',
    '| Model | Before | `web` after | Reduction | min SSIM | `mobile` after | Reduction | Triangles rendered (mobile) | min SSIM | Texture GPU before → mobile |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...results.map((r) => `| ${r.model} | ${mb(r.bytes)} | ${mb(r.web.bytesAfter)} | ${(r.web.reduction * 100).toFixed(1)}% | ${r.web.minSsim}${r.web.regressed ? ' ⚠' : ''} | ${mb(r.mobile.bytesAfter)} | ${(r.mobile.reduction * 100).toFixed(1)}% | ${r.triangles.toLocaleString('en-US')} → ${r.mobile.trianglesAfter.toLocaleString('en-US')} | ${r.mobile.minSsim}${r.mobile.regressed ? ' ⚠' : ''} | ${mb(r.textureGpu)} → ${mb(r.mobile.textureGpuAfter)} |`),
    '',
    '## Time per tool (warm renderer)',
    '',
    '| Model | inspect_model | validate_model | check_budget | render_model (6×400 px) | generate_embed | optimize_model web | optimize_model mobile |',
    '|---|---|---|---|---|---|---|---|',
    ...results.map((r) => `| ${r.model} | ${(r.inspectMs / 1000).toFixed(1)} s | ${(r.validateMs / 1000).toFixed(1)} s | ${(r.budgetMs / 1000).toFixed(1)} s | ${(r.renderMs / 1000).toFixed(1)} s | ${(r.embedMs / 1000).toFixed(1)} s | ${(r.web.ms / 1000).toFixed(1)} s | ${(r.mobile.ms / 1000).toFixed(1)} s |`),
    '',
    'SHA-256 of the inputs:',
    '',
    ...results.map((r) => `- ${r.model}.glb \`${r.sha256}\``),
    '',
  ].join('\n');
  fs.writeFileSync(path.join(root, 'bench', 'RESULTS.md'), md);
  fs.writeFileSync(path.join(root, 'bench', 'results.json'), JSON.stringify({ commit: COMMIT, host, coldRenderMs: cold, results }, null, 2) + '\n');
  console.log(md);
} finally {
  await engine.close();
}
