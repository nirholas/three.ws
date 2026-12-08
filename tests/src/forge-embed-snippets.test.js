// src/forge-embed-snippets.js — the shared, pure snippet builders behind the
// Forge "Embed this model" panel and (roadmap prompt 10) the "Add to your
// agent/site" flow. Pure string/URL assembly, no DOM — safe to unit test and
// to import from a Node script (examples/agent-native-3d/run.mjs does exactly
// that, so these contracts are load-bearing for more than the browser panel).

import { describe, it, expect } from 'vitest';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {
	buildIframeSnippet,
	buildWebComponentSnippet,
	buildAgentThreeDSnippet,
	buildPageAgentSnippet,
	buildWalkCompanionSnippet,
	embedPageUrl,
	absoluteGlb,
} from '../../src/forge-embed-snippets.js';
import { resolveConfig } from '../../walk-sdk/src/config.js';

const GLB = 'https://cdn.test/robot.glb';
const TITLE = 'A friendly robot';

describe('embedPageUrl', () => {
	it('points at the lightweight /forge/embed viewer, not the full app', () => {
		const url = embedPageUrl(GLB, TITLE);
		// URLSearchParams (not encodeURIComponent) does the encoding — spaces become
		// "+", matching how api/_lib/embed.js's forgeEmbedTarget builds the same URL.
		expect(url).toBe(`https://three.ws/forge/embed?${new URLSearchParams({ src: GLB, title: TITLE })}`);
	});
});

describe('absoluteGlb', () => {
	it('resolves a relative path against the prod origin', () => {
		expect(absoluteGlb('/forge/abc.glb')).toBe('https://three.ws/forge/abc.glb');
	});
	it('passes an already-absolute URL through unchanged', () => {
		expect(absoluteGlb(GLB)).toBe(GLB);
	});
});

describe('buildIframeSnippet / buildWebComponentSnippet / buildAgentThreeDSnippet', () => {
	it('all embed the same GLB URL and a sane title fallback', () => {
		const iframe = buildIframeSnippet(GLB, '', 'wide');
		const component = buildWebComponentSnippet(GLB, '', 'wide');
		const agent3d = buildAgentThreeDSnippet(GLB, '', 'wide');
		expect(iframe).toContain('<iframe');
		expect(iframe).toContain(encodeURIComponent(GLB));
		expect(component).toContain(GLB);
		expect(component).toContain('<model-viewer');
		// The pasted snippet must render at studio quality, not model-viewer's
		// legacy-neutral defaults: the same tone mapping / exposure as the Forge
		// studio viewer (pages/forge.html) and /forge/embed. The environment HDR is
		// /hdri/studio-mobile.hdr rather than the studio's own file, because only it
		// is served with CORS headers a third-party site can read (96f1737ba6, and
		// tests/src/forge-embed-snippets-escaping.test.js checks the route).
		expect(component).toContain('tone-mapping="aces"');
		expect(component).toContain('environment-image="https://three.ws/hdri/studio-mobile.hdr"');
		expect(component).toContain('exposure="1.5"');
		expect(component).toContain('shadow-softness="0.9"');
		expect(agent3d).toContain(GLB);
		expect(agent3d).toContain('<agent-3d');
		expect(agent3d).toContain('viewer');
	});
});

// Every Forge web GLB (and the GLB /m/<id>/use embeds) is written with
// EXT_meshopt_compression, which <model-viewer> refuses to decode unless the
// page tells it where the decoder lives ("setMeshoptDecoderLocation must be
// called before loading compressed files", and the model never appears). The
// platform's own pages do that in public/model-viewer-meshopt.js; a pasted
// snippet has to carry it, and before model-viewer's module runs.
describe('buildWebComponentSnippet: compressed GLBs', () => {
	const DECODER = 'https://three.ws/vendor/meshopt_decoder.js';

	it('registers the meshopt decoder before model-viewer loads', () => {
		const html = buildWebComponentSnippet(GLB, TITLE, 'wide');
		const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
		const config = scripts.findIndex(([, attrs, body]) => !attrs.includes('src=') && body.includes('meshoptDecoderLocation'));
		const viewer = scripts.findIndex(([, attrs]) => attrs.includes('model-viewer'));
		expect(config).toBeGreaterThanOrEqual(0);
		expect(config).toBeLessThan(viewer);
		// A classic script (not a module) so it runs before the deferred module.
		expect(scripts[config][1]).not.toContain('type="module"');

		const sandbox = { self: {} };
		vm.runInNewContext(scripts[config][2], sandbox);
		expect(sandbox.self.ModelViewerElement.meshoptDecoderLocation).toBe(DECODER);
	});

	it('keeps whatever model-viewer config the host page already set', () => {
		const html = buildWebComponentSnippet(GLB, TITLE, 'wide');
		const inline = html.match(/<script>([\s\S]*?)<\/script>/)[1];
		const sandbox = { self: { ModelViewerElement: { dracoDecoderLocation: '/draco/' } } };
		vm.runInNewContext(inline, sandbox);
		expect(sandbox.self.ModelViewerElement).toEqual({
			dracoDecoderLocation: '/draco/',
			meshoptDecoderLocation: DECODER,
		});
	});

	it('points at the decoder three.ws serves, the classic build model-viewer expects', () => {
		const file = readFileSync(new URL('../../public/vendor/meshopt_decoder.js', import.meta.url), 'utf8');
		expect(file).toMatch(/var MeshoptDecoder\b/);
	});
});

