import { describe, it, expect } from 'vitest';
import { unzipSync } from 'fflate';
import {
	ORIGIN,
	useModelIdFromPath,
	DESTINATIONS,
	destinationFromHash,
	modelPageUrl,
	shareLinkUrl,
	modelImageUrl,
	arLaunchUrl,
	embedViewerUrl,
	responsiveIframeSnippet,
	reactSnippet,
	vueSnippet,
	svelteSnippet,
	r3fSnippet,
	aframeSnippet,
	SITE_BUILDERS,
	socialTargets,
	VIDEO_FORMATS,
	GIF_SIZES,
	GIF_FPS,
	TURNTABLE_TRACK,
	loopT,
	frameCount,
	BACKDROPS,
	backdropById,
	WALLPAPER_SIZES,
	wallpaperForScreen,
	wallpaperShift,
	wallpaperFill,
	STICKER_PX,
	STICKER_ANGLES,
	fileBase,
	watermarkText,
	markdownCard,
	emailSnippet,
	ENGINES,
} from '../src/model-use/lib.js';
import { stickerPackZip } from '../src/model-use/media.js';
import { sampleTrack } from '../src/shared/model-stage.js';
import { xWeightedLength, X_MAX_WEIGHT, X_URL_WEIGHT } from '../src/shared/share-targets.js';

const ID = '0f5a9c1e-2b3d-4e5f-8a9b-0c1d2e3f4a5b';
const GLB = `https://storage.googleapis.com/three-ws-forge/creations/${ID}.web.glb`;

describe('routing helpers', () => {
	it('reads the creation id from /m/:id/use and lower-cases it', () => {
		expect(useModelIdFromPath(`/m/${ID}/use`)).toBe(ID);
		expect(useModelIdFromPath(`/m/${ID.toUpperCase()}/use/`)).toBe(ID);
	});

	it('rejects anything that is not exactly /m/<uuid>/use', () => {
		expect(useModelIdFromPath(`/m/${ID}`)).toBeNull();
		expect(useModelIdFromPath('/m/not-a-uuid/use')).toBeNull();
		expect(useModelIdFromPath(`/m/${ID}/use/extra`)).toBeNull();
		expect(useModelIdFromPath('')).toBeNull();
		expect(useModelIdFromPath(undefined)).toBeNull();
	});

	it('maps a hash to a known destination and falls back to the first tab', () => {
		for (const d of DESTINATIONS) expect(destinationFromHash(`#${d.id}`)).toBe(d.id);
		expect(destinationFromHash('#nope')).toBe('website');
		expect(destinationFromHash('')).toBe('website');
		expect(new Set(DESTINATIONS.map((d) => d.id)).size).toBe(DESTINATIONS.length);
	});

	it('builds the public URLs for a creation on the production origin', () => {
		expect(modelPageUrl(ID)).toBe(`${ORIGIN}/m/${ID}`);
		expect(shareLinkUrl(ID)).toBe(`${ORIGIN}/forge/share/${ID}`);
		expect(modelImageUrl(ID)).toBe(`${ORIGIN}/api/forge/${ID}/og`);
	});

	it('points the AR QR at the launcher with an absolute GLB and a capped title', () => {
		const u = new URL(arLaunchUrl(GLB, 'x'.repeat(300)));
		expect(u.origin + u.pathname).toBe(`${ORIGIN}/api/ar`);
		expect(u.searchParams.get('src')).toBe(GLB);
		expect(u.searchParams.get('title')).toHaveLength(120);
		expect(new URL(arLaunchUrl(GLB)).searchParams.has('title')).toBe(false);
	});
});

describe('embedViewerUrl', () => {
	it('omits every default so the common case is the short URL', () => {
		const u = new URL(embedViewerUrl(GLB));
		expect(u.pathname).toBe('/forge/embed');
		expect([...u.searchParams.keys()]).toEqual(['src']);
	});

	it('encodes each non-default option the viewer page understands', () => {
		const u = new URL(embedViewerUrl(GLB, { title: 'Robot', bg: 'transparent', rotate: false, ar: false, brand: false }));
		expect(u.searchParams.get('title')).toBe('Robot');
		expect(u.searchParams.get('bg')).toBe('transparent');
		expect(u.searchParams.get('rotate')).toBe('0');
		expect(u.searchParams.get('ar')).toBe('0');
		expect(u.searchParams.get('brand')).toBe('0');
	});

	it('ignores an unknown background instead of passing it through', () => {
		expect(new URL(embedViewerUrl(GLB, { bg: 'neon' })).searchParams.has('bg')).toBe(false);
	});

	it('uses the static page path on any non-production origin (dev, previews)', () => {
		const u = new URL(embedViewerUrl(GLB, {}, 'http://localhost:3000'));
		expect(u.origin).toBe('http://localhost:3000');
		expect(u.pathname).toBe('/forge-embed.html');
	});
});

