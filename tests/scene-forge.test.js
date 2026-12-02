import { describe, expect, it } from 'vitest';
import { extractScript, formatDiagnostics, parseSceneMeta, repairMessage, SCENE_SYSTEM } from '../api/_lib/scene-forge/prompt.js';
import { SceneForgeError, buildProblem, forgeScene, polishDiagnostics } from '../api/_lib/scene-forge/forge.js';
import { chatCompletion, flattenMessages, generateImage, imageBytes, inlineImage, sameSiteOrigin, workerKeyOk } from '../api/_lib/scene-forge/ai-proxy.js';
import { cleanCode, cleanImage, cleanPrompt, codeSceneTitle, publicObservation, sceneStats } from '../api/_lib/scene-forge/service.js';

const SCRIPT = `// title: Reading nook
// summary: An armchair beside a floor lamp on a rug.
const rug = new THREE.Mesh(new THREE.BoxGeometry(2, 0.02, 1.4), new THREE.MeshStandardMaterial({ color: 0x884422 }));
rug.name = 'rug';
scene.add(rug);`;

const OK_BUILD = (diagnostics = []) => ({ ok: true, stage: 'done', valid: true, validation: { valid: true, summary: { meshCount: 1 }, nodes: [], diagnostics } });
const BAD_BUILD = (message = 'ReferenceError: Foo is not defined\n    at sandbox:3:1') => ({
	ok: false,
	stage: 'validate',
	validation: { valid: false, diagnostics: [{ code: 'TL100', severity: 'error', message }] },
	error: message,
});
const OFFSCREEN = { code: 'TL303', severity: 'warning', message: "Mesh 'lamp' is outside the camera view.", node: 'lamp' };

function writer(scripts) {
	const calls = [];
	const impl = async ({ user }) => {
		calls.push(user);
		const next = scripts[Math.min(calls.length - 1, scripts.length - 1)];
		if (next instanceof Error) throw next;
		return { code: next, model: 'test-model', provider: 'test' };
	};
	return { impl, calls };
}

function builder(builds) {
	const calls = [];
	const impl = async (code) => {
		calls.push(code);
		return builds[Math.min(calls.length - 1, builds.length - 1)];
	};
	return { impl, calls };
}

describe('Scene Forge prompt helpers', () => {
	it('loads the three-live guide into the system prompt without its license comment', () => {
		expect(SCENE_SYSTEM).toContain('THREE-LIVE API REFERENCE');
		expect(SCENE_SYSTEM).not.toContain('<!--');
		expect(SCENE_SYSTEM.length).toBeGreaterThan(2000);
	});

	it('extracts a fenced script, and an unterminated one', () => {
		expect(extractScript(`Here:\n\`\`\`js\n${SCRIPT}\n\`\`\`\nDone.`)).toBe(SCRIPT);
		expect(extractScript(`\`\`\`javascript\n${SCRIPT}`)).toBe(SCRIPT);
		expect(extractScript(SCRIPT)).toBe(SCRIPT);
		expect(extractScript('I cannot help with that.')).toBe('');
	});

	it('reads the title and summary header', () => {
		expect(parseSceneMeta(SCRIPT)).toEqual({ title: 'Reading nook', summary: 'An armchair beside a floor lamp on a rug.' });
		expect(parseSceneMeta('scene.add(x)')).toEqual({ title: null, summary: null });
	});

	it('formats diagnostics with the first message line only', () => {
		const out = formatDiagnostics([
			{ code: 'TL100', severity: 'error', message: 'Bad thing\n  at stack', hint: 'Do the other thing' },
			{ code: 'TL307', severity: 'info', message: 'floating' },
			OFFSCREEN,
		]);
		expect(out).toBe("- TL100 error: Bad thing Fix: Do the other thing\n- TL303 warning (mesh 'lamp'): Mesh 'lamp' is outside the camera view.");
	});

	it('words the repair message by problem kind', () => {
		const quality = repairMessage({ request: 'a nook', code: SCRIPT, problem: { kind: 'quality', message: 'x', diagnostics: [OFFSCREEN] } });
		expect(quality).toContain('compiles, but the compiler flagged problems');
		expect(quality).toContain('TL303');
		const compile = repairMessage({ request: 'a nook', code: SCRIPT, problem: { kind: 'compile', message: 'Boom\nstack', diagnostics: [] } });
		expect(compile).toContain('rejected this scene script');
		expect(compile).toContain('- Boom');
	});
});

