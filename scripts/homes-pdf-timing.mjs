// Times a real PDF floor plan (the sample plan printed to PDF) from file drop to a traced,
// 3D-rendered, furnished house on /floor-plan-to-3d. Usage: node scripts/homes-pdf-timing.mjs <scratch-dir>
// with Vite on :3199 (DEV_API_PROXY to a local API). Software GL, so numbers are indicative.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const S = process.argv[2];
const svg = readFileSync('public/floorplan/sample-apartment.svg', 'utf8');
const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const pg = await b.newPage();
await pg.setContent(`<html><body style="margin:0">${svg}</body></html>`);
await pg.pdf({ path: `${S}/plan.pdf`, width: '11in', height: '8.5in', printBackground: true });
const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
await ctx.routeWebSocket(/\/(\?token=[^/]*)?$/, () => {});
const page = await ctx.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
for (let i = 0; i < 30; i++) { try { await page.goto('http://127.0.0.1:3199/floor-plan-to-3d', { waitUntil: 'domcontentloaded', timeout: 60000 }); break; } catch { await new Promise(r => setTimeout(r, 3000)); } }
await page.waitForSelector('#fp-empty:not([hidden])', { timeout: 120000 });
const input = page.locator('input[type=file]').first();
const t0 = Date.now();
await input.setInputFiles(`${S}/plan.pdf`);
try { await page.waitForSelector('#fp-side:not([hidden])', { timeout: 150000 }); } catch (e) { console.log('NOTRACE', (await page.textContent('body')).replace(/\s+/g,' ').slice(0,600)); await page.screenshot({ path: `${S}/pdf-fail.png` }); process.exit(1); }
const traced = Date.now() - t0;
await page.waitForFunction(() => document.querySelector('#fp-3d canvas'), null, { timeout: 120000 });
const threeD = Date.now() - t0;
// Furnished: the note reports placed pieces once every model has loaded and been laid out.
await page.waitForFunction(() => /placed|could not load|Name the rooms|No furniture/.test(document.querySelector('#fp-furnish-note')?.textContent || ''), null, { timeout: 120000 });
const furnished = Date.now() - t0;
const furnishNote = await page.textContent('#fp-furnish-note');
console.log(JSON.stringify({ tracedMs: traced, threeDMs: threeD, furnishedMs: furnished, furnishNote, stats: (await page.textContent('#fp-stats')).replace(/\s+/g, ' '), rooms: await page.$$eval('#fp-rooms li', l => l.length), problems }));
await page.screenshot({ path: `${S}/pdf-traced.png` });
await b.close();
