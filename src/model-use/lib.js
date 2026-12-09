// "Use it anywhere": pure helpers for the per-model distribution studio at
// /m/:id/use (pages/model-use.html, src/model-use/page.js).
//
// Everything here is DOM-free so it is unit tested (tests/model-use.test.js)
// and shared by the page and any other surface that wants the same snippets.
// The iframe / <model-viewer> / <agent-3d> builders are NOT reimplemented: they
// come from src/forge-embed-snippets.js, the single source of truth every embed
// surface on the platform already uses.

import { escEmbed, absoluteGlb } from '../forge-embed-snippets.js';
import { xIntentUrl, linkedinShareUrl, teamsShareUrl, withShareUtm } from '../shared/share-targets.js';

export const ORIGIN = 'https://three.ws';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODEL_VIEWER_NPM = '@google/model-viewer';

/** The creation id in /m/:id/use, or null. */
export function useModelIdFromPath(pathname) {
	const m = /^\/m\/([^/]+)\/use\/?$/.exec(String(pathname || ''));
	return m && UUID_RE.test(m[1]) ? m[1].toLowerCase() : null;
}

/** The five destinations the studio is organised by, in nav order. */
export const DESTINATIONS = Object.freeze([
	{ id: 'website', label: 'Website', blurb: 'Any site, any framework, any site builder.' },
	{ id: 'social', label: 'Social', blurb: 'Video, GIF and a link that unfurls everywhere.' },
	{ id: 'phone', label: 'Phone', blurb: 'AR in your room, wallpapers and stickers.' },
	{ id: 'apps', label: 'Apps & docs', blurb: 'Slides, READMEs, Notion and email.' },
	{ id: 'games', label: 'Games & print', blurb: 'Game engines, Minecraft and 3D printing.' },
]);