describe('Scene Forge loop', () => {
	it('returns the first build the compiler accepts', async () => {
		const w = writer([`\n${SCRIPT}`].map((s) => s.trim()));
		const b = builder([OK_BUILD()]);
		const events = [];
		const out = await forgeScene({ prompt: 'a reading nook', writeImpl: w.impl, buildImpl: b.impl, onEvent: (e) => events.push(e.stage) });
		expect(out.title).toBe('Reading nook');
		expect(out.attempts).toEqual([{ attempt: 1, ok: true }]);
		expect(events).toEqual(['writing', 'building', 'built']);
	});

	it('feeds compiler errors back until the script compiles', async () => {
		const w = writer([SCRIPT, SCRIPT.replace('rug', 'carpet')]);
		const b = builder([BAD_BUILD(), OK_BUILD()]);
		const out = await forgeScene({ prompt: 'a reading nook', writeImpl: w.impl, buildImpl: b.impl });
		expect(b.calls).toHaveLength(2);
		expect(w.calls[1]).toContain('ReferenceError: Foo is not defined');
		expect(w.calls[1]).not.toContain('at sandbox:3:1');
		expect(out.attempts.map((a) => (a.ok ? 'ok' : a.problem.kind))).toEqual(['compile', 'ok']);
	});

	it('runs one polish round and keeps the polished build when it is no worse', async () => {
		const w = writer([SCRIPT, `${SCRIPT}\n// polished`]);
		const b = builder([OK_BUILD([OFFSCREEN]), OK_BUILD()]);
		const out = await forgeScene({ prompt: 'a reading nook', writeImpl: w.impl, buildImpl: b.impl });
		expect(w.calls[1]).toContain('flagged problems');
		expect(out.code).toContain('// polished');
	});

	it('keeps the compiled build when the polish rewrite breaks the script', async () => {
		const w = writer([SCRIPT, 'scene.add(broken'] );
		const b = builder([OK_BUILD([OFFSCREEN]), BAD_BUILD()]);
		const out = await forgeScene({ prompt: 'a reading nook', writeImpl: w.impl, buildImpl: b.impl });
		expect(out.code).toBe(SCRIPT);
		expect(b.calls).toHaveLength(2);
		expect(w.calls).toHaveLength(2);
	});

	it('keeps the compiled build when the polish writer is down', async () => {
		const w = writer([SCRIPT, new Error('ladder down')]);
		const b = builder([OK_BUILD([OFFSCREEN])]);
		const out = await forgeScene({ prompt: 'a reading nook', writeImpl: w.impl, buildImpl: b.impl });
		expect(out.code).toBe(SCRIPT);
	});

	it('keeps the earlier build when the polish comes back with more flaws', async () => {
		const w = writer([SCRIPT, `${SCRIPT}\n// worse`]);
		const b = builder([OK_BUILD([OFFSCREEN]), OK_BUILD([OFFSCREEN, { ...OFFSCREEN, node: 'chair' }])]);
		const out = await forgeScene({ prompt: 'a reading nook', writeImpl: w.impl, buildImpl: b.impl });
		expect(out.code).toBe(SCRIPT);
	});

	it('throws scene_failed with the last problem after the repair budget', async () => {
		const w = writer([SCRIPT]);
		const b = builder([BAD_BUILD()]);
		const err = await forgeScene({ prompt: 'a reading nook', writeImpl: w.impl, buildImpl: b.impl }).catch((e) => e);
		expect(err).toBeInstanceOf(SceneForgeError);
		expect(err.code).toBe('scene_failed');
		expect(err.status).toBe(422);
		expect(b.calls).toHaveLength(4);
		expect(err.detail.lastProblem).toEqual({ kind: 'compile', message: 'ReferenceError: Foo is not defined' });
	});

	it('maps an export failure to an export problem and polish codes to warnings only', () => {
		expect(buildProblem({ ok: false, stage: 'convert', error: 'GLB failed' }).kind).toBe('export');
		expect(polishDiagnostics({ diagnostics: [OFFSCREEN, { code: 'TL307', severity: 'info' }, { code: 'TL601', severity: 'warning' }] })).toEqual([OFFSCREEN]);
	});
});

describe('Scene Forge service input', () => {
	it('cleans prompts, scripts and images', () => {
		expect(() => cleanPrompt('  a ')).toThrow(SceneForgeError);
		expect(cleanPrompt('', { required: false })).toBe('');
		expect(cleanCode('a\r\nb')).toBe('a\nb');
		expect(() => cleanCode('   ')).toThrow(/scene script/);
		expect(() => cleanImage('https://example.com/x.png')).toThrow(/data:image/);
		expect(cleanImage('data:image/png;base64,iVBORw0KGgo=')).toBe('data:image/png;base64,iVBORw0KGgo=');
	});

	it('keeps compact stats and node traits only', () => {
		const stats = sceneStats({
			summary: { meshCount: 3, lightCount: 2, hasInteractivity: true },
			nodes: [{ name: 'door', xrTraits: ['grabbable'], interactivityEvents: ['onSelect'], vertices: [1, 2, 3] }, { name: '' }],
		});
		expect(stats.meshCount).toBe(3);
		expect(stats.hasInteractivity).toBe(true);
		expect(stats.nodes).toEqual([{ name: 'door', traits: ['grabbable'], events: ['onSelect'] }]);
	});
});

