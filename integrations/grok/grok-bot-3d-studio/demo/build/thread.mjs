// Builds the demo scenes and listing screenshots (simulated chat, real files).
//   node thread.mjs <assets dir> <out dir>
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const A = process.argv[2];
const OUT = process.argv[3];
mkdirSync(OUT, { recursive: true });
const img = (f) => `data:image/png;base64,${readFileSync(join(A, f)).toString('base64')}`;
const F = JSON.parse(readFileSync(join(A, 'facts.json'), 'utf8'));
const n = (x) => Number(x).toLocaleString('en-US');

const css = `
*{box-sizing:border-box} body{margin:0;font-family:"Liberation Sans","DejaVu Sans",sans-serif;background:#1a1d21;color:#d1d2d3}
.app{display:grid;grid-template-columns:230px 1fr;height:100vh}
.side{background:#19171d;border-right:1px solid #2c2d30;padding:18px 14px;font-size:15px;color:#bcabbc}
.side h1{font-size:17px;color:#fff;margin:0 0 18px} .side .ch{padding:4px 8px;border-radius:6px}
.side .on{background:#1164a3;color:#fff}
.main{display:flex;flex-direction:column;min-width:0}
.top{height:50px;border-bottom:1px solid #2c2d30;display:flex;align-items:center;padding:0 20px;font-weight:700;color:#fff;font-size:17px;gap:12px}
.top .sim{margin-left:auto;font-weight:400;font-size:13px;background:#3a2f12;color:#f2c94c;border:1px solid #6b5418;padding:4px 10px;border-radius:12px}
.feed{flex:1;overflow:hidden;padding:12px 22px;display:flex;flex-direction:column;justify-content:flex-end;gap:12px}
.msg{display:grid;grid-template-columns:40px 1fr;gap:10px}
.av{width:40px;height:40px;border-radius:8px;display:grid;place-items:center;font-weight:700;color:#fff}
.u{background:#2f6f4f} .b{background:#5b3cc4} .g{background:#a1512d}
.who{font-weight:700;color:#fff;font-size:15px} .who small{font-weight:400;color:#9a9b9e;margin-left:8px;font-size:12px}
.who .tag{font-size:11px;background:#2c2d30;color:#bbb;padding:1px 5px;border-radius:4px;margin-left:6px}
.txt{font-size:15px;line-height:1.45;color:#d1d2d3;margin-top:2px}
.txt a{color:#1d9bd1;text-decoration:none}
.att{margin-top:8px;display:flex;gap:10px;flex-wrap:wrap}
.att img{border-radius:8px;border:1px solid #2c2d30;display:block}
.vid{width:var(--w);height:var(--h);border-radius:8px;border:1px solid #2c2d30;background:#f2f2f4}
.foot{font-size:12px;color:#8d8e91;padding:6px 22px 10px;line-height:1.4}
.title{display:grid;place-items:center;height:100vh;text-align:center;background:#1a1d21;padding:0 40px}
.title h2{font-size:44px;color:#fff;margin:0 0 14px} .title p{font-size:20px;color:#bcbcc0;margin:8px auto;max-width:900px}
.title .note{font-size:16px;color:#f2c94c}
`;

function page(feed) {
	return `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>
<div class="app"><div class="side"><h1>Example Co.</h1><div class="ch"># general</div><div class="ch on"># product-launch</div><div class="ch"># game-team</div><div class="ch" style="margin-top:18px;color:#8d8e91">Apps</div><div class="ch">three.ws 3D Studio</div></div>
<div class="main"><div class="top"># product-launch <span class="sim">Simulated thread: chat mocked, files are real studio output</span></div>
<div class="feed">${feed}</div><div class="foot">${FOOT}</div></div></div></body></html>`;
}
const U = (t, time, who = 'Maya K.', cls = 'u', ini = 'MK') => `<div class="msg"><div class="av ${cls}">${ini}</div><div><div class="who">${who}<small>${time}</small></div><div class="txt">${t}</div></div></div>`;
const B = (t, time, extra = '') => `<div class="msg"><div class="av b">3D</div><div><div class="who">3D Studio<span class="tag">BOT</span><small>${time}</small></div><div class="txt">${t}</div>${extra}</div></div>`;
const vid = (id, w, h) => `<div class="vid" data-video="${id}" style="--w:${w}px;--h:${h}px"></div>`;

const FOOT = `Stand-in model: CC0 "ArmChair_01" from Poly Haven and the three.ws default avatar, because text-to-3D and photo-to-3D were degraded on production when this was made. Posters, turntable, low-poly render and rig bake are real output of the three.ws 3D Studio code (${F.date}); the level-of-detail and print figures are from the production run of ${F.print.date}.`;

