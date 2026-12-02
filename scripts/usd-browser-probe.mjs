// Quick probe: open a file on /usd in a real browser and print what the page shows.
//   node scripts/usd-browser-probe.mjs --base=http://localhost:3217 --file=/usd-samples/layered-stage.usda --out=<dir>
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const opt = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`)) || `--${n}=${d}`).slice(n.length + 3);
const base = opt('base', 'http://localhost:3217');
const file = opt('file', '/usd-samples/layered-stage.usda');
const out = opt('out', '.');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await ctx.routeWebSocket(/\/(\?token=[^/]*)?$/, () => {});
const page = await ctx.newPage();
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(`console.${m.type()}: ${m.text()}`));
page.on('response', (r) => r.status() >= 400 && console.log('HTTP', r.status(), r.url()));
page.on('pageerror', (e) => console.log(`pageerror: ${e.message}`));
page.on('worker', (w) => console.log('worker', w.url()));
page.on('requestfailed', (r) => console.log('REQFAIL', r.url(), r.failure()?.errorText));
await page.goto(`${base}/usd?model=${encodeURIComponent(base + file)}`, { waitUntil: 'domcontentloaded' });
console.log('isolated:', await page.evaluate(() => crossOriginIsolated));
await page.waitForSelector('#usd-side:not([hidden]), #usd-failed:not([hidden])', { timeout: 60_000 }).catch(async () => { console.log('TIMEOUT steps:', await page.$$eval('#usd-steps li', (l) => l.map((x) => x.dataset.state || '-').join(','))); });
if (await page.$('#usd-failed:not([hidden])')) console.log('FAILED:', await page.textContent('#usd-fail-reason'));
await page.waitForTimeout(1500);
console.log('status:', await page.textContent('#usd-status').catch(() => ''));
console.log((await page.textContent('#panel-stage')).replace(/\s+/g, ' ').slice(0, 700));
await page.screenshot({ path: join(out, 'probe.png') });
await browser.close();