// Regression (2026-12-02): every script compiled without a `// title:` line
// was saved as "Hand-written scene", so the gallery filled with identical
// cards even when the caller sent a prompt or the scene named its objects.
describe('Scene Forge titles for compiled scripts', () => {
	// Real node shape from three_live_validate on the desk scene in production.
	const DESK = {
		nodes: [
			{ name: 'floor', meshIndex: 0, screenCoveragePct: 61 },
			{ name: 'desk-frame', screenCoveragePct: 9 },
			{ name: 'tabletop', meshIndex: 1, screenCoveragePct: 7.5 },
			{ name: 'leg', meshIndex: 2, screenCoveragePct: 0.4 },
			{ name: 'leg', meshIndex: 3, screenCoveragePct: 0.4 },
			{ name: 'lamp-shade', meshIndex: 7, screenCoveragePct: 2.1 },
			{ name: 'rubber-ball', meshIndex: 9, screenCoveragePct: 1.2 },
			{ name: 'switch-knob', meshIndex: 5, screenCoveragePct: 0.05 },
			{ name: 'Node_14', screenCoveragePct: 0 },
		],
	};

	it('prefers the script title, then the edit chain, then the prompt', () => {
		expect(codeSceneTitle({ meta: { title: 'Reading nook' }, prompt: 'x y z', validation: DESK })).toBe('Reading nook');
		expect(codeSceneTitle({ parent: { title: 'Desk lamp' }, validation: DESK })).toBe('Desk lamp (edited)');
		expect(codeSceneTitle({ prompt: 'a gear spinning on a dark floor under a spotlight', validation: DESK })).toBe('A gear spinning on a dark floor under');
	});

	it('names the scene after its largest named meshes, without floors or generated names', () => {
		expect(codeSceneTitle({ validation: DESK })).toBe('Tabletop, lamp shade and rubber ball');
		expect(codeSceneTitle({ validation: { nodes: [{ name: 'gear', meshIndex: 0, screenCoveragePct: 4 }, { name: 'floor', meshIndex: 1, screenCoveragePct: 50 }] } })).toBe('Gear');
		expect(codeSceneTitle({ validation: { nodes: [{ name: 'crate_01', meshIndex: 0 }, { name: 'crate_02', meshIndex: 1 }, { name: 'barrelStack', meshIndex: 2 }] } })).toBe('Crate and barrel stack');
	});

	it('falls back to a generic title only when nothing names the scene', () => {
		expect(codeSceneTitle({ validation: { nodes: [{ name: 'floor', meshIndex: 0 }, { name: 'Node_3', meshIndex: 1 }] } })).toBe('Hand-written scene');
		expect(codeSceneTitle({})).toBe('Hand-written scene');
	});
});

describe('Scene Forge gym observations', () => {
	it('drops the worker temp-file path three-live puts in observation.frame', () => {
		const obs = { step: 0, score: 0, bodies: [{ name: 'box', position: [0, 1, 0] }], frame: '/tmp/tl-NDwy7l/frame.png' };
		const out = publicObservation(obs);
		expect(out).not.toHaveProperty('frame');
		expect(out).toEqual({ step: 0, score: 0, bodies: [{ name: 'box', position: [0, 1, 0] }] });
		expect(publicObservation(null)).toBeNull();
	});
});

