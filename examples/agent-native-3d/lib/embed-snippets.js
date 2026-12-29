// Builders for the copy-paste embed code three.ws hands out for a model.
//
// Three flavours, all real:
//   • iframe        — points at /forge/embed?src=<glb>, the zero-dependency
//                     three.ws viewer page (orbit + AR + branding). Drops onto
//                     any site with no scripts on the host page.
//   • web component — a <model-viewer> snippet for builders who want the model
//                     inline in their own DOM with their own controls.
//   • agent-3d       — the platform's own <agent-3d viewer> web component
//                     (@three-ws/avatar), pinned to the current major CDN
//                     channel. `viewer` is a pure-3D mode: no chat chrome,
//                     just the framed, orbitable model.

import { buildEmbedCredit } from './embed-credit.js';
import { truncateChars } from './safe-text.js';

const ORIGIN = 'https://three.ws';
const MODEL_VIEWER_CDN =
	'https://cdn.jsdelivr.net/npm/@google/model-viewer@4.4.0/dist/model-viewer.min.js';
// Forge web GLBs are written with EXT_meshopt_compression, and model-viewer
// leaves the meshopt decoder unset unless the page names one before the
// element loads. This is a classic-script build of the decoder, served from
// three.ws.
const MESHOPT_DECODER = `${ORIGIN}/vendor/meshopt_decoder.js`;
// Major-version CDN channel: follows minor and patch releases automatically.
const AGENT_3D_CDN = `${ORIGIN}/agent-3d/1/agent-3d.js`;

export const EMBED_SIZES = [
	{ id: 'wide', label: '16 : 9', w: 640, h: 360, ratio: '16 / 9' },
	{ id: 'square', label: 'Square', w: 480, h: 480, ratio: '1 / 1' },
	{ id: 'portrait', label: '4 : 5', w: 432, h: 540, ratio: '4 / 5' },
];

export function embedSize(sizeId) {
	return EMBED_SIZES.find((s) => s.id === sizeId) || EMBED_SIZES[0];
}

// The stage behind the model. `dark` is the default and adds nothing to the
// iframe URL. `transparent` lets the host page show through; `light` suits
// white sites. The /forge/embed page reads the same `bg` values.
export const EMBED_BACKGROUNDS = [
	{ id: 'dark', label: 'Dark', color: '#0b0b0b' },
	{ id: 'light', label: 'Light', color: '#f4f4f5' },
	{ id: 'transparent', label: 'Transparent', color: 'transparent' },
];

export function embedBackground(bgId) {
	return EMBED_BACKGROUNDS.find((b) => b.id === bgId) || EMBED_BACKGROUNDS[0];
}

// A JavaScript string literal for text pasted inside an inline <script>.
// JSON.stringify handles quotes, backslashes, newlines and lone surrogates;
// escaping "<" stops a prompt holding "</script>" from closing the script, and
// the two line separators are escaped for engines that predate ES2019.
export function jsString(s) {
	return JSON.stringify(String(s ?? ''))
		.replace(/</g, '\\u003c')
		.replace(/\u2028/g, '\\u2028')
		.replace(/\u2029/g, '\\u2029');
}

export function escEmbed(s) {
	return String(s ?? '').replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
	);
}

// Forge's download href is already a public hosted URL; resolve relatives
// against the prod origin so a copied snippet works off-site.
export function absoluteGlb(url) {
	if (!url) return '';
	try {
		return new URL(url, ORIGIN).href;
	} catch {
		return url;
	}
}

function embedQuery(glbUrl, title, bg) {
	const q = new URLSearchParams({ src: glbUrl });
	if (title) q.set('title', truncateChars(title, 120));
	const b = embedBackground(bg);
	if (b.id !== 'dark') q.set('bg', b.id);
	return q.toString();
}

