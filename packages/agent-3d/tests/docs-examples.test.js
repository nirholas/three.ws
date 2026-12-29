// @vitest-environment jsdom
// Runs the <agent-3d> examples from docs/agent-manifest.md and docs/sdk.md.
// The viewer and every request are fakes.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { loads } = vi.hoisted(() => ({ loads: [] }));
vi.mock('../src/viewer.js', () => ({
	Viewer: class {
		static async create(stage) {
			return new this(stage);
		}
		constructor() {
			this.scene = { background: null };
			this.renderer = { setClearAlpha() {} };
		}
		async load(uri) {
			loads.push(uri);
			return {};
		}
		invalidate() {}
		dispose() {}
	},
}));

import '../src/element.js';
import { normalize } from '../src/manifest.js';
import { NullProvider } from '../src/runtime/providers.js';
import { Runtime } from '../src/runtime/index.js';
import { log } from '../src/shared/log.js';

const read = (name) => readFileSync(resolve(import.meta.dirname, '../../../docs', name), 'utf8');
const guide = read('agent-manifest.md');

// The manifest and the tag of one worked example.
function example(heading) {
	const start = guide.indexOf(`\n### ${heading}\n`);
	expect(start).toBeGreaterThan(-1);
	const section = guide.slice(start);
	return {
		manifest: JSON.parse(section.match(/```json\n([\s\S]*?)```/)[1]),
		html: section.match(/```html\n([\s\S]*?)```/)[1],
	};
}

function mount(html) {
	const holder = document.createElement('div');
	holder.innerHTML = html;
	const el = holder.firstElementChild;
	document.body.appendChild(el);
	return el;
}

// Boots a manifest and returns the first model URL the viewer was given.
async function bodyLoadedFor(manifest, html) {
	loads.length = 0;
	const url = html.match(/manifest="([^"]+)"/)[1];
	vi.stubGlobal('fetch', vi.fn(async (input) =>
		String(input) === url
			? { ok: true, status: 200, json: async () => structuredClone(manifest) }
			: { ok: false, status: 404, json: async () => ({}), text: async () => '' },
	));
	mount(html.replace('<agent-3d', '<agent-3d eager'));
	await vi.waitFor(() => expect(loads.length).toBeGreaterThan(0), { timeout: 10_000 });
	return loads[0];
}

afterEach(() => {
	document.body.innerHTML = '';
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('agent-manifest.md: Minimal, viewer only, no AI', () => {
	const { manifest, html } = example('Minimal — viewer only, no AI');

	it('runs without an LLM', () => {
		const voiceConfig = { tts: { provider: 'none' }, stt: { provider: 'none' } };
		const runtime = new Runtime({ manifest: normalize(manifest), voiceConfig });
		expect(runtime.provider).toBeInstanceOf(NullProvider);
	});

	it('shows no chat box', () => {
		expect(mount(html).shadowRoot.querySelector('.chat')).toBeNull();
	});

	it('loads the model it names', async () => {
		expect(await bodyLoadedFor(manifest, html)).toBe('https://cdn.acme.com/product/product.glb');
	});

	it('a relative body.uri is not resolved against the manifest', async () => {
		const relative = { ...manifest, body: { uri: './product.glb', format: 'gltf-binary' } };
		expect(await bodyLoadedFor(relative, html)).toBe('./product.glb');
	});
});

describe('agent-manifest.md: Full on-chain identity with IPFS memory', () => {
	it('uses ipfs memory in <agent-3d>', () => {
		const warn = vi.spyOn(log, 'warn').mockImplementation(() => {});
		const { manifest } = example('Full on-chain identity with IPFS memory');
		expect(document.createElement('agent-3d')._memoryMode(manifest)).toBe('ipfs');
		expect(warn).not.toHaveBeenCalled();
	});
});

describe('sdk.md', () => {
	it('every tag names its avatar with an attribute the element reads', () => {
		const tags = [...read('sdk.md').matchAll(/<(?:agent-3d|my-avatar)( [^>]*)>/g)];
		expect(tags.length).toBeGreaterThan(0);
		for (const [tag, attrs] of tags) {
			expect(mount(`<agent-3d${attrs}></agent-3d>`)._hasSource(), tag).toBe(true);
		}
	});
});
