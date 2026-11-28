#!/usr/bin/env node
// Render the assets the Linear integration directory asks for:
//
//   icon-color.png     320x320  the three.ws cube on its dark tile
//   icon-white.png     320x320  the same mark, white on transparent
//   showcase-1.png     1600x1000  mention @three.ws on an issue
//   showcase-2.png     1600x1000  what the agent posts back in its session
//   showcase-3.png     1600x1000  the model: 3D viewer, AR and GLB
//
//   node scripts/linear-listing-assets.mjs [--glb <url>] [--prompt "<text>"]
//
// Linear asks for designed images rather than raw screenshots, so the showcases
// are composed here. The model in them is never a mock-up: the script asks the
// production renderer (/api/render/glb) for a transparent render of a real Forge
// GLB and places that image. The defaults are the lighthouse the /integrations/linear
// page shows; pass --glb and --prompt to rebuild the set around another model.
//
// The color icon is a full-bleed square: the directory draws its own rounded
// frame, and a pre-rounded tile would show a second set of corners inside it.
//
// Output: integrations/linear/assets/. The cube geometry is the one in
// assets/icon.svg (via scripts/build-openai-icons.mjs) so the listing icon and
// the site icon stay one mark.

import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'integrations', 'linear', 'assets');
const ORIGIN = process.env.THREE_WS_ORIGIN || 'https://three.ws';

const { values: args } = parseArgs({
	options: {
		glb: { type: 'string', default: `${ORIGIN}/cdn/forge/anon/fb4e585f-e77a-461f-a9f0-522fe4e0289e.glb` },
		prompt: { type: 'string', default: 'a low-poly lighthouse on a rocky island' },
	},
});

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const PROMPT = esc(args.prompt);

// ---------------------------------------------------------------------------
// The mark

const GRADIENTS = `
	<linearGradient id="top" x1="32" y1="10" x2="32" y2="32" gradientUnits="userSpaceOnUse">
		<stop offset="0" stop-color="#7DD3FC"/><stop offset="1" stop-color="#38BDF8"/>
	</linearGradient>
	<linearGradient id="left" x1="14" y1="22" x2="32" y2="54" gradientUnits="userSpaceOnUse">
		<stop offset="0" stop-color="#2563EB"/><stop offset="1" stop-color="#1E40AF"/>
	</linearGradient>
	<linearGradient id="right" x1="50" y1="22" x2="32" y2="54" gradientUnits="userSpaceOnUse">
		<stop offset="0" stop-color="#0EA5E9"/><stop offset="1" stop-color="#0369A1"/>
	</linearGradient>
	<linearGradient id="bg" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
		<stop offset="0" stop-color="#0E1116"/><stop offset="1" stop-color="#1B2330"/>
	</linearGradient>`;

const CUBE_FACES = {
	top: 'M32 11 L51 21.5 L32 32 L13 21.5 Z',
	left: 'M13 21.5 L32 32 L32 53 L13 42.5 Z',
	right: 'M51 21.5 L32 32 L32 53 L51 42.5 Z',
};

function colorMark(size, { tile = true, radius = 14 } = {}) {
	const faces = Object.entries(CUBE_FACES)
		.map(([id, d]) => `<path d="${d}" fill="url(#${id})"/>`)
		.join('');
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">
		<defs>${GRADIENTS}</defs>
		${tile ? `<rect width="64" height="64" rx="${radius}" fill="url(#bg)"/>` : ''}
		<g stroke="#0B0E13" stroke-width="1.25" stroke-linejoin="round">${faces}</g>
	</svg>`;
}

// Monochrome: the three faces in white at three opacities, separated by gaps
// cut with the same stroke the color mark uses, so it still reads as a cube.
function whiteMark(size) {
	const shades = { top: 1, left: 0.62, right: 0.82 };
	const faces = Object.entries(CUBE_FACES)
		.map(([id, d]) => `<path d="${d}" fill="#fff" fill-opacity="${shades[id]}"/>`)
		.join('');
	const cuts = Object.values(CUBE_FACES)
		.map((d) => `<path d="${d}" fill="none" stroke="#000" stroke-width="1.6" stroke-linejoin="round"/>`)
		.join('');
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="4 4 56 56">
		<defs><mask id="gap"><rect x="0" y="0" width="64" height="64" fill="#fff"/>${cuts}</mask></defs>
		<g mask="url(#gap)">${faces}</g>
	</svg>`;
}

// ---------------------------------------------------------------------------
// Shared showcase styles

function fontFace(file, family, weight = '100 900') {
	const b64 = readFileSync(join(ROOT, 'public', 'fonts', file)).toString('base64');
	return `@font-face{font-family:'${family}';src:url(data:font/woff2;base64,${b64}) format('woff2');font-weight:${weight};font-display:block}`;
}