// Absolute viewer URL for the copyable snippet and the "open standalone" link.
export function embedPageUrl(glbUrl, title, opts = {}) {
	return `${ORIGIN}/forge/embed?${embedQuery(glbUrl, title, opts.bg)}`;
}

// Same viewer at its file path on the *current* origin, so an in-panel live
// preview also renders in local dev, where /forge/embed is not routed.
export function embedPreviewUrl(glbUrl, title, origin, opts = {}) {
	const o = origin || (typeof location !== 'undefined' ? location.origin : ORIGIN);
	return `${o}/forge-embed.html?${embedQuery(glbUrl, title, opts.bg)}`;
}

// The visible credit line under every model snippet: the model's name links to
// its standalone viewer, "three.ws" links to the Forge. See buildEmbedCredit.
export function buildModelCredit(glbUrl, title) {
	const name = String(title || '').trim();
	return buildEmbedCredit({
		href: `${ORIGIN}/forge`,
		text: name ? 'forged on' : '3D model forged on',
		subject: name,
		subjectHref: embedPageUrl(glbUrl, name),
	});
}

export function buildIframeSnippet(glbUrl, title, sizeId, opts = {}) {
	const s = embedSize(sizeId);
	const b = embedBackground(opts.bg);
	const src = embedPageUrl(glbUrl, title, { bg: b.id });
	// A transparent viewer inside an iframe with a colour of its own would
	// still paint a box, so the frame is told to be clear as well.
	const clear = b.id === 'transparent' ? ';background:transparent' : '';
	return (
		`<iframe src="${escEmbed(src)}"\n` +
		`        width="${s.w}" height="${s.h}"\n` +
		`        style="border:0;border-radius:14px;max-width:100%${clear}"\n` +
		`        allow="xr-spatial-tracking; fullscreen"\n` +
		`        loading="lazy" title="${escEmbed(title || '3D model forged on three.ws')}">` +
		`</iframe>\n` +
		buildModelCredit(glbUrl, title)
	);
}

export function buildWebComponentSnippet(glbUrl, title, sizeId, opts = {}) {
	const s = embedSize(sizeId);
	const b = embedBackground(opts.bg);
	const alt = escEmbed(title || '3D model forged on three.ws');
	return (
		`<!-- once per page: the decoder line lets model-viewer open compressed GLBs -->\n` +
		`<script>\n` +
		`  self.ModelViewerElement = self.ModelViewerElement || {};\n` +
		`  self.ModelViewerElement.meshoptDecoderLocation = '${MESHOPT_DECODER}';\n` +
		`</scr` +
		`ipt>\n` +
		`<script type="module"\n` +
		`  src="${MODEL_VIEWER_CDN}"></scr` +
		`ipt>\n\n` +
		`<model-viewer\n` +
		`  src="${escEmbed(glbUrl)}"\n` +
		`  alt="${alt}"\n` +
		`  camera-controls auto-rotate ar\n` +
		`  tone-mapping="aces"\n` +
		`  environment-image="${ORIGIN}/hdri/studio-mobile.hdr"\n` +
		`  exposure="1.5"\n` +
		`  shadow-intensity="1" shadow-softness="0.9"\n` +
		`  style="width:${s.w}px;height:${s.h}px;max-width:100%;background:${b.color};border-radius:14px">` +
		`\n</model-viewer>\n` +
		buildModelCredit(glbUrl, title)
	);
}

// <agent-3d viewer>: the three.ws component instead of a third-party one.
// `viewer` drops the chat chrome for a pure, orbitable 3D embed.
export function buildAgentThreeDSnippet(glbUrl, title, sizeId, opts = {}) {
	const s = embedSize(sizeId);
	const b = embedBackground(opts.bg);
	const alt = escEmbed(title || '3D model forged on three.ws');
	return (
		`<!-- once per page -->\n` +
		`<script type="module" src="${AGENT_3D_CDN}"></scr` +
		`ipt>\n\n` +
		`<agent-3d\n` +
		`  src="${escEmbed(glbUrl)}"\n` +
		`  aria-label="${alt}"\n` +
		`  viewer\n` +
		`  background="${b.color}"\n` +
		`  style="display:block;width:${s.w}px;height:${s.h}px;max-width:100%;border-radius:14px;overflow:hidden">` +
		`\n</agent-3d>\n` +
		buildModelCredit(glbUrl, title)
	);
}