describe('code snippets', () => {
	it('makes a responsive iframe with the chosen ratio and an escaped title', () => {
		const s = responsiveIframeSnippet(GLB, { title: 'A "quoted" <name>', ratio: '1 / 1' });
		expect(s).toContain('aspect-ratio:1 / 1');
		expect(s).toContain('title="A &quot;quoted&quot; &lt;name&gt;"');
		expect(s).toContain('allow="xr-spatial-tracking; fullscreen; web-share"');
		expect(s).not.toContain('<name>');
	});

	it('carries the rotate and ar choices into every model-viewer framework snippet', () => {
		for (const build of [reactSnippet, vueSnippet, svelteSnippet]) {
			const on = build(GLB, { rotate: true, ar: true });
			const off = build(GLB, { rotate: false, ar: false });
			expect(on).toContain(GLB);
			expect(on).toContain('auto-rotate');
			expect(on).toMatch(/\bar\b/);
			expect(off).not.toContain('auto-rotate');
			expect(off).not.toMatch(/^\s*ar\s*$/m);
			expect(off).not.toContain(' ar ');
			expect(on).toContain("import('@google/model-viewer')");
		}
	});

	it('loads model-viewer client-side in React so SSR frameworks do not crash', () => {
		const s = reactSnippet(GLB);
		expect(s).toContain("'use client'");
		expect(s).toContain('useEffect');
	});

	it('gives three.js / R3F and A-Frame users the raw GLB', () => {
		expect(r3fSnippet(GLB)).toContain(`const URL = '${GLB}'`);
		expect(r3fSnippet(GLB)).toContain('useGLTF.preload(URL)');
		const a = aframeSnippet(GLB);
		expect(a).toContain(`src="${GLB}"`);
		expect(a).toContain('</script>');
	});
});

describe('site builders', () => {
	it('has a unique id, a paste kind and real steps for each builder', () => {
		expect(new Set(SITE_BUILDERS.map((b) => b.id)).size).toBe(SITE_BUILDERS.length);
		for (const b of SITE_BUILDERS) {
			expect(['iframe', 'link']).toContain(b.paste);
			expect(b.steps.length).toBeGreaterThanOrEqual(2);
			for (const step of b.steps) expect(step.trim().length).toBeGreaterThan(5);
		}
	});

	it('sends Notion the unfurling link, not an iframe it would strip', () => {
		expect(SITE_BUILDERS.find((b) => b.id === 'notion').paste).toBe('link');
	});
});

describe('socialTargets', () => {
	const targets = socialTargets({ id: ID, title: 'Clockwork owl' });

	it('returns ten distinct share destinations', () => {
		expect(targets).toHaveLength(10);
		expect(new Set(targets.map((t) => t.id)).size).toBe(10);
	});

	it('tags every shared link so the funnel can attribute the visit', () => {
		for (const t of targets) {
			expect(decodeURIComponent(t.href)).toContain(`/m/${ID}`);
			expect(decodeURIComponent(t.href)).toContain('use-anywhere');
		}
	});

	it('keeps the X post within the weighted 280 limit even for a huge title', () => {
		const long = socialTargets({ id: ID, title: 'ä'.repeat(400) }).find((t) => t.id === 'x');
		const u = new URL(long.href);
		const text = u.searchParams.get('text');
		const url = u.searchParams.get('url');
		expect(url).toContain(`/m/${ID}`);
		expect(xWeightedLength(text) + 1 + X_URL_WEIGHT).toBeLessThanOrEqual(X_MAX_WEIGHT);
	});

	it('falls back to a generic name when the title is empty', () => {
		const x = socialTargets({ id: ID, title: '' }).find((t) => t.id === 'x');
		expect(new URL(x.href).searchParams.get('text')).toContain('a 3D model');
	});
});

describe('media presets', () => {
	it('encodes video at even dimensions (H.264 needs them)', () => {
		for (const f of VIDEO_FORMATS) {
			expect(f.width % 2).toBe(0);
			expect(f.height % 2).toBe(0);
		}
	});

	it('uses a GIF frame rate whose delay is a whole number of 10 ms units', () => {
		expect((1000 / GIF_FPS) % 10).toBe(0);
		expect(GIF_SIZES.map((s) => s.px)).toEqual([320, 480, 640]);
	});

	it('never renders the t=1 frame of a loop, which repeats t=0 and stutters', () => {
		const n = frameCount(3, 20);
		expect(n).toBe(60);
		expect(loopT(0, n)).toBe(0);
		expect(loopT(n - 1, n)).toBeLessThan(1);
		expect(loopT(3, 0)).toBe(0);
		expect(frameCount(0, 30)).toBe(2);
	});

	it('spins the turntable exactly one revolution so the loop is seamless', () => {
		const start = sampleTrack(TURNTABLE_TRACK, 0);
		const end = sampleTrack(TURNTABLE_TRACK, 1);
		expect(end.theta - start.theta).toBe(360);
		expect(end.phi).toBe(start.phi);
	});

	it('resolves backdrops by id and falls back to the first one', () => {
		for (const b of BACKDROPS) expect(b.stops.length).toBeGreaterThanOrEqual(2);
		expect(backdropById('sunset').id).toBe('sunset');
		expect(backdropById('nope')).toBe(BACKDROPS[0]);
	});
});