const STYLE = `
${fontFace('inter-latin.woff2', 'Inter')}
${fontFace('jetbrains-mono-latin.woff2', 'JetBrains Mono')}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1600px;height:1000px;overflow:hidden}
body{font-family:Inter,system-ui,sans-serif;color:#eceef2;-webkit-font-smoothing:antialiased;
	background:radial-gradient(1200px 800px at 85% 10%,rgba(94,106,210,.32),transparent 60%),
		radial-gradient(900px 700px at 0% 100%,rgba(14,165,233,.16),transparent 60%),#0b0c10}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgba(255,255,255,.035) 1px,transparent 1px),
	linear-gradient(90deg,rgba(255,255,255,.035) 1px,transparent 1px);background-size:64px 64px;
	mask-image:radial-gradient(1000px 700px at 70% 40%,#000 20%,transparent 75%)}
.slide{position:relative;display:grid;grid-template-columns:560px 1fr;gap:56px;height:100%;padding:96px 88px}
.copy{display:flex;flex-direction:column;justify-content:center;gap:28px}
.brand{display:flex;align-items:center;gap:14px;font-weight:600;font-size:22px;letter-spacing:-.01em;color:#c9ccd6}
.brand svg{flex:none}
.kicker{font:500 18px 'JetBrains Mono',monospace;color:#8f97f0;letter-spacing:.02em;text-transform:uppercase}
h1{font-size:62px;line-height:1.04;letter-spacing:-.035em;font-weight:700;color:#fff}
.lede{font-size:24px;line-height:1.5;color:#a8adbb;max-width:30ch}
.chips{display:flex;flex-wrap:wrap;gap:10px}
.chip{font-size:17px;font-weight:500;color:#d6d9e2;padding:9px 16px;border-radius:999px;border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.04)}
.stage{position:relative;display:flex;align-items:center;justify-content:center}
.card{background:linear-gradient(180deg,#17181f,#121319);border:1px solid rgba(255,255,255,.09);border-radius:20px;
	box-shadow:0 40px 120px rgba(0,0,0,.55),0 0 0 1px rgba(0,0,0,.4) inset}
.issue{width:820px;padding:30px 34px}
.issue__head{display:flex;align-items:center;gap:12px;font:500 16px 'JetBrains Mono',monospace;color:#8b90a0}
.status{width:16px;height:16px;border-radius:50%;border:2.5px solid #e2b33c;border-right-color:transparent;transform:rotate(45deg)}
.issue h2{font-size:30px;letter-spacing:-.02em;font-weight:650;margin:14px 0 8px}
.issue__desc{font-size:18px;line-height:1.55;color:#9da2b1}
.thread{margin-top:22px;border-top:1px solid rgba(255,255,255,.07);padding-top:20px;display:flex;flex-direction:column;gap:18px}
.msg{display:grid;grid-template-columns:40px 1fr;gap:14px}
.avatar{width:40px;height:40px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:16px;color:#fff;background:#7c5cd6}
.avatar--app{background:#0e1116;border:1px solid rgba(255,255,255,.12)}
.who{font-size:16px;font-weight:600;color:#e6e8ee;display:flex;align-items:center;gap:8px;margin-bottom:6px}
.who time{font-weight:400;color:#6f7484}
.badge{font-size:12px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;padding:3px 8px;border-radius:6px;background:rgba(94,106,210,.22);color:#b6bcff}
.body{font-size:19px;line-height:1.5;color:#d3d6df}
.mention{color:#a7afff;background:rgba(94,106,210,.18);padding:1px 6px;border-radius:6px;font-weight:600}
.steps{list-style:none;display:flex;flex-direction:column;gap:10px;margin:4px 0 12px}
.step{display:flex;gap:12px;align-items:flex-start;font-size:17px;line-height:1.45;color:#b9bdca}
.dot{flex:none;width:22px;height:22px;border-radius:50%;margin-top:1px;display:grid;place-items:center;font-size:12px;font-weight:700}
.dot--thought{background:rgba(255,255,255,.08);color:#a3a8b8}
.dot--action{background:rgba(14,165,233,.2);color:#7dd3fc}
.dot--done{background:rgba(52,199,123,.2);color:#6ee7a8}
.verb{color:#e6e8ee;font-weight:600}
.ok{font:500 14px 'JetBrains Mono',monospace;color:#6ee7a8;margin-left:6px}
.thumb{display:flex;gap:18px;align-items:center;padding:14px;border-radius:14px;background:#0d0e13;border:1px solid rgba(255,255,255,.07)}
.thumb__img{width:150px;height:150px;border-radius:10px;flex:none;background:radial-gradient(circle at 50% 40%,#252a3a,#0f1117 70%);display:grid;place-items:center;overflow:hidden}
.thumb__img img{width:118%;height:118%;object-fit:contain}
.links{display:flex;flex-wrap:wrap;gap:10px}
.link{font-size:16px;font-weight:600;color:#c4c9ff;padding:8px 14px;border-radius:10px;background:rgba(94,106,210,.16);border:1px solid rgba(94,106,210,.32)}
.attach{display:flex;gap:14px;align-items:center;padding:14px 18px;border-radius:14px;border:1px solid rgba(255,255,255,.09);background:#14151b}
.attach__t{font-size:17px;font-weight:600;color:#e6e8ee}
.attach__s{font-size:15px;color:#7f8494;margin-top:2px}
`;

