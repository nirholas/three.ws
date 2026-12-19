// Asset Studio launch film driver.
//   node render.mjs --part world|design [--pr 2] [--out out] [--quick] [--only A,D]
// Each shot streams JPEG frames into ffmpeg as out/<shot>.mp4 (skipped if it
// exists). --quick renders 3 small stills per shot into out/stills instead.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { openStudio, filmMode, hideUi, log } from './lib.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
const flag = (k) => process.argv.includes('--' + k);
const PART = arg('part', 'world'), OUT = arg('out', 'out'), QUICK = flag('quick');
const PR = Number(arg('pr', QUICK ? 0.5 : 2));
const ONLY = arg('only', '') ? arg('only').split(',') : null;
const PROFILE = arg('profile', join(OUT, 'profile'));
mkdirSync(join(OUT, 'stills'), { recursive: true });
const want = (s) => (!ONLY || ONLY.includes(s)) && (QUICK || !existsSync(join(OUT, s + '.mp4')));

function encoder(name) {
  if (QUICK) { let k = 0; return { write: async (url) => writeFileSync(join(OUT, 'stills', `${name}-${k++}.jpg`), Buffer.from(url.split(',')[1], 'base64')), end: async () => {} }; }
  const tmp = join(OUT, name + '.part.mp4');
  const ff = spawn(ffmpegPath, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', '30', '-c:v', 'mjpeg', '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', tmp], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((res, rej) => ff.on('close', (c) => (c === 0 ? res() : rej(new Error('ffmpeg ' + c)))));
  return {
    write: (url) => new Promise((res) => { if (ff.stdin.write(Buffer.from(url.split(',')[1], 'base64'))) res(); else ff.stdin.once('drain', res); }),
    end: async () => { ff.stdin.end(); await done; renameSync(tmp, join(OUT, name + '.mp4')); },
  };
}
const frames = (n) => (QUICK ? [0, Math.floor(n / 2), n - 1] : [...Array(n).keys()]);
async function shot(name, n, fn) {
  if (!want(name)) return log('skip', name);
  const t0 = Date.now(); const enc = encoder(name);
  for (const i of frames(n)) { const f0 = Date.now(); await enc.write(await fn(i, n)); if (i % 15 === 0 || QUICK) log(name, 'frame', i, Date.now() - f0, 'ms'); }
  await enc.end(); log('shot', name, 'done in', Math.round((Date.now() - t0) / 1000) + 's');
}

async function world() {
  const { context, page } = await openStudio({ ws: 'world', profile: PROFILE });
  const hasOaks = await page.evaluate(() => !!window.__scene.plant(/oak/i)?.store.count);
  if (!hasOaks) {
    log('building the meadow');
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Start a meadow').click());
    await page.waitForFunction(() => (window.__scene.plant(/oak/i)?.store.count || 0) > 0 && (window.__scene.plant(/grass/i)?.store.count || 0) > 1000, null, { timeout: 1800000 });
  }
  let lavender = await page.evaluate(() => window.__scene.plant(/lavender/i)?.id || null);
  if (!lavender) {
    log('adding lavender to the library');
    lavender = await page.evaluate(async () => {
      const { ctx, openWorkspace } = window.__studio;
      openWorkspace('plants');
      await window.__scene.openSpecies('Lavender');
      const stored = await ctx.saveEntry({ ...ctx.state.current.plants.entry, id: null });
      await ctx.addToWorld(stored);
      openWorkspace('world');
      return stored.id;
    });
  }
  await page.waitForTimeout(2500); // autosave
  log('world', await page.evaluate(() => [...window.__studio.scatter.plants.values()].map((p) => p.entry.name + ':' + p.store.count).join(', ')));
  await filmMode(page, PR);
  await page.evaluate(() => { window.__scene.maxQuality(); window.__studio.vp.setGrid(0); window.__scene.setSeason('summer'); });

  await page.evaluate(() => window.__scene.prepA());
  for (let w = 0; w < 3; w++) await page.evaluate(() => window.__scene.frameA(0, 105));
  let heroUrl = null;
  await shot('A', 105, async (i, n) => page.evaluate(({ i, n }) => {
    const S = window.__scene, F = window.__film;
    S.frameA(i, n); F.fromGl(); F.vignette(); F.scrim();
    if (i === 70 || (i === n - 1 && !window.__hero)) window.__hero = F.encode(0.9);
    F.caption('This valley was made\nin a browser tab.', i / (n - 1), { sub: 'Asset Studio on three.ws' });
    return F.encode();
  }, { i, n }));
  heroUrl = await page.evaluate(() => window.__hero || null);
  if (!heroUrl) { await page.evaluate(() => { window.__scene.frameA(70, 105); window.__film.fromGl(); window.__hero = window.__film.encode(0.9); }); heroUrl = await page.evaluate(() => window.__hero); }
  writeFileSync(join(OUT, 'hero.jpg'), Buffer.from(heroUrl.split(',')[1], 'base64'));
  await page.evaluate((u) => window.__film.loadImage('hero', u), heroUrl);
  await shot('G', 66, async (i, n) => page.evaluate(({ i, n }) => { window.__film.endCard(i / (n - 1), 'hero'); return window.__film.encode(); }, { i, n }));

  await page.evaluate((id) => window.__scene.prepD(id), lavender);
  await shot('D', 105, async (i, n) => page.evaluate(({ i, n }) => {
    const S = window.__scene, F = window.__film;
    const count = S.frameD(i, n); F.fromGl(); F.vignette(); F.scrim();
    F.caption('Paint them by the thousand.', i / (n - 1), { sub: `${count.toLocaleString('en-US')} placed` });
    return F.encode();
  }, { i, n }));
  if (!QUICK) await page.evaluate(() => { window.__studio.vp.cursor.visible = false; });

  await page.evaluate(() => window.__scene.prepE());
  const seasons = [['summer', 'Summer'], ['autumn', 'Autumn'], ['winter', 'Winter']];
  await shot('E', 105, async (i, n) => {
    const seg = Math.min(2, Math.floor(i / 35));
    const switchNow = QUICK ? true : i > 0 && i % 35 === 0 && i < 105;
    if (switchNow || i === 0) {
      if (i > 0) await page.evaluate(() => window.__film.remember());
      await page.evaluate((s) => window.__scene.setSeason(s), seasons[seg][0]);
    }
    return page.evaluate(({ i, n, seg, label }) => {
      const S = window.__scene, F = window.__film;
      S.frameE(i, n);
      const since = i - seg * 35;
      F.fromGl({ blendPrev: seg > 0 && since < 9 ? 1 - since / 9 : 0 });
      F.vignette(); F.scrim();
      F.badge(label, Math.min(1, (since + 1) / 6));
      F.caption('Every season.', i / (n - 1));
      return F.encode();
    }, { i, n, seg, label: seasons[seg][1] });
  });
  await page.evaluate(() => window.__scene.setSeason('summer'));

  if (want('F')) {
    await hideUi(page, false);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(async () => { const { vp } = window.__studio; vp.renderer.setPixelRatio(1); vp.resize(); document.querySelector('#fs-tabs .fs-tab:nth-child(4)')?.click(); await new Promise((r) => setTimeout(r, 800)); });
    await page.evaluate(() => { [...document.querySelectorAll('#fs-tabs .fs-tab')].find((t) => t.textContent.trim() === 'Export')?.click(); });
    await page.waitForTimeout(800);
    await page.evaluate(() => { const S = window.__scene, g = S.groves()[0]; S.sun({ el: 12, az: 210, fog: 0.005 }); S.look(g.x + 60, S.render ? 30 : 30, g.z + 60, g.x, 4, g.z, 45); S.render(1); });
    const shotJpg = (await page.screenshot({ type: 'jpeg', quality: 92 })).toString('base64');
    await page.setViewportSize({ width: 1080, height: 1350 });
    await filmMode(page, PR);
    await page.evaluate((b) => window.__film.loadImage('export', 'data:image/jpeg;base64,' + b), shotJpg);
    await shot('F', 75, async (i, n) => page.evaluate(({ i, n }) => {
      const F = window.__film, p = i / (n - 1);
      F.uiCard(F.images.export, p, { fx: 0.8, fy: 0.3, zoomFrom: 1.62, zoomTo: 1.8, aspect: 0.98, top: 140 });
      F.caption('Export to Unity, Godot\nand Unreal.', p, { sub: 'GLB with LODs · PBR textures · sprite sheets' });
      return F.encode();
    }, { i, n }));
  }
  await context.close();
}

async function design() {
  const { context, page } = await openStudio({ ws: 'plants' });
  await filmMode(page, PR);
  await page.evaluate(() => { window.__studio.vp.setGrid(0); window.__scene.sun({ el: 24, az: 215, fog: 0.002 }); });
  const species = ['English oak', 'Cherry blossom', 'Weeping willow', 'Scots pine', 'Coconut palm', 'Silver birch', 'Baobab', 'Sunflower', 'Lavender', 'Fly agaric'];
  const per = 12;
  if (want('B')) {
    const enc = encoder('B'); const t0 = Date.now(); const n = species.length * per;
    for (const [si, name] of species.entries()) {
      log('species', name, await page.evaluate((nm) => window.__scene.openSpecies(nm), name).then((s) => s.split('\n').pop()));
      const local = QUICK ? [0] : [...Array(per).keys()];
      for (const k of local) {
        const i = si * per + k;
        await enc.write(await page.evaluate(({ i, n, name, k }) => {
          const S = window.__scene, F = window.__film;
          S.frameB(i, 0.7 + i * 0.012); F.fromGl(); F.vignette(0.35); F.scrim();
          F.badge(name, Math.min(1, (k + 1) / 3));
          F.caption('61 presets.\nEvery seed grows a new one.', i / (n - 1));
          return F.encode();
        }, { i, n, name, k }));
      }
    }
    await enc.end(); log('shot B done in', Math.round((Date.now() - t0) / 1000) + 's');
  }
  if (want('C')) {
    await page.evaluate(() => window.__scene.openSpecies('Weeping willow'));
    await hideUi(page, false);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => { const { vp } = window.__studio; vp.renderer.setPixelRatio(1); vp.resize(); window.__studio.vp.setGrid(1); });
    const values = QUICK ? [6, 16] : [6, 7.5, 9, 10.5, 12, 13.5, 15, 16];
    const caps = [];
    for (const v of values) {
      const pos = await page.evaluate(async (v) => {
        const { ctx } = window.__studio;
        const inp = [...document.querySelectorAll('#fs-panel input[type=range]')].find((el) => (el.closest('label, .fs-row, div')?.textContent || '').trim().startsWith('Height'));
        if (!inp) throw new Error('no Height slider');
        inp.scrollIntoView({ block: 'center' });
        const before = ctx.stage.stats;
        inp.value = String(v); inp.dispatchEvent(new Event('input', { bubbles: true }));
        const t0 = performance.now();
        while (performance.now() - t0 < 600000) { await new Promise((r) => setTimeout(r, 120)); const s = ctx.stage.stats; if (s !== before && /built in/.test(s)) break; }
        window.__scene.render(1, { world: false });
        const r = inp.getBoundingClientRect(), f = (v - Number(inp.min)) / (Number(inp.max) - Number(inp.min));
        return { x: r.left + 8 + f * (r.width - 16), y: r.top + r.height / 2 };
      }, v);
      caps.push({ img: (await page.screenshot({ type: 'jpeg', quality: 92 })).toString('base64'), pos });
      log('height', v);
    }
    await page.setViewportSize({ width: 1080, height: 1350 });
    await filmMode(page, PR);
    for (const [k, c] of caps.entries()) await page.evaluate(({ k, b }) => window.__film.loadImage('ui' + k, 'data:image/jpeg;base64,' + b), { k, b: c.img });
    const hold = 13, n = caps.length * hold;
    await shot('C', n, async (i) => page.evaluate(({ i, n, hold, caps }) => {
      const F = window.__film, p = i / (n - 1);
      const k = Math.min(caps.length - 1, Math.floor(i / hold)), t = (i % hold) / hold;
      const next = Math.min(caps.length - 1, k + 1);
      const cur = { x: F.lerp(caps[k].x, caps[next].x, F.ease(t)), y: caps[k].y };
      const fx = caps[0].x / 1440, fy = caps[0].y / 900;
      const o = { fx: 0.62, fy: 0.46, zoomFrom: 1.62, zoomTo: 1.85, aspect: 0.98, cursor: cur, top: 140 };
      F.uiCard(F.images['ui' + k], p, o);
      if (t > 0.7 && next !== k) { F.g.globalAlpha = (t - 0.7) / 0.3; F.uiCard(F.images['ui' + next], p, o); F.g.globalAlpha = 1; }
      F.caption('Every slider regrows it.', p, { sub: 'The real editor, not a mock-up' });
      return F.encode();
    }, { i, n, hold, caps: caps.map((c) => c.pos) }));
  }
  await context.close();
}

if (PART === 'world') await world();
else if (PART === 'design') await design();
log('PART DONE', PART);