describe('Scene Forge AI proxy', () => {
	it('accepts only the exact worker key', () => {
		const env = { SCENE_FORGE_AI_KEY: 'k-123' };
		expect(workerKeyOk('Bearer k-123', env)).toBe(true);
		expect(workerKeyOk('Bearer k-124', env)).toBe(false);
		expect(workerKeyOk('Bearer k-123', {})).toBe(false);
		expect(workerKeyOk(undefined, env)).toBe(false);
	});

	it('serves browsers only from the site itself', () => {
		const req = (origin, host = 'three.ws') => ({ headers: { origin, host } });
		const prod = { appOrigin: 'https://three.ws', production: true };
		expect(sameSiteOrigin(req('https://three.ws'), prod)).toBe(true);
		expect(sameSiteOrigin(req('https://evil.example'), prod)).toBe(false);
		expect(sameSiteOrigin(req(undefined), prod)).toBe(false);
		expect(sameSiteOrigin(req('http://localhost:3000', 'localhost:3000'), prod)).toBe(false);
		expect(sameSiteOrigin(req('http://localhost:3000', 'localhost:3000'), { appOrigin: 'https://three.ws', production: false })).toBe(true);
	});

	it('flattens a multi-turn conversation and keeps images in order', () => {
		const out = flattenMessages([
			{ role: 'system', content: 'You write scenes.' },
			{ role: 'user', content: [{ type: 'text', text: 'Rebuild this.' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] },
			{ role: 'assistant', content: '```js\nscene.add(a)\n```' },
			{ role: 'user', content: [{ type: 'text', text: 'Closer to the photo.' }, { type: 'image_url', image_url: 'data:image/png;base64,BBBB' }] },
		]);
		expect(out.system).toBe('You write scenes.');
		expect(out.images).toEqual(['data:image/png;base64,AAAA', 'data:image/png;base64,BBBB']);
		expect(out.user).toContain('[User]\nRebuild this.');
		expect(out.user).toContain('[Your earlier reply]');
		expect(out.user.endsWith('Reply to the last User message.')).toBe(true);
		expect(() => flattenMessages([{ role: 'system', content: 'x' }])).toThrow(/no user text/);
	});

	it('answers text turns from the writer ladder in the OpenAI shape', async () => {
		const seen = [];
		const out = await chatCompletion(
			{ messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }], model: 'gpt-4o-mini' },
			{ writeImpl: async (o) => (seen.push(o), { text: 'reply', model: 'kimi' }), visionImpl: async () => { throw new Error('no'); } },
		);
		expect(seen[0]).toMatchObject({ system: 'S', user: 'U', tool: 'scene-forge-ai' });
		expect(out.object).toBe('chat.completion');
		expect(out.model).toBe('kimi');
		expect(out.choices[0].message).toEqual({ role: 'assistant', content: 'reply' });
	});

	it('answers image turns from the vision chain with every image attached', async () => {
		let call;
		const out = await chatCompletion(
			{ messages: [{ role: 'user', content: [{ type: 'text', text: 'Compare' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,BBBB' } }] }] },
			{ writeImpl: async () => { throw new Error('no'); }, visionImpl: async (o) => ((call = o), { text: 'seen', model: 'vlm', usage: { input: 5, output: 2 } }) },
		);
		expect(call.imageBase64).toBe('AAAA');
		expect(call.extraImages).toEqual([{ imageBase64: 'BBBB', mimeType: 'image/jpeg' }]);
		// three-live's photo tools must answer on a deployment with no vision key.
		expect(call.keyless).toBe(true);
		expect(out.usage.total_tokens).toBe(7);
		expect(out.choices[0].message.content).toBe('seen');
	});

	it('refuses non-image and plain-http image references', async () => {
		await expect(inlineImage('http://example.com/a.png')).rejects.toThrow(/https/);
		await expect(inlineImage('data:image/png;base64,QUJD')).resolves.toEqual({ imageBase64: 'QUJD', mimeType: 'image/png' });
	});

	it('returns one b64_json image from the image ladder', async () => {
		let asked;
		const out = await generateImage(
			{ prompt: 'brushed steel, tileable', n: 1, size: '1024x1024', response_format: 'b64_json' },
			{ imageImpl: async (p, o) => ((asked = { p, o }), { imageUrl: 'data:image/png;base64,UE5H', model: 'flux' }), bytesImpl: async (u) => u.split(',')[1] },
		);
		expect(asked.o.aspectRatio).toBe('1:1');
		expect(out.data).toEqual([{ b64_json: 'UE5H', revised_prompt: 'brushed steel, tileable' }]);
		await expect(generateImage({ prompt: '  ' })).rejects.toThrow(/prompt is required/);
	});

	it('reads a generated image stored in our own bucket from storage, not back over the CDN', async () => {
		// textToImage persists every image and hands back our own /cdn/<key> URL.
		// Fetching that URL went out through the public internet (and refused the
		// plain-http origin of a local run), so the bake tool failed right after
		// the image model had answered.
		const fetched = [];
		const read = [];
		const out = await imageBytes('http://localhost:3000/cdn/forge/text2img/abc.png', {
			fetchImpl: async (u) => (fetched.push(u), new Response('x')),
			keyOf: (u) => (u.includes('/cdn/') ? u.split('/cdn/')[1] : null),
			readStored: async (key) => (read.push(key), Buffer.from('PNGBYTES')),
		});
		expect(fetched).toEqual([]);
		expect(read).toEqual(['forge/text2img/abc.png']);
		expect(out).toBe(Buffer.from('PNGBYTES').toString('base64'));
	});

	it('still fetches third-party image URLs through the guarded fetch', async () => {
		const fetched = [];
		const out = await imageBytes('https://images.example.org/a.png', {
			fetchImpl: async (u) => (fetched.push(u), new Response(Buffer.from('EXT'))),
			keyOf: () => null,
			readStored: async () => { throw new Error('not ours'); },
		});
		expect(fetched).toEqual(['https://images.example.org/a.png']);
		expect(out).toBe(Buffer.from('EXT').toString('base64'));
	});
});
