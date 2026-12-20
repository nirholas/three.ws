// Renders title cards (opaque) and lower-thirds (transparent) as 1920x1080 PNGs.
//   node cards.mjs <cards.json> <out dir> --fonts <dir with inter-latin.woff2, space-grotesk-latin.woff2> --pw <playwright-core dir>
// cards.json: [{ "id": "title", "kind": "card" | "lower", "kicker": "", "title": "", "sub": "", "stat": "" }]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const [spec, outDir] = args;
const fonts = path.resolve(opt('fonts'));
const { chromium } = createRequire(path.resolve(opt('pw')) + '/')('./index.js');
const cards = JSON.parse(fs.readFileSync(spec, 'utf8'));
fs.mkdirSync(outDir, { recursive: true });
const b64 = (f) => fs.readFileSync(path.join(fonts, f)).toString('base64');
const esc = (s = '') => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const css = `
@font-face{font-family:SG;src:url(data:font/woff2;base64,${b64('space-grotesk-latin.woff2')}) format('woff2');font-weight:300 700}
@font-face{font-family:IN;src:url(data:font/woff2;base64,${b64('inter-latin.woff2')}) format('woff2');font-weight:100 900}
*{margin:0;box-sizing:border-box}
html,body{width:1920px;height:1080px;background:transparent}
.card{position:absolute;inset:0;background:radial-gradient(1200px 700px at 50% 42%,#171b23 0%,#0b0d10 70%);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;color:#f4f6fa;padding:0 160px}
.kicker{font:600 30px/1 IN;letter-spacing:.18em;text-transform:uppercase;color:#ff9a3c;margin-bottom:34px}
.title{font:700 112px/1.04 SG;letter-spacing:-.025em}
.title em{font-style:normal;color:#ff9a3c}
.sub{font:400 40px/1.35 IN;color:#aab3c2;margin-top:34px;max-width:1400px}
.stat{font:600 34px/1 IN;color:#0b0d10;background:#ff9a3c;border-radius:999px;padding:18px 34px;margin-top:46px}
.lower{position:absolute;left:72px;bottom:64px;display:flex;flex-direction:column;align-items:flex-start;gap:14px}
.lower .tag{font:600 24px/1 IN;letter-spacing:.16em;text-transform:uppercase;color:#ff9a3c;background:rgba(11,13,16,.94);padding:12px 18px;border-radius:10px}
.lower .t{font:700 60px/1.05 SG;letter-spacing:-.02em;color:#fff;background:rgba(11,13,16,.94);padding:14px 22px 18px;border-radius:14px}
.lower .s{font:500 30px/1.25 IN;color:#dfe5ee;background:rgba(11,13,16,.94);padding:12px 18px;border-radius:10px;max-width:1300px}
.lower .st{font:600 30px/1 IN;color:#0b0d10;background:#ff9a3c;padding:14px 22px;border-radius:999px}
.corner{position:absolute;right:64px;top:52px;font:500 22px/1 IN;color:rgba(255,255,255,.55);letter-spacing:.04em}
`;

const html = (c) => c.kind === 'lower'
  ? `<div class=lower>${c.kicker ? `<div class=tag>${esc(c.kicker)}</div>` : ''}${c.title ? `<div class=t>${esc(c.title)}</div>` : ''}${c.sub ? `<div class=s>${esc(c.sub)}</div>` : ''}${c.stat ? `<div class=st>${esc(c.stat)}</div>` : ''}</div>${c.corner ? `<div class=corner>${esc(c.corner)}</div>` : ''}`
  : `<div class=card>${c.kicker ? `<div class=kicker>${esc(c.kicker)}</div>` : ''}<div class=title>${(c.titleHtml) || esc(c.title)}</div>${c.sub ? `<div class=sub>${esc(c.sub)}</div>` : ''}${c.stat ? `<div class=stat>${esc(c.stat)}</div>` : ''}</div>`;

const browser = await chromium.launch();
try {
  const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  for (const c of cards) {
    await p.setContent(`<!doctype html><meta charset=utf-8><style>${css}</style>${html(c)}`);
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: path.join(outDir, `${c.id}.png`), omitBackground: c.kind === 'lower' });
    console.log('card', c.id);
  }
} finally { await browser.close(); }