function page(body) {
	return `<!doctype html><html><head><meta charset="utf-8"><style>${STYLE}</style></head><body><div class="grid"></div>${body}</body></html>`;
}

const brand = `<div class="brand">${colorMark(40)}three.ws for Linear</div>`;
const appAvatar = `<span class="avatar avatar--app">${colorMark(30, { tile: false })}</span>`;

function showcaseMention(model) {
	return page(`<main class="slide">
		<section class="copy">
			${brand}
			<p class="kicker">Mention or delegate</p>
			<h1>Ask for a 3D model right on the issue.</h1>
			<p class="lede">Mention @three.ws with what you need, or delegate the issue to it. The model comes back in the thread.</p>
			<div class="chips"><span class="chip">@three.ws</span><span class="chip">Delegate</span><span class="chip">--draft</span><span class="chip">--high</span></div>
		</section>
		<section class="stage">
			<article class="card issue">
				<div class="issue__head"><span class="status"></span>ART-42 · In Progress</div>
				<h2>Hero prop for the onboarding scene</h2>
				<p class="issue__desc">The welcome screen needs one hero object in the brand palette. Stylized, readable at small sizes.</p>
				<div class="thread">
					<div class="msg"><span class="avatar">MK</span><div>
						<p class="who">Maya <time>2 min ago</time></p>
						<p class="body"><span class="mention">@three.ws</span> ${PROMPT}</p>
					</div></div>
					<div class="msg">${appAvatar}<div>
						<p class="who">three.ws <span class="badge">Agent</span></p>
						<ul class="steps">
							<li class="step"><span class="dot dot--thought">…</span><span>Making a 3D model from your comment. It usually takes about two minutes.</span></li>
							<li class="step"><span class="dot dot--action">↗</span><span><span class="verb">Generated 3D model</span> ${PROMPT}<span class="ok">GLB ready</span></span></li>
						</ul>
						<div class="thumb"><div class="thumb__img"><img src="${model}" alt=""></div>
							<div><p class="body" style="font-weight:600;color:#fff;margin-bottom:12px">Your 3D model is ready</p>
							<div class="links"><span class="link">Open in 3D</span><span class="link">View in AR</span><span class="link">Download GLB</span></div></div>
						</div>
					</div></div>
				</div>
			</article>
		</section>
	</main>`);
}

function showcaseSession() {
	const row = (dot, cls, verb, text, extra = '') =>
		`<li class="step" style="font-size:20px;gap:16px"><span class="dot dot--${cls}" style="width:30px;height:30px;font-size:14px">${dot}</span><span><span class="verb">${verb}</span> ${text}${extra}</span></li>`;
	return page(`<main class="slide">
		<section class="copy">
			${brand}
			<p class="kicker">Agent session</p>
			<h1>Every step shows up in Linear.</h1>
			<p class="lede">three.ws reports what it is doing as it works, then answers with the model. Reply in the thread to refine it, or stop it at any time.</p>
			<div class="chips"><span class="chip">Thought</span><span class="chip">Action</span><span class="chip">Response</span><span class="chip">Stop</span></div>
		</section>
		<section class="stage">
			<article class="card issue" style="width:800px;padding:36px 40px">
				<div class="issue__head" style="justify-content:space-between"><span style="display:flex;gap:12px;align-items:center">${appAvatar}<span style="font:600 20px Inter;color:#fff">three.ws</span><span class="badge">Agent</span></span><span>ART-42</span></div>
				<ul class="steps" style="gap:22px;margin:30px 0 28px">
					${row('…', 'thought', 'Thinking', `Making a 3D model from your comment: <strong style="color:#fff">${PROMPT}</strong>.`)}
					${row('↗', 'action', 'Generated 3D model', PROMPT, '<span class="ok">GLB ready</span>')}
					${row('✓', 'done', 'Response', 'Your 3D model is ready, with a viewer, AR and the GLB file.')}
				</ul>
				<div style="border-top:1px solid rgba(255,255,255,.07);padding-top:24px">
					<p style="font:500 15px 'JetBrains Mono',monospace;color:#7f8494;text-transform:uppercase;letter-spacing:.04em;margin-bottom:14px">Session links</p>
					<div class="links"><span class="link">Open in 3D</span><span class="link">View in AR</span><span class="link">Download GLB</span></div>
				</div>
				<div style="margin-top:26px;border-top:1px solid rgba(255,255,255,.07);padding-top:24px">
					<p style="font:500 15px 'JetBrains Mono',monospace;color:#7f8494;text-transform:uppercase;letter-spacing:.04em;margin-bottom:14px">Reply to refine</p>
					<div class="msg"><span class="avatar">MK</span><div><p class="body">Make the roof deep blue and add a small boat.</p></div></div>
				</div>
			</article>
		</section>
	</main>`);
}

