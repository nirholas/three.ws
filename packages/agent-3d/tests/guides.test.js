// @vitest-environment jsdom
/**
 * The guides in docs/ describe how <agent-3d> picks its brain, keeps memory,
 * plays its first clip and sends its events. Each test runs the element and
 * checks that the guide says the same.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import '../src/element.js';
import { createProvider, NullProvider } from '../src/runtime/providers.js';
import { Runtime } from '../src/runtime/index.js';
import { parseAgentRef, toManifest } from '../src/erc8004/resolver.js';
import { apiOriginFromScriptURL, resolveApiBase } from '../src/shared/embed-api-origin.js';
import { Memory } from '../src/memory/index.js';

const guide = (name) => readFileSync(resolve(import.meta.dirname, '../../../docs', name), 'utf8');
const row = (text, attr) => text.split('\n').find((line) => line.startsWith(`| \`${attr}\` |`));

const AGENT_ID = '7b0f3a5e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
const FREE_MODEL = 'google/gemma-4-31b-it:free';
const BODY = 'https://three.ws/avatars/default.glb';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const PLACEHOLDERS = ['your-agent', 'YOUR_AGENT_ID', '<uuid>', '...'];
const GUIDES = [
	'quick-start.md',
	'introduction.md',
	'embedding.md',
	'web-component.md',
	'troubleshooting.md',
	'tutorials/embed-on-website.md',
];

function makeEl(attrs) {
	const el = document.createElement('agent-3d');
	el.setAttribute('api-base', 'https://three.ws');
	for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
	return el;
}

beforeEach(() => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => new Response(JSON.stringify({ id: AGENT_ID, name: 'Ada', body: { uri: BODY } }))),
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('brain and instructions attributes', () => {
	it('are ignored for an agent loaded by its UUID, which uses the three.ws proxy', async () => {
		const el = makeEl({ 'agent-id': AGENT_ID, brain: FREE_MODEL, instructions: 'Talk like a pirate.' });
		const manifest = await el._resolveManifest();
		expect(manifest.name).toBe('Ada');
		expect(manifest.brain).toEqual({});
		expect(JSON.stringify(manifest)).not.toContain('pirate');
		const provider = createProvider({ ...manifest.brain, agentId: AGENT_ID, apiOrigin: 'https://three.ws' });
		expect(provider.proxyURL).toBe(`https://three.ws/api/llm/anthropic?agent=${AGENT_ID}`);

		expect(row(guide('quick-start.md'), 'brain')).toContain('An agent loaded by `agent-id` ignores this attribute.');
		for (const attr of ['brain', 'instructions']) {
			expect(row(guide('web-component.md'), attr)).toContain('agent loaded by `agent-id` or a manifest ignores it.');
		}
	});

	it('turn the brain off on a bare body when brain is left out or `none`', async () => {
		const silent = await makeEl({ body: BODY })._resolveManifest();
		expect(createProvider(silent.brain)).toBeInstanceOf(NullProvider);
		const none = await makeEl({ body: BODY, brain: 'none' })._resolveManifest();
		expect(createProvider(none.brain)).toBeInstanceOf(NullProvider);

	});

	it('need a key-proxy on a bare body, which has no agent for the three.ws proxy to answer', async () => {
		const { brain } = await makeEl({ body: BODY, brain: 'free' })._resolveManifest();
		expect(brain.model).toBe(FREE_MODEL);
		expect(createProvider({ ...brain, apiOrigin: 'https://three.ws' }).proxyURL).toBeNull();
		expect(createProvider({ ...brain, proxyURL: '/api/llm' }).proxyURL).toBe('/api/llm');
		for (const name of GUIDES) {
			for (const [tag] of guide(name).matchAll(/<agent-3d\s[^>]*\sbody="[^>]*>/g)) {
				if (/\sbrain="/.test(tag)) expect(tag, name).toMatch(/\skey-proxy="[^"]+"\s+chat\s/);
			}
		}
	});

	it('do not give a brain to an agent loaded by an on-chain id', () => {
		const manifest = toManifest({
			ref: { agentId: '42', chainId: 8453, registry: '0x0000000000000000000000000000000000000001' },
			onchain: {},
			services: [],
			glbUrl: BODY,
		});
		expect(createProvider(manifest.brain)).toBeInstanceOf(NullProvider);
		expect(guide('troubleshooting.md')).toContain(
			'An agent loaded by an on-chain id (`agent-id` with `chain-id`) does not chat',
		);
	});
});

describe('agent-id forms', () => {
	it('load an agent only by UUID or on-chain id', async () => {
		fetch.mockImplementation(async () => new Response('{}', { status: 400 }));
		for (const id of ['42', 'a_abc123', '@ada']) {
			const manifest = await makeEl({ 'agent-id': id })._resolveManifest();
			expect(manifest.body.uri).toBe(BODY);
			expect(manifest.brain).toEqual({ provider: 'none' });
		}
	});

	it.each(GUIDES)('are ones the element can load in %s', (name) => {
		const text = guide(name);
		expect(text).not.toContain('a_abc123');
		for (const [, id, rest] of text.matchAll(/(?<![\w-])agent-id="([^"]+)"([^>`]*)/g)) {
			if (PLACEHOLDERS.includes(id) || id.includes('…')) continue;
			if (/^\d+$/.test(id)) expect(rest, `agent-id="${id}"`).toMatch(/chain-id="\d+"/);
			else expect(UUID.test(id) || parseAgentRef(id) !== null, `agent-id="${id}"`).toBe(true);
		}
	});

	it('do not take a chain-id with a UUID, so the tutorial wrapper sets no default one', async () => {
		const manifest = await makeEl({ 'agent-id': AGENT_ID, 'chain-id': '8453' })._resolveManifest();
		expect(manifest.name).toBe('Agent');
		const text = guide('tutorials/embed-on-website.md');
		expect(text).toContain('(use it without `chain-id`)');
		expect(text).not.toContain("chainId = '8453'");
		expect(text).toContain('<Agent3D agentId="42" chainId="8453"');
	});

	it('give way to manifest when the id is a UUID', async () => {
		fetch.mockImplementation(async (url) => {
			const name = String(url).startsWith('https://example.com/') ? 'FromManifest' : 'Ada';
			return new Response(JSON.stringify({ spec: 'agent-manifest/0.1', id: AGENT_ID, name, body: { uri: BODY } }));
		});
		const el = makeEl({ 'agent-id': AGENT_ID, manifest: 'https://example.com/manifest.json' });
		expect((await el._resolveManifest()).name).toBe('FromManifest');
		for (const name of ['web-component.md', 'embedding.md']) {
			expect(guide(name)).toContain('except that `manifest` wins over a UUID `agent-id`.');
		}
	});
});

describe('say()', () => {
	it('gets no reply from an agent loaded by an on-chain id', async () => {
		const manifest = toManifest({ ref: { agentId: '42', chainId: 8453 }, onchain: {}, services: [], glbUrl: BODY });
		const el = makeEl({ 'agent-id': '42', 'chain-id': '8453' });
		el._runtime = new Runtime({ manifest, providerConfig: manifest.brain });
		expect((await el.say('Greet the visitor and offer to help.')).text).toBe('');
		expect(fetch).not.toHaveBeenCalled();
		expect(guide('tutorials/embed-on-website.md')).toContain('one loaded by an on-chain ID does not chat');
	});
});

describe('api-base', () => {
	it('is needed when the script is bundled into another site', () => {
		const scriptOrigin = apiOriginFromScriptURL('https://shop.example/assets/index-abc.js');
		expect(resolveApiBase({ scriptOrigin })).toBe('https://shop.example');
		expect(resolveApiBase({ attr: 'https://three.ws', scriptOrigin })).toBe('https://three.ws');

		const text = guide('quick-start.md');
		const npm = text.slice(text.indexOf('## Option B'), text.indexOf('## Loading Your Own Model'));
		expect(npm).toContain('Set `api-base="https://three.ws"`');
		expect(npm).toContain("setAttribute('api-base', 'https://three.ws')");
		expect(npm).toContain('      api-base="https://three.ws"\n');
		expect(text).toContain('with the npm package, also set `api-base="https://three.ws"`.');
		expect(guide('embedding.md')).toContain('with npm and set `api-base="https://three.ws"`');
	});
});

describe('voice attribute', () => {
	it('speaks typed messages and does not add the microphone', async () => {
		vi.stubGlobal('SpeechRecognition', class {});
		const mic = (attrs) => {
			const el = makeEl(attrs);
			el._renderShell();
			return el.shadowRoot.querySelector('[aria-label="Push to talk"]');
		};
		expect(mic({ body: BODY, voice: '' })).toBeNull();
		expect(mic({ body: BODY, chat: '' })).not.toBeNull();

		const spoken = async (attrs) => {
			const el = makeEl(attrs);
			el._runtime = { send: vi.fn(async () => ({ text: 'hi' })) };
			await el.say('hi');
			return el._runtime.send.mock.calls[0][1].voice;
		};
		expect(await spoken({ body: BODY })).toBe(false);
		expect(await spoken({ body: BODY, voice: '' })).toBe(true);

		expect(guide('introduction.md')).toContain('The `voice` attribute enables TTS output for typed messages.');
		expect(row(guide('web-component.md'), 'voice')).toContain('| unset (only replies to microphone input are spoken) |');
	});
});

describe('skills attribute', () => {
	it('is read only for a bare body', async () => {
		const skills = 'https://example.com/dance/';
		expect((await makeEl({ body: BODY, skills })._resolveManifest()).skills).toEqual([{ uri: skills }]);
		expect((await makeEl({ src: BODY, skills })._resolveManifest()).skills).toEqual([]);
		expect((await makeEl({ 'agent-id': AGENT_ID, skills })._resolveManifest()).skills).toEqual([]);
		expect(row(guide('web-component.md'), 'skills')).toContain('Applies to a bare `body` only;');
	});
});

describe('local memory', () => {
	it('is sent to the model with each message', async () => {
		const memory = await Memory.load({ mode: 'none', namespace: 'guides' });
		memory.write('visitor', { name: 'visitor', description: 'd', type: 'user', body: 'likes tea' });
		const runtime = new Runtime({ manifest: { brain: { provider: 'none' } }, memory });
		expect(runtime.systemPrompt).toContain('likes tea');
		const answer = guide('troubleshooting.md')
			.split('\n')
			.find((line) => line.startsWith('In local memory mode'));
		expect(answer).toContain('Saved memories are sent to the model with your messages');
	});
});

describe('ipfs memory', () => {
	it('does not keep what the element writes', async () => {
		const opts = {
			mode: 'ipfs',
			namespace: 'guides',
			manifestURI: 'https://example.com/a/manifest.json',
			fetchFn: async () => new Response('', { status: 404 }),
		};
		const first = await Memory.load(opts);
		first.write('visitor', { name: 'visitor', description: 'd', type: 'user', body: 'likes tea' });
		expect(first.files.size).toBe(1);
		expect((await Memory.load(opts)).files.size).toBe(0);
		expect(guide('introduction.md')).not.toContain('long-term IPFS memory');
	});
});

describe('prefers-reduced-motion', () => {
	async function firstClip(attrs) {
		vi.stubGlobal('matchMedia', (query) => ({ matches: query.includes('reduce') }));
		const el = makeEl(attrs);
		el._scene = { playClipByName: vi.fn() };
		await el._startInitialPlayback();
		return el._scene.playClipByName.mock.calls[0][1];
	}

	it('holds a still pose without chat and keeps idling with chat', async () => {
		expect((await firstClip({ body: BODY })).loop).toBe(false);
		expect((await firstClip({ src: 'agent://base/42' })).loop).toBe(true);
		expect(guide('embedding.md')).toContain('With chat on, the idle animation keeps playing.');
	});
});

describe('events that do not bubble', () => {
	it('are all named in the web component guide', () => {
		const source = readFileSync(resolve(import.meta.dirname, '../src/element.js'), 'utf8');
		const quiet = [...source.matchAll(/this\._emit\('([\w:-]+)', (?:\{[^}]*\}|[\w.]+)\)/g)].map((m) => m[1]);
		expect(quiet).toEqual(expect.arrayContaining(['voice:error', 'voice:latency', 'skill:error']));
		const sentence = guide('web-component.md')
			.split('\n')
			.find((line) => line.startsWith('Most events bubble'));
		for (const name of new Set(quiet)) expect(sentence).toContain(`\`${name}\``);
	});
});

describe('dev server steps', () => {
	it('build the bundle before the example page needs it', () => {
		const example = readFileSync(resolve(import.meta.dirname, '../example/index.html'), 'utf8');
		expect(example).toContain('../dist/agent-3d.js');
		expect(guide('troubleshooting.md')).toContain('after npm install and npm run build');
	});

	it('tunnel to the port vite uses', async () => {
		const { default: config } = await import('../vite.config.js');
		const port = config.server?.port ?? 5173;
		expect(guide('troubleshooting.md')).toContain(`ngrok http ${port} `);
	});
});
