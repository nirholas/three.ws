import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
export const CFG = {
  chrome: process.env.CHROME || undefined,
  bundle: process.env.BUNDLE,
  base: process.env.BASE || 'https://three.ws',
  gpu: process.env.GPU === '1',
};
export const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const HIDE = `header, .fs-toolbar, .fs-rail, .fs-left, .fs-right, .fs-stage-stats, .fs-statusbar, .fs-hint, .fs-toasts,
  [class*="consent"], [id*="consent"], [class*="cookie"], [id*="cookie"] { display: none !important; }
  .fs-stage { position: fixed !important; inset: 0 !important; z-index: 9999; }
  body { overflow: hidden !important; }`;
export async function openStudio({ ws = 'world', w = 1080, h = 1350, profile, pixelRatio = 1 } = {}) {
  const BUNDLE = readFileSync(CFG.bundle);
  const args = CFG.gpu ? ['--ignore-gpu-blocklist', '--enable-gpu-rasterization'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
  const opts = { executablePath: CFG.chrome, args, viewport: { width: w, height: h }, deviceScaleFactor: 1, bypassCSP: true };
  const context = profile ? await chromium.launchPersistentContext(profile, opts) : await (await chromium.launch(opts)).newContext(opts);
  await context.route(/\/assets\/asset-studio-[^/]+\.js/, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: BUNDLE }));
  const page = context.pages()[0] || (await context.newPage());
  page.setDefaultTimeout(1800000);
  page.on('pageerror', (e) => log('pageerror', e.message));
  page.on('console', (m) => { if (m.type() === 'error') log('console', m.text().slice(0, 200)); });
  await page.goto(`${CFG.base}/asset-studio?ws=${ws}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForSelector('#fs-app[data-state="ready"]', { timeout: 1800000 });
  await page.getByRole('button', { name: 'Reject' }).first().click({ timeout: 8000 }).catch(() => {});
  await page.addStyleTag({ content: '.fs-stage-stats, [class*="consent"], [id*="consent"], [class*="cookie"], [id*="cookie"], [aria-label*="ookie"] { display: none !important; }' });
  for (const f of ['film-runtime.js', 'film-scene.js']) await page.addScriptTag({ content: readFileSync(new URL(f, import.meta.url), 'utf8') });
  await page.evaluate(() => document.fonts.ready);
  return { context, page };
}
export async function hideUi(page, on = true) {
  if (on) await page.evaluate((css) => { let s = document.getElementById('film-hide'); if (!s) { s = document.createElement('style'); s.id = 'film-hide'; document.head.append(s); } s.textContent = css; }, HIDE);
  else await page.evaluate(() => document.getElementById('film-hide')?.remove());
}
export async function filmMode(page, pixelRatio) {
  await hideUi(page, true);
  await page.evaluate((pr) => {
    const { vp } = window.__studio;
    vp.loop.stop();
    vp.renderer.setPixelRatio(pr);
    vp.resize();
    vp.controls.enableDamping = false;
    vp.controls.autoRotate = false;
  }, pixelRatio);
}