function showcaseModel(model, iconUrl) {
	return page(`<main class="slide">
		<section class="copy">
			${brand}
			<p class="kicker">The result</p>
			<h1>A real model, attached to the issue.</h1>
			<p class="lede">Turn it in the 3D viewer, place it in your room with AR, or download the GLB for your engine. It is saved to your three.ws account.</p>
			<div class="chips"><span class="chip">GLB</span><span class="chip">AR</span><span class="chip">Free Forge lane</span></div>
		</section>
		<section class="stage" style="flex-direction:column;gap:26px">
			<div class="card" style="width:820px;height:600px;position:relative;overflow:hidden;background:radial-gradient(circle at 50% 38%,#262c40,#101219 72%)">
				<img src="${model}" alt="" style="position:absolute;left:50%;top:20px;width:500px;height:500px;transform:translateX(-50%);object-fit:contain;-webkit-mask-image:radial-gradient(closest-side,#000 82%,transparent 100%);mask-image:radial-gradient(closest-side,#000 82%,transparent 100%)">
				<div class="links" style="position:absolute;left:28px;bottom:26px"><span class="link">Open in 3D</span><span class="link">View in AR</span><span class="link">Download GLB</span></div>
			</div>
			<div class="attach" style="width:820px"><img src="${iconUrl}" width="40" height="40" style="border-radius:10px" alt="">
				<div><p class="attach__t">3D model: ${PROMPT}</p><p class="attach__s">three.ws · 3D viewer, AR and GLB</p></div>
			</div>
		</section>
	</main>`);
}

// ---------------------------------------------------------------------------

async function fetchModelRender(glb) {
	const url = `${ORIGIN}/api/render/glb?glbUrl=${encodeURIComponent(glb)}&width=1200&height=1200&background=transparent`;
	const r = await fetch(url, { signal: AbortSignal.timeout(120_000) });
	if (!r.ok) throw new Error(`render failed: ${r.status} ${await r.text().catch(() => '')}`.trim());
	const type = r.headers.get('content-type') || '';
	if (!type.startsWith('image/')) throw new Error(`render returned ${type || 'no content type'}, expected an image`);
	return `data:${type};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`;
}

async function shoot(browser, { file, html, width, height, transparent = false }) {
	const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
	await page.setContent(html, { waitUntil: 'load' });
	await page.evaluate(() => document.fonts.ready);
	const out = join(OUT, file);
	await page.screenshot({ path: out, omitBackground: transparent, clip: { x: 0, y: 0, width, height } });
	await page.close();
	console.log(`wrote ${relative(ROOT, out)} (${width}x${height})`);
}

const iconPage = (svg, bg) =>
	`<!doctype html><html><head><style>html,body{margin:0;width:320px;height:320px;background:${bg}}svg{display:block}</style></head><body>${svg}</body></html>`;

mkdirSync(OUT, { recursive: true });
console.log(`rendering ${args.glb}`);
const model = await fetchModelRender(args.glb);
const iconData = `data:image/png;base64,${readFileSync(join(ROOT, 'public', 'brand', 'three-ws-app-icon-512.png')).toString('base64')}`;

const browser = await chromium.launch();
try {
	await shoot(browser, { file: 'icon-color.png', html: iconPage(colorMark(320, { radius: 0 }), 'transparent'), width: 320, height: 320, transparent: true });
	await shoot(browser, { file: 'icon-white.png', html: iconPage(whiteMark(320), 'transparent'), width: 320, height: 320, transparent: true });
	await shoot(browser, { file: 'showcase-1.png', html: showcaseMention(model), width: 1600, height: 1000 });
	await shoot(browser, { file: 'showcase-2.png', html: showcaseSession(), width: 1600, height: 1000 });
	await shoot(browser, { file: 'showcase-3.png', html: showcaseModel(model, iconData), width: 1600, height: 1000 });
} finally {
	await browser.close();
}