describe('buildPageAgentSnippet — "add to your agent"', () => {
	it('uses the real @three-ws/page-agent AvatarStage/SpeechNarrator custom-avatar contract', () => {
		const snippet = buildPageAgentSnippet(GLB, TITLE);
		expect(snippet).toContain("import { AvatarStage, SpeechNarrator } from '@three-ws/page-agent'");
		expect(snippet).toContain(`stage.load("${GLB}"`);
		expect(snippet).toContain('new SpeechNarrator(stage)');
		expect(snippet).toContain(TITLE);
	});

	it('falls back to a sane default title when none is given', () => {
		const snippet = buildPageAgentSnippet(GLB, '');
		expect(snippet).toContain('Your agent');
	});

	it('keeps markup in the title from closing the inline script', () => {
		const snippet = buildPageAgentSnippet(GLB, '<script>alert(1)</script>');
		expect(snippet).not.toContain('<script>alert(1)</script>');
		// A JavaScript string escape, not an HTML entity: the spoken line must
		// read the title as written (tests/src/forge-embed-snippets-escaping.test.js).
		expect(snippet).toContain('\\u003cscript>');
	});
});

describe('buildWalkCompanionSnippet — "add to your site"', () => {
	it('uses the real @three-ws/walk createWalkCompanion custom-roster contract', () => {
		const snippet = buildWalkCompanionSnippet(GLB, TITLE);
		expect(snippet).toContain("import { createWalkCompanion } from '@three-ws/walk'");
		expect(snippet).toContain(`asset: "${GLB}"`);
		// Absolute-URL roster entries use source:'static' (resolveAvatarUrl in
		// walk-sdk/src/roster.js passes an absolute asset URL through untouched) —
		// source:'api' would instead resolve against /api/avatars/<id>/glb, which
		// only works for a platform avatar id, not an arbitrary GLB URL.
		expect(snippet).toContain("source: 'static'");
		expect(snippet).toContain("rig: 'shared'");
		expect(snippet).toContain(TITLE);
	});

	// Pasted into a blank page on another site (2026-12-08) the snippet showed
	// nothing: bootstrap() only mounts for ?walk=1 or a visitor who enabled the
	// companion before, and once mounted, the shared rig fetched
	// /animations/manifest.json from the host site and failed with a 404. These
	// run the pasted module body against the real walk-sdk config resolver.
	function runWalkSnippet(stored) {
		const body = buildWalkCompanionSnippet(GLB, TITLE)
			.match(/<script type="module">([\s\S]*?)<\/script>/)[1]
			.replace(/import \{ createWalkCompanion \} from '@three-ws\/walk';/, '');
		const calls = [];
		let opts = null;
		const storage = new Map(stored == null ? [] : [[resolveConfig({}).keys.enabled, stored]]);
		const localStorage = { getItem: (k) => (storage.has(k) ? storage.get(k) : null) };
		const createWalkCompanion = (o) => {
			opts = o;
			return { enable: () => calls.push('enable'), bootstrap: () => calls.push('bootstrap') };
		};
		new Function('createWalkCompanion', 'localStorage', body)(createWalkCompanion, localStorage);
		return { calls, config: resolveConfig(opts) };
	}

	it('shows the companion to a first-time visitor on another site', () => {
		expect(runWalkSnippet(null).calls).toEqual(['enable']);
	});

	it('leaves it closed for a visitor who closed it, and open for one who kept it', () => {
		expect(runWalkSnippet('0').calls).toEqual(['bootstrap']);
		expect(runWalkSnippet('1').calls).toEqual(['bootstrap']);
	});

	it('loads the shared animation clips and fallback avatars from three.ws, not the host site', () => {
		const { config } = runWalkSnippet(null);
		expect(config.manifestUrl).toBe('https://three.ws/animations/manifest.json');
		expect(config.assetBase).toBe('https://three.ws');
	});

	it('falls back to a sane default title when none is given', () => {
		const snippet = buildWalkCompanionSnippet(GLB, '');
		expect(snippet).toContain('Your avatar');
	});
});