// Snippets for a rigged creation, beyond the orbit-viewer embeds above. They
// use the "bring your own GLB" contracts of two npm packages:
//   • @three-ws/page-agent: AvatarStage + SpeechNarrator, see
//     page-agent-sdk/docs/guide-custom-avatars.md
//   • @three-ws/walk: createWalkCompanion({ avatars }) with an absolute URL,
//     see resolveAvatarUrl in walk-sdk/src/roster.js
// Any public https GLB URL works.

// @three-ws/page-agent — a rigged, lipsync-capable guide docked on the page.
// Requires a *rigged* GLB (skeleton + idle/talk clips or ARKit visemes) —
// the same requirement forge_avatar/rig_mesh already satisfy.
export function buildPageAgentSnippet(glbUrl, title) {
	const name = String(title || '').trim() || 'Your agent';
	return (
		`<!-- npm i @three-ws/page-agent three -->\n` +
		`<div id="guide" style="width:320px;height:420px"></div>\n` +
		`<script type="module">\n` +
		`  import { AvatarStage, SpeechNarrator } from '@three-ws/page-agent';\n\n` +
		`  const stage = new AvatarStage(document.getElementById('guide'), { background: 'transparent' });\n` +
		`  await stage.load(${jsString(glbUrl)}, { framing: 'upper' });\n\n` +
		`  const narrator = new SpeechNarrator(stage);\n` +
		`  narrator.setAgent({ voice: { lang: 'en-US', rate: 1.0, pitch: 1.0 } });\n` +
		`  await narrator.speak(${jsString(`Hi, I'm ${name}, forged on three.ws.`)});\n` +
		`</script>`
	);
}

// @three-ws/walk — an idling corner companion the visitor can detach into a
// full-page playground. `avatars` overrides the built-in roster with one
// custom entry (rig:'shared' retargets idle/walk/wave from the platform's
// shared clip library, matching forge_avatar/rig_mesh output). The clip
// manifest and fallback avatars load from three.ws, since the host site serves
// none of them, and enable() on a first visit is what mounts it: bootstrap()
// alone mounts only for ?walk=1 or a visitor who turned it on before.
export function buildWalkCompanionSnippet(glbUrl, title) {
	const name = String(title || '').trim() || 'Your avatar';
	return (
		`<!-- npm i @three-ws/walk three -->\n` +
		`<script type="module">\n` +
		`  import { createWalkCompanion } from '@three-ws/walk';\n\n` +
		`  const walk = createWalkCompanion({\n` +
		`    defaultAvatarId: 'mine',\n` +
		`    // The shared idle/walk/wave clips and fallback avatars come from three.ws.\n` +
		`    assetBase: '${ORIGIN}',\n` +
		`    manifestUrl: '${ORIGIN}/animations/manifest.json',\n` +
		`    avatars: [{\n` +
		`      id: 'mine', name: ${jsString(name)}, emoji: '✨', category: 'Yours',\n` +
		`      asset: ${jsString(glbUrl)}, source: 'static', rig: 'shared',\n` +
		`      clips: { idle: 'idle', walk: 'av-walk-feminine', run: 'av-walk-feminine', wave: 'wave', jump: 'jump' },\n` +
		`      tags: ['custom'],\n` +
		`    }],\n` +
		`  });\n` +
		`  // Shown on a first visit; after that the visitor's own open/closed choice stands.\n` +
		`  if (localStorage.getItem('walk:companion:enabled') === null) walk.enable();\n` +
		`  else walk.bootstrap();\n` +
		`</script>`
	);
}