const m = {
	ask: U(`@3D Studio make a 3D model of ${F.chairPrompt} for the product page.`, '10:02'),
	ack: B('On it, about two minutes for the model.', '10:02'),
	done: B(`Here is the armchair in 3D.<br>3D viewer: <a>three.ws/viewer?src=…/ArmChair_01.glb</a><br>AR on iPhone and Android: <a>three.ws/api/ar?src=…</a>`, '10:04', `<div class="att"><img src="${img('poster-product_page.png')}" width="220"></div>`),
	edit: U('Can you make a low-poly version for the web configurator?', '10:05'),
	editDone: B(`Low-poly version: ${n(F.lod.before)} to ${n(F.lod.after)} triangles, textures kept.`, '10:05', `<div class="att"><img src="${img('chair-lod2.png')}" width="200"></div>`),
	tt: U('Great. A turntable for Instagram and the AR link for the launch post, please.', '10:06'),
	ttDone: B(`Turntable attached (square 720 x 720, 5 s seamless loop, MP4 and GIF).<br>AR link: <a>three.ws/api/ar?src=…&amp;title=Lounge%20armchair</a> (Quick Look on iPhone, Scene Viewer on Android).`, '10:06', `<div class="att">${vid('turntable', 260, 260)}</div>`),
	posters: U('And posters for Slack, a Story and Instagram.', '10:07'),
	postersDone: B('Posters, sized per channel: Slack 1200 x 675, Story 1080 x 1920, Instagram 1080 x 1080, product page 2000 x 2000.', '10:07', `<div class="att"><img src="${img('poster-slack.png')}" height="150"><img src="${img('poster-story.png')}" height="150"><img src="${img('poster-instagram_square.png')}" height="150"><img src="${img('poster-product_page.png')}" height="150"></div>`),
	game: U('Game team here: a game-ready version for Unity, and a rigged mascot that dances.', '10:09', 'Dev R.', 'g', 'DR'),
	gameDone: B(`Game-ready set for Unity: LOD0 ${n(F.lods[0])}, LOD1 ${n(F.lods[1])}, LOD2 ${n(F.lods[2])} triangles (from ${n(F.lod.before)}). Import with glTFast, then a LOD Group at 100/50/25%.<br>Mascot rigged and animated with "dance": ${F.motion.bones_matched}/${F.motion.bones_total} bones matched.`, '10:10', `<div class="att">${vid('dance', 260, 260)}</div>`),
	print: U('Last one: a printable desk version, 100 mm tall.', '10:11'),
	printDone: B(`Printable file ready at 100 mm tall.<br>STL (millimetres) and 3MF (colour) linked. Printability: closed, watertight solid, score ${F.print.score}/100. Made in ${F.print.seconds} s.`, '10:11'),
};

const title = (inner) => `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><div class="title"><div>${inner}</div></div></body></html>`;
const scenes = [
	{ id: '00-title', secs: 5, html: title(`<h2>three.ws 3D Studio for Grok Bot</h2><p>A team asks its bot for 3D work in a thread and gets finished files back.</p><p class="note">Simulated thread: the chat is mocked because Grok Bot was not available to record in. Every file shown is real output of the studio's code.</p><p style="font-size:15px;color:#8a8b8e">A community app by three.ws. Not made, endorsed or reviewed by xAI or Cursor.</p>`) },
	{ id: '01', secs: 5, feed: [m.ask, m.ack] },
	{ id: '02', secs: 7, feed: [m.ask, m.ack, m.done], shot: '01-thread' },
	{ id: '03', secs: 6, feed: [m.done, m.edit, m.editDone] },
	{ id: '04', secs: 9, feed: [m.editDone, m.tt, m.ttDone], shot: '02-turntable-ar' },
	{ id: '05', secs: 6, feed: [m.ttDone, m.posters, m.postersDone], shot: '03-posters' },
	{ id: '06', secs: 10, feed: [m.postersDone, m.game, m.gameDone], shot: '04-game-ready-rigged' },
	{ id: '07', secs: 6, feed: [m.gameDone, m.print, m.printDone], shot: '05-printable' },
	{ id: '99-end', secs: 4, html: title(`<h2>three.ws 3D Studio</h2><p>MCP server: three.ws/api/mcp-studio/teams</p><p>Plugin, skills and bot templates: github.com/nirholas/three-ws-3d-studio</p><p style="font-size:15px;color:#8a8b8e">Free with a three.ws sign-in. Daily allowance per workspace. Photos deleted after use.</p>`) },
];

const SCALE = 1.5;
const browser = await chromium.launch({ args: ['--font-render-hinting=none'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: SCALE });
const p = await ctx.newPage();
const plan = [];
for (const s of scenes) {
	await p.setContent(s.html || page(s.feed.join('')));
	await p.waitForTimeout(150);
	const file = join(OUT, `scene-${s.id}.png`);
	await p.screenshot({ path: file });
	const boxes = [];
	for (const el of await p.$$('[data-video]')) {
		const b = await el.boundingBox();
		boxes.push({ video: await el.getAttribute('data-video'), x: Math.round(b.x * SCALE), y: Math.round(b.y * SCALE), w: Math.round(b.width * SCALE), h: Math.round(b.height * SCALE) });
	}
	plan.push({ id: s.id, secs: s.secs, file, boxes, shot: s.shot || null });
}
writeFileSync(join(OUT, 'plan.json'), JSON.stringify(plan, null, 2));
await browser.close();
console.log('scenes', plan.length, 'total', plan.reduce((a, s) => a + s.secs, 0), 's');