describe('wallpapers', () => {
	it('sizes "This screen" in physical pixels with even dimensions', () => {
		expect(wallpaperForScreen(393, 852, 3)).toEqual({ id: 'screen', label: 'This screen', width: 1178, height: 2556 });
	});

	it('clamps the long edge to what WebGL can render and keeps the aspect', () => {
		const w = wallpaperForScreen(2560, 1440, 2);
		expect(Math.max(w.width, w.height)).toBeLessThanOrEqual(4096);
		expect(w.width / w.height).toBeCloseTo(2560 / 1440, 2);
	});

	it('clamps an absurd device pixel ratio and rejects an unknown screen', () => {
		expect(wallpaperForScreen(100, 200, 50).width).toBe(400);
		expect(wallpaperForScreen(0, 0, 2)).toBeNull();
	});

	it('keeps a portrait model under half the height so the clock and widgets stay clear', () => {
		const portrait = wallpaperFill(1179, 2556);
		const desktop = wallpaperFill(3840, 2160);
		expect(portrait.fillY).toBeLessThan(0.5);
		expect(portrait.fillY + wallpaperShift(1179, 2556) * 2).toBeLessThan(1);
		expect(desktop.fillX).toBeLessThan(portrait.fillX);
	});

	it('moves the model below the clock on portrait screens only', () => {
		expect(wallpaperShift(1179, 2556)).toBeGreaterThan(0);
		expect(wallpaperShift(3840, 2160)).toBe(0);
		for (const s of WALLPAPER_SIZES) expect(Math.max(s.width, s.height)).toBeLessThanOrEqual(4096);
	});
});

describe('stickers', () => {
	it('renders square 512 px stickers from four distinct angles', () => {
		expect(STICKER_PX).toBe(512);
		expect(new Set(STICKER_ANGLES.map((a) => a.sample.theta)).size).toBe(4);
	});

	it('zips the pack under a folder named after the model', () => {
		const stickers = [
			{ id: 'front', blob: new Blob([new Uint8Array([1, 2, 3])]), ext: 'webp' },
			{ id: 'side', blob: new Blob([new Uint8Array([4, 5])]), ext: 'png' },
		];
		return stickerPackZip(stickers, 'Clockwork Owl!').then(async (zip) => {
			const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
			expect(Object.keys(files).sort()).toEqual(['clockwork-owl-front.webp', 'clockwork-owl-side.png']);
			expect([...files['clockwork-owl-front.webp']]).toEqual([1, 2, 3]);
		});
	});
});

describe('naming and captions', () => {
	it('turns any title into a filesystem-safe base name', () => {
		expect(fileBase('Clockwork Owl: v2!')).toBe('clockwork-owl-v2');
		expect(fileBase('***')).toBe('model');
		expect(fileBase('')).toBe('model');
		expect(fileBase('a'.repeat(100))).toHaveLength(48);
	});

	it('burns a short link back to the model into reposted media', () => {
		expect(watermarkText(ID)).toBe(`three.ws/m/${ID.slice(0, 8)}`);
	});
});

describe('apps and docs', () => {
	it('builds a markdown image card that links to the live model', () => {
		expect(markdownCard({ id: ID, title: 'Owl [v2]' })).toBe(
			`[![Owl v2: open in 3D](${ORIGIN}/api/forge/${ID}/og)](${ORIGIN}/m/${ID})`,
		);
	});

	it('builds script-free, iframe-free email HTML with an escaped title', () => {
		const html = emailSnippet({ id: ID, title: '<b>Owl</b>' });
		expect(html).not.toMatch(/<script|<iframe/i);
		expect(html).toContain(`href="${ORIGIN}/m/${ID}"`);
		expect(html).toContain('&lt;b&gt;Owl&lt;/b&gt;');
	});

	it('lists each engine once with import steps', () => {
		expect(new Set(ENGINES.map((e) => e.id)).size).toBe(ENGINES.length);
		for (const e of ENGINES) expect(e.steps.length).toBeGreaterThanOrEqual(2);
	});

	// Checked against each vendor's import docs on 2026-12-07.
	it('matches how each engine imports today', () => {
		const steps = (id) => ENGINES.find((e) => e.id === id).steps.join(' ');
		expect(steps('unity')).toContain('com.unity.cloud.gltfast');
		// Roblox's 3D Importer makes a Model holding one MeshPart per primitive.
		expect(steps('roblox')).toMatch(/as a Model/);
		expect(steps('roblox')).not.toMatch(/lands as a MeshPart/);
		// Classic Reality Composer no longer ships for macOS; Reality Composer Pro replaced it.
		const apple = ENGINES.find((e) => e.id === 'reality');
		expect(apple.name).toMatch(/Reality Composer Pro/);
		expect(steps('reality')).not.toMatch(/Reality Composer: Import/);
	});
});