export function destinationFromHash(hash) {
	const id = String(hash || '').replace(/^#/, '');
	return DESTINATIONS.some((d) => d.id === id) ? id : DESTINATIONS[0].id;
}

// ── Public URLs for one creation ────────────────────────────────────────────

export function modelPageUrl(id) {
	return `${ORIGIN}/m/${id}`;
}

/** The link that unfurls with a live viewer (oEmbed) in Notion, Discord, Slack. */
export function shareLinkUrl(id) {
	return `${ORIGIN}/forge/share/${id}`;
}

/** Server-rendered 1200x630 PNG of the model (api/forge-og). */
export function modelImageUrl(id) {
	return `${ORIGIN}/api/forge/${id}/og`;
}

/**
 * The AR launcher (api/ar.js): Android goes straight into Scene Viewer, iOS
 * into a Quick Look page that builds a real USDZ. A QR code points here.
 */
export function arLaunchUrl(glbUrl, title) {
	const q = new URLSearchParams({ src: absoluteGlb(glbUrl) });
	if (title) q.set('title', String(title).slice(0, 120));
	return `${ORIGIN}/api/ar?${q}`;
}

// ── Embed viewer options ────────────────────────────────────────────────────

export const EMBED_BACKGROUNDS = Object.freeze([
	{ id: 'dark', label: 'Dark' },
	{ id: 'light', label: 'Light' },
	{ id: 'transparent', label: 'Transparent' },
]);

export const DEFAULT_EMBED_OPTIONS = Object.freeze({ bg: 'dark', rotate: true, ar: true, brand: true });

/**
 * /forge/embed URL with the viewer options the page understands
 * (pages/forge-embed.html): bg, rotate=0, ar=0, brand=0. Defaults are omitted
 * so the common case stays the short URL.
 */
export function embedViewerUrl(glbUrl, { title = '', bg = 'dark', rotate = true, ar = true, brand = true } = {}, origin = ORIGIN) {
	const q = new URLSearchParams({ src: absoluteGlb(glbUrl) });
	if (title) q.set('title', String(title).slice(0, 120));
	if (bg && bg !== 'dark' && EMBED_BACKGROUNDS.some((b) => b.id === bg)) q.set('bg', bg);
	if (!rotate) q.set('rotate', '0');
	if (!ar) q.set('ar', '0');
	if (!brand) q.set('brand', '0');
	const path = origin === ORIGIN ? '/forge/embed' : '/forge-embed.html';
	return `${origin}${path}?${q}`;
}

/** Responsive iframe: fills its container's width at a fixed aspect ratio. */
export function responsiveIframeSnippet(glbUrl, opts = {}) {
	const title = opts.title || '3D model forged on three.ws';
	const ratio = opts.ratio || '16 / 9';
	return (
		`<iframe src="${escEmbed(embedViewerUrl(glbUrl, opts))}"\n` +
		`  style="width:100%;aspect-ratio:${ratio};border:0;border-radius:14px"\n` +
		`  allow="xr-spatial-tracking; fullscreen; web-share"\n` +
		`  loading="lazy" title="${escEmbed(title)}"></iframe>`
	);
}

function mvAttrs(glbUrl, { title = '', rotate = true, ar = true } = {}) {
	return {
		src: absoluteGlb(glbUrl),
		alt: title || '3D model forged on three.ws',
		flags: ['camera-controls', rotate ? 'auto-rotate' : '', ar ? 'ar' : ''].filter(Boolean),
	};
}

/** React / Next.js: model-viewer is client-only, so it is imported in an effect. */
export function reactSnippet(glbUrl, opts = {}) {
	const a = mvAttrs(glbUrl, opts);
	const flags = a.flags.map((f) => `\n      ${f}`).join('');
	return (
		`// npm i ${MODEL_VIEWER_NPM}\n` +
		`'use client';\n` +
		`import { useEffect } from 'react';\n\n` +
		`export default function Model3D() {\n` +
		`  useEffect(() => { import('${MODEL_VIEWER_NPM}'); }, []);\n` +
		`  return (\n` +
		`    <model-viewer\n` +
		`      src="${escEmbed(a.src)}"\n` +
		`      alt="${escEmbed(a.alt)}"${flags}\n` +
		`      style={{ width: '100%', height: 480 }}\n` +
		`    />\n` +
		`  );\n` +
		`}`
	);
}

export function vueSnippet(glbUrl, opts = {}) {
	const a = mvAttrs(glbUrl, opts);
	return (
		`<!-- npm i ${MODEL_VIEWER_NPM}\n` +
		`     vite.config: vue({ template: { compilerOptions: { isCustomElement: (t) => t === 'model-viewer' } } }) -->\n` +
		`<script setup>\n` +
		`import { onMounted } from 'vue';\n` +
		`onMounted(() => import('${MODEL_VIEWER_NPM}'));\n` +
		`</script>\n\n` +
		`<template>\n` +
		`  <model-viewer\n` +
		`    src="${escEmbed(a.src)}"\n` +
		`    alt="${escEmbed(a.alt)}"\n` +
		`    ${a.flags.join(' ')}\n` +
		`    style="width: 100%; height: 480px"\n` +
		`  />\n` +
		`</template>`
	);
}

export function svelteSnippet(glbUrl, opts = {}) {
	const a = mvAttrs(glbUrl, opts);
	return (
		`<!-- npm i ${MODEL_VIEWER_NPM} -->\n` +
		`<script>\n` +
		`  import { onMount } from 'svelte';\n` +
		`  onMount(() => import('${MODEL_VIEWER_NPM}'));\n` +
		`</script>\n\n` +
		`<model-viewer\n` +
		`  src="${escEmbed(a.src)}"\n` +
		`  alt="${escEmbed(a.alt)}"\n` +
		`  ${a.flags.join(' ')}\n` +
		`  style="width: 100%; height: 480px"\n` +
		`></model-viewer>`
	);
}

/** three.js / React Three Fiber: the raw GLB in your own scene. */
export function r3fSnippet(glbUrl) {
	const src = absoluteGlb(glbUrl);
	return (
		`// npm i three @react-three/fiber @react-three/drei\n` +
		`import { Canvas } from '@react-three/fiber';\n` +
		`import { OrbitControls, Stage, useGLTF } from '@react-three/drei';\n\n` +
		`const URL = '${src}';\n\n` +
		`function Model() {\n` +
		`  const { scene } = useGLTF(URL);\n` +
		`  return <primitive object={scene} />;\n` +
		`}\n\n` +
		`export default function Scene() {\n` +
		`  return (\n` +
		`    <Canvas camera={{ position: [0, 1, 3], fov: 40 }}>\n` +
		`      <Stage environment="city"><Model /></Stage>\n` +
		`      <OrbitControls autoRotate makeDefault />\n` +
		`    </Canvas>\n` +
		`  );\n` +
		`}\n\n` +
		`useGLTF.preload(URL);`
	);
}

export function aframeSnippet(glbUrl) {
	const src = escEmbed(absoluteGlb(glbUrl));
	return (
		`<script src="https://aframe.io/releases/1.7.1/aframe.min.js"></scr` +
		`ipt>\n\n` +
		`<a-scene>\n` +
		`  <a-assets><a-asset-item id="model" src="${src}"></a-asset-item></a-assets>\n` +
		`  <a-entity gltf-model="#model" position="0 1 -3"\n` +
		`            animation="property: rotation; to: 0 360 0; loop: true; dur: 12000; easing: linear"></a-entity>\n` +
		`  <a-sky color="#101014"></a-sky>\n` +
		`</a-scene>`
	);
}

// ── Site builders ───────────────────────────────────────────────────────────
// `paste` names what the user pastes: 'iframe' (the responsive iframe snippet)
// or 'link' (the share link, which auto-embeds through oEmbed or a URL embed).

export const SITE_BUILDERS = Object.freeze([
	{ id: 'wordpress', name: 'WordPress', paste: 'iframe', steps: ['Edit the page and add a Custom HTML block.', 'Paste the embed code.', 'Preview, then Update.'] },
	{ id: 'webflow', name: 'Webflow', paste: 'iframe', steps: ['Drag an Embed element (Add panel, Components) onto the canvas.', 'Paste the embed code and Save & Close.', 'Publish to see it live; the Designer shows a placeholder.'] },
	{ id: 'framer', name: 'Framer', paste: 'iframe', steps: ['Insert, then Embed.', 'Set the type to HTML and paste the embed code.', 'Resize the frame; the model fills it.'] },
	{ id: 'squarespace', name: 'Squarespace', paste: 'iframe', steps: ['Add a Code block to the section.', 'Paste the embed code and leave Display Source off.', 'Save. Code blocks render on the live site and in preview.'] },
	{ id: 'wix', name: 'Wix', paste: 'iframe', steps: ['Add, then Embed Code, then Embed HTML.', 'Choose Code, paste the embed code, and Update.', 'Drag the frame to the size you want.'] },
	{ id: 'shopify', name: 'Shopify', paste: 'iframe', steps: ['Online Store, Themes, Customize.', 'Add a Custom Liquid section on the product or page template.', 'Paste the embed code and Save. For native 3D product media, use the three.ws Shopify app.'], link: { href: '/shopify-app', label: 'three.ws Shopify app' } },
	{ id: 'notion', name: 'Notion', paste: 'link', steps: ['Type /embed in a Notion page.', 'Paste the link and choose Embed link.', 'Drag the corner to resize the live viewer.'] },
	{ id: 'ghost', name: 'Ghost', paste: 'iframe', steps: ['In the editor, add an HTML card (type /html).', 'Paste the embed code.', 'Publish or Update.'] },
	{ id: 'carrd', name: 'Carrd', paste: 'iframe', steps: ['Add an Embed element, type Code, style Inline.', 'Paste the embed code.', 'Publish the site (embeds need a Pro plan).'] },
	{ id: 'github-pages', name: 'GitHub Pages / any HTML', paste: 'iframe', steps: ['Open the page’s .html or .md file.', 'Paste the embed code where the model should appear.', 'Commit and push.'] },
]);

// ── Social share intents ────────────────────────────────────────────────────

/**
 * Share-intent URLs for one model. X goes through xIntentUrl (weighted length
 * rule, enforced by tests/x-intent.test.js); every link carries a utm tag so
 * the share funnel can attribute the visit it brings back.
 */
export function socialTargets({ id, title }) {
	const url = withShareUtm(modelPageUrl(id), 'use-anywhere');
	const name = String(title || 'a 3D model').trim();
	const text = `I made "${name}" in 3D on three.ws. Spin it, or drop it in your room:`;
	const enc = encodeURIComponent;
	return [
		{ id: 'x', label: 'X', href: xIntentUrl({ text, url }) },
		{ id: 'reddit', label: 'Reddit', href: `https://www.reddit.com/submit?url=${enc(url)}&title=${enc(`${name} (3D, made on three.ws)`)}` },
		{ id: 'bluesky', label: 'Bluesky', href: `https://bsky.app/intent/compose?text=${enc(`${text} ${url}`)}` },
		{ id: 'threads', label: 'Threads', href: `https://www.threads.net/intent/post?text=${enc(`${text} ${url}`)}` },
		{ id: 'linkedin', label: 'LinkedIn', href: linkedinShareUrl(url) },
		{ id: 'facebook', label: 'Facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}` },
		{ id: 'whatsapp', label: 'WhatsApp', href: `https://wa.me/?text=${enc(`${text} ${url}`)}` },
		{ id: 'telegram', label: 'Telegram', href: `https://t.me/share/url?url=${enc(url)}&text=${enc(text)}` },
		{ id: 'teams', label: 'Teams', href: teamsShareUrl(url, `${name} on three.ws`) },
		{ id: 'email', label: 'Email', href: `mailto:?subject=${enc(`${name} in 3D`)}&body=${enc(`${text}\n\n${url}`)}` },
	];
}

// ── Media presets ───────────────────────────────────────────────────────────

/** Video outputs, in real encoded pixels (H.264 wants even dimensions). */
export const VIDEO_FORMATS = Object.freeze([
	{ id: 'vertical', label: '9:16', hint: 'TikTok, Reels, Shorts, Stories', width: 1080, height: 1920 },
	{ id: 'square', label: '1:1', hint: 'Feed posts on X, Instagram, LinkedIn', width: 1080, height: 1080 },
	{ id: 'wide', label: '16:9', hint: 'YouTube, sites, decks', width: 1920, height: 1080 },
]);

export const GIF_SIZES = Object.freeze([
	{ id: 's', label: '320', px: 320 },
	{ id: 'm', label: '480', px: 480 },
	{ id: 'l', label: '640', px: 640 },
]);

/** GIF frame delays are stored in 10 ms units, so 20 fps (50 ms) is exact. */
export const GIF_FPS = 20;
export const GIF_SECONDS = 3;
export const VIDEO_FPS = 30;
export const VIDEO_SECONDS = 6;

/** One seamless revolution at eye level: the loop GIFs, stickers and videos use. */
export const TURNTABLE_TRACK = Object.freeze([
	{ t: 0, theta: 0, phi: 76, radius: 1, fov: 1, ease: 'linear' },
	{ t: 1, theta: 360, phi: 76, radius: 1, fov: 1, ease: 'linear' },
]);

/**
 * Sample time for frame `i` of `count` in a loop: never reaches t=1, because
 * the frame at t=1 is the same picture as t=0 and would stutter the loop.
 */
export function loopT(i, count) {
	return count > 0 ? i / count : 0;
}

export function frameCount(seconds, fps) {
	return Math.max(2, Math.round((Number(seconds) || 0) * (Number(fps) || 0)));
}

export const BACKDROPS = Object.freeze([
	{ id: 'midnight', label: 'Midnight', stops: ['#1b1b28', '#111119', '#08080d'] },
	{ id: 'aurora', label: 'Aurora', stops: ['#0f2a3a', '#173d4a', '#3b2a5a'] },
	{ id: 'sunset', label: 'Sunset', stops: ['#ff9a62', '#c2457a', '#2b1840'] },
	{ id: 'ocean', label: 'Ocean', stops: ['#5ec8f2', '#2a6fb5', '#0b1d3a'] },
	{ id: 'mint', label: 'Mint', stops: ['#d9f7ea', '#9fe0c7', '#4aa58a'] },
	{ id: 'studio', label: 'Studio', stops: ['#f4f4f6', '#e4e4ea', '#c9c9d2'] },
]);

export function backdropById(id) {
	return BACKDROPS.find((b) => b.id === id) || BACKDROPS[0];
}

/**
 * Wallpaper presets. "This screen" is computed from the device at runtime
 * (wallpaperForScreen); the rest are current flagship native resolutions.
 */
export const WALLPAPER_SIZES = Object.freeze([
	{ id: 'iphone-pro-max', label: 'iPhone Pro Max', width: 1320, height: 2868 },
	{ id: 'iphone-pro', label: 'iPhone Pro', width: 1206, height: 2622 },
	{ id: 'iphone', label: 'iPhone', width: 1179, height: 2556 },
	{ id: 'pixel', label: 'Pixel', width: 1080, height: 2424 },
	{ id: 'galaxy', label: 'Galaxy S', width: 1080, height: 2340 },
	{ id: 'desktop-4k', label: 'Desktop 4K', width: 3840, height: 2160 },
	{ id: 'desktop', label: 'Desktop 1440p', width: 2560, height: 1440 },
]);

const MAX_RENDER_EDGE = 4096;

/** Exact physical-pixel size of the current screen, clamped to what WebGL renders. */
export function wallpaperForScreen(screenW, screenH, dpr) {
	const ratio = Math.max(1, Math.min(4, Number(dpr) || 1));
	let w = Math.round((Number(screenW) || 0) * ratio);
	let h = Math.round((Number(screenH) || 0) * ratio);
	if (!w || !h) return null;
	const scale = Math.min(1, MAX_RENDER_EDGE / Math.max(w, h));
	w = Math.round(w * scale);
	h = Math.round(h * scale);
	return { id: 'screen', label: 'This screen', width: w - (w % 2), height: h - (h % 2) };
}

/**
 * Vertical shift (fraction of frame height) for a wallpaper: a portrait lock
 * screen keeps its clock in the top third, so the model sits below centre.
 */
export function wallpaperShift(width, height) {
	return height > width ? 0.12 : 0;
}

/**
 * How much of a wallpaper the model fills (fraction of the frame, measured on
 * its real on-screen box): a lock screen keeps the top third for the clock and
 * the bottom for widgets, so the model takes about 48% of the height; a desktop
 * leaves room for icons on both sides. The width cap keeps wide models whole.
 */
export function wallpaperFill(width, height) {
	return height > width ? { fillX: 0.82, fillY: 0.48 } : { fillX: 0.5, fillY: 0.6 };
}

/**
 * Sticker spec. 512 px square is the shared size Telegram (static, one side
 * exactly 512) and WhatsApp (512x512, 100 KB static) both accept; iMessage and
 * Discord scale it down.
 */
export const STICKER_PX = 512;
export const STICKER_MAX_BYTES = 100 * 1024;

/** The four angles in a sticker pack. */
export const STICKER_ANGLES = Object.freeze([
	{ id: 'front', label: 'Front', sample: { theta: 0, phi: 78, radius: 1, fov: 1 } },
	{ id: 'hero', label: 'Hero', sample: { theta: 32, phi: 68, radius: 0.96, fov: 1 } },
	{ id: 'side', label: 'Side', sample: { theta: 90, phi: 80, radius: 1, fov: 1 } },
	{ id: 'back', label: 'Back three-quarter', sample: { theta: 210, phi: 72, radius: 1, fov: 1 } },
]);

/** Filesystem-safe base name from the model's title. */
export function fileBase(title) {
	return (
		String(title || 'model')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 48) || 'model'
	);
}

/** The caption burned into videos and GIFs so a repost still leads back. */
export function watermarkText(id) {
	return `three.ws/m/${String(id || '').slice(0, 8)}`;
}

// ── Apps & docs ─────────────────────────────────────────────────────────────

/** Markdown image link for READMEs, docs sites, Discord and Reddit posts. */
export function markdownCard({ id, title }) {
	const name = String(title || '3D model').replace(/[[\]]/g, '');
	return `[![${name}: open in 3D](${modelImageUrl(id)})](${modelPageUrl(id)})`;
}

/**
 * Email-safe HTML: email clients run no scripts and no iframes, so the model
 * travels as its rendered image linking to the live 3D page.
 */
export function emailSnippet({ id, title }) {
	const name = escEmbed(title || '3D model');
	return (
		`<a href="${modelPageUrl(id)}" style="text-decoration:none;color:inherit">` +
		`<img loading="lazy" decoding="async" src="${modelImageUrl(id)}" width="360" alt="${name}: open in 3D" ` +
		`style="display:block;width:360px;max-width:100%;border-radius:12px;border:0">` +
		`<span style="font:13px/1.6 -apple-system,Segoe UI,sans-serif;color:#666">${name} · view in 3D on three.ws</span></a>`
	);
}

// ── Game engines and creative tools ─────────────────────────────────────────
// Each imports glTF 2.0 binary (.glb) natively or through the named first-party
// package, so the download is the same file for all of them.

export const ENGINES = Object.freeze([
	{ id: 'unity', name: 'Unity', steps: ['Install the glTFast package (Package Manager, Add by name: com.unity.cloud.gltfast).', 'Drag the .glb into the Project window; it imports as a prefab.', 'VRChat worlds and avatars build from the same Unity project.'] },
	{ id: 'unreal', name: 'Unreal Engine 5', steps: ['Content Browser, Import, choose the .glb (the built-in Interchange glTF importer).', 'Keep "Import Materials" on to bring the PBR textures.', 'Drop the static mesh into the level.'] },
	{ id: 'godot', name: 'Godot 4', steps: ['Copy the .glb into your project folder.', 'Godot imports it as a scene; drag it into the tree.'] },
	{ id: 'blender', name: 'Blender', steps: ['File, Import, glTF 2.0 (.glb/.gltf).', 'Materials arrive as Principled BSDF with their textures.'] },
	{ id: 'roblox', name: 'Roblox Studio', steps: ['File, Import 3D, choose the .glb.', 'Check the preview, then Import; it lands in the Workspace as a Model holding MeshParts (turn on Merge Meshes for a single MeshPart).'] },
	{ id: 'lens-studio', name: 'Snapchat Lens Studio', steps: ['Asset Browser, Import, choose the .glb.', 'Drag it under a World or Face tracker to put it in a Lens.'] },
	{ id: 'reality', name: 'Keynote / Reality Composer Pro', steps: ['Download the USDZ from the Phone section.', 'Keynote: drag the .usdz onto a slide, or Insert, Choose (it rotates live in the slide).', 'Reality Composer Pro: drag the .usdz into the Project Browser, then into the scene.'] },
]);
