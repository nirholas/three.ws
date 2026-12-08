/**
 * Scene kit library and delivery (api/_lib/scene-kit.js, api/scene-kit.js).
 *
 *   - The brainstorm is validated strictly: bad objects and duplicates are
 *     dropped, a short list is refused, nothing is ever invented.
 *   - It leads with Nemotron on NVIDIA NIM and falls back through the real LLM
 *     chain (api/_lib/llm.js) when NIM fails or answers unusable JSON; only the
 *     network is replaced.
 *   - A failed round is retried once with the validation error.
 *   - An unsafe idea is refused before any model is asked.
 *   - The layout, the OpenUSD stage, the Blender script and the estimate agree.
 *   - The zip and the stage delivery carry every finished object and name the
 *     ones that failed.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { unzipSync, zipSync, strToU8 } from 'fflate';

vi.mock('../api/_lib/usage.js', () => ({ recordEvent: vi.fn() }));
vi.mock('../api/_lib/db.js', () => ({ sql: vi.fn(async () => []) }));

const { llmComplete, resetLlmCooldowns, NVIDIA_NEMOTRON_MODEL } = await import('../api/_lib/llm.js');
const kit = await import('../api/_lib/scene-kit.js');
const {
	parseProposals,
	brainstorm,
	readIdea,
	moderateIdea,
	kitPrompt,
	slugs,
	layoutKit,
	composeStage,
	blenderScript,
	kitEstimate,
	SceneKitError,
	MAX_OBJECTS,
} = kit;

const proposal = (n, extra = {}) => ({
	style: 'Weathered pirate cove, salt-bleached wood, brass fittings, warm lantern light',
	objects: Array.from({ length: n }, (_, i) => ({
		name: `Object Number ${i + 1}`,
		prompt: `A distinct sea-worn wooden prop number ${i + 1} with brass bands and rope wrapped handles`,
		size_m: 0.5 + i * 0.1,
	})),
	...extra,
});
const asText = (o) => JSON.stringify(o);
const safe = async () => ({ checked: true, flagged: false });

describe('validating a brainstorm', () => {
	it('accepts a clean reply, inside code fences and prose too', () => {
		const out = parseProposals('Here you go:\n```json\n' + asText(proposal(6)) + '\n```', { count: 6 });
		expect(out.ok).toBe(true);
		expect(out.objects).toHaveLength(6);
		expect(out.style).toMatch(/pirate cove/);
	});

	it('drops duplicate names and prompts, and objects that fail the schema', () => {
		const p = proposal(6);
		p.objects.push({ ...p.objects[0], name: 'object number 1!' }); // same name, punctuation aside
		p.objects.push({ ...p.objects[1], name: 'Another Name' }); // same prompt
		p.objects.push({ name: 'Too Big', prompt: 'A mountain that is far larger than any prop could be', size_m: 9000 });
		p.objects.push({ name: '', prompt: 'nameless thing with enough words to pass', size_m: 1 });
		const out = parseProposals(asText(p), { count: 12 });
		expect(out.ok).toBe(true);
		expect(out.objects.map((o) => o.name)).toEqual(p.objects.slice(0, 6).map((o) => o.name));
		expect(out.dropped.map((d) => d.reason)).toEqual(['duplicate', 'duplicate', 'size_m must be at most 30', 'an object name is empty']);
	});

	it('refuses fewer than 4 distinct objects instead of padding the list', () => {
		const p = proposal(3);
		p.objects.push({ ...p.objects[0] });
		const out = parseProposals(asText(p), { count: 8 });
		expect(out).toEqual({ ok: false, error: expect.stringMatching(/only 3 valid, distinct objects; at least 4/) });
	});

	it('refuses a reply that is not JSON, or has no style', () => {
		expect(parseProposals('Sure! A chest, a boat and a lantern.').ok).toBe(false);
		expect(parseProposals(asText({ objects: proposal(5).objects })).error).toMatch(/expected string/i);
	});

	it('keeps at most the number asked for', () => {
		expect(parseProposals(asText(proposal(10)), { count: 5 }).objects).toHaveLength(5);
	});

	it('reads the idea and count strictly', () => {
		expect(readIdea({ idea: '  a  pirate cove ' })).toEqual({ idea: 'a pirate cove', count: 8 });
		expect(() => readIdea({ idea: 'x' })).toThrow(SceneKitError);
		expect(() => readIdea({ idea: 'a cove', count: 13 })).toThrow(/between 4 and 12/);
		expect(() => readIdea({ idea: 'a cove', count: 3 })).toThrow(/between 4 and 12/);
		expect(readIdea({ idea: 'a cove', count: 12 }).count).toBe(MAX_OBJECTS);
	});
});

describe('the brainstorm on the real LLM chain', () => {
	const realFetch = globalThis.fetch;
	const saved = {};
	beforeEach(() => {
		for (const k of ['NVIDIA_API_KEY', 'GROQ_API_KEY']) saved[k] = process.env[k];
		process.env.NVIDIA_API_KEY = 'nvapi-test';
		process.env.GROQ_API_KEY = 'gsk-test';
		resetLlmCooldowns();
	});
	afterEach(() => {
		globalThis.fetch = realFetch;
		for (const [k, v] of Object.entries(saved)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
		resetLlmCooldowns();
	});

	function network(nim) {
		const asked = [];
		globalThis.fetch = vi.fn(async (url, init) => {
			const host = new URL(url).host;
			const body = JSON.parse(init.body);
			asked.push({ host, model: body.model });
			if (host === 'integrate.api.nvidia.com') return nim(body);
			return new Response(JSON.stringify({ choices: [{ message: { content: asText(proposal(6)) } }] }), {
				status: 200,
				headers: { 'content-type': 'application/json' },
			});
		});
		return asked;
	}

	it('asks Nemotron on NVIDIA NIM first, and uses its answer', async () => {
		const asked = network(() => new Response(JSON.stringify({ choices: [{ message: { content: asText(proposal(6)) } }] }), { status: 200 }));
		const out = await brainstorm({ idea: 'a pirate cove', count: 6 }, { complete: llmComplete, moderate: safe });
		expect(asked[0]).toEqual({ host: 'integrate.api.nvidia.com', model: NVIDIA_NEMOTRON_MODEL });
		expect(asked).toHaveLength(1);
		expect(out).toMatchObject({ provider: 'nvidia', model: NVIDIA_NEMOTRON_MODEL, nvidia: true });
		expect(out.objects).toHaveLength(6);
	});

	it('falls back down the chain when NIM is down', async () => {
		const asked = network(() => new Response('upstream unavailable', { status: 503 }));
		const out = await brainstorm({ idea: 'a pirate cove', count: 6 }, { complete: llmComplete, moderate: safe });
		expect(asked[0].host).toBe('integrate.api.nvidia.com');
		expect(asked.length).toBeGreaterThan(1);
		expect(out.nvidia).toBe(false);
		expect(out.provider).not.toBe('nvidia');
		expect(out.objects).toHaveLength(6);
	});

	it('falls back when NIM answers with something that is not a valid kit', async () => {
		const asked = network(() => new Response(JSON.stringify({ choices: [{ message: { content: 'A chest, a boat, a lantern.' } }] }), { status: 200 }));
		const out = await brainstorm({ idea: 'a pirate cove', count: 6 }, { complete: llmComplete, moderate: safe });
		expect(asked[0].host).toBe('integrate.api.nvidia.com');
		expect(out.nvidia).toBe(false);
		expect(out.objects).toHaveLength(6);
	});
});

describe('the brainstorm retry and refusals', () => {
	// A stand-in for llmComplete that hands each scripted reply to the caller's
	// accept predicate the way the chain does.
	function scripted(replies) {
		const calls = [];
		const complete = async (opts) => {
			calls.push(opts);
			const text = replies.shift();
			if (opts.accept && !opts.accept(text)) throw Object.assign(new Error('unusable'), { code: 'unusable_completion' });
			return { text, provider: 'nvidia', model: NVIDIA_NEMOTRON_MODEL };
		};
		return { calls, complete };
	}

	it('retries once with the validation error in the prompt', async () => {
		const { calls, complete } = scripted([asText(proposal(2)), asText(proposal(5))]);
		const out = await brainstorm({ idea: 'a pirate cove', count: 5 }, { complete, moderate: safe });
		expect(calls).toHaveLength(2);
		expect(calls[0].user).not.toMatch(/rejected/);
		expect(calls[1].user).toMatch(/previous reply was rejected: only 2 valid, distinct objects/);
		expect(calls[0]).toMatchObject({ preferNvidia: true, nvidiaModel: NVIDIA_NEMOTRON_MODEL });
		expect(out.objects).toHaveLength(5);
	});

	it('fails after the retry instead of inventing objects', async () => {
		const { calls, complete } = scripted(['not json', asText(proposal(1))]);
		const err = await brainstorm({ idea: 'a pirate cove', count: 5 }, { complete, moderate: safe }).catch((e) => e);
		expect(calls).toHaveLength(2);
		expect(err).toBeInstanceOf(SceneKitError);
		expect(err).toMatchObject({ status: 502, code: 'brainstorm_failed' });
		expect(err.objects).toBeUndefined();
	});

	it('refuses an unsafe idea before asking any model', async () => {
		const { calls, complete } = scripted([asText(proposal(5))]);
		const moderate = async () => ({ checked: true, flagged: true, categories: ['Violence'] });
		const err = await brainstorm({ idea: 'something unsafe', count: 5 }, { complete, moderate }).catch((e) => e);
		expect(err).toMatchObject({ status: 422, code: 'unsafe_idea', categories: ['Violence'] });
		expect(calls).toHaveLength(0);
	});

	it('moderates on the chat path and fails open when the classifier is down, saying so', async () => {
		const classify = vi.fn(async () => ({ flagged: true, categories: ['Weapons'], model: 'nemoguard' }));
		expect(await moderateIdea('x', { classify, key: 'k' })).toMatchObject({ checked: true, flagged: true, categories: ['Weapons'] });
		expect(classify).toHaveBeenCalledWith({ user: 'x' }, expect.objectContaining({ key: 'k' }));
		const down = async () => {
			throw new Error('timeout');
		};
		expect(await moderateIdea('x', { classify: down, key: 'k' })).toMatchObject({ checked: false, flagged: false });
		expect(await moderateIdea('x', { key: null })).toMatchObject({ checked: false, reason: 'unconfigured' });
	});
});

describe('objects, layout and delivery files', () => {
	const objects = [
		{ name: 'Treasure Chest', slug: 'treasure_chest', size_m: 0.9, ok: true, glb_url: 'https://cdn.example/chest.glb' },
		{ name: 'Rowboat', slug: 'rowboat', size_m: 3.2, ok: true, glb_url: 'https://cdn.example/boat.glb' },
		{ name: 'Lantern Post', slug: 'lantern_post', size_m: 2, ok: false, error: 'The 3D generator failed.' },
		{ name: 'Rope Coil', slug: 'rope_coil', size_m: 0.5, ok: true, glb_url: 'https://cdn.example/rope.glb' },
	];

	it('composes the Forge prompt from the object and the style, within the Forge limit', () => {
		expect(kitPrompt({ prompt: 'A brass lantern.' }, 'Pirate cove, warm light.')).toBe('A brass lantern. Style: Pirate cove, warm light.');
		expect(kitPrompt({ prompt: 'x'.repeat(990) }, 'style').length).toBe(1000);
	});

	it('makes unique, file-safe slugs', () => {
		expect(slugs(['Rowboat', 'Rowboat', '3 Barrels', 'Ça va?', ''])).toEqual(['rowboat', 'rowboat_2', 'o_3_barrels', 'ca_va', 'object']);
	});

	it('lays objects out without overlap, centered on the origin', () => {
		const sizes = [0.9, 3.2, 2, 0.5, 1.1, 0.3, 4, 0.7];
		const { positions, width, depth } = layoutKit(sizes);
		expect(positions).toHaveLength(sizes.length);
		for (let i = 0; i < sizes.length; i++) {
			for (let j = i + 1; j < sizes.length; j++) {
				const dx = Math.abs(positions[i].x - positions[j].x);
				const dy = Math.abs(positions[i].y - positions[j].y);
				const reach = (sizes[i] + sizes[j]) / 2;
				expect(dx >= reach || dy >= reach).toBe(true);
			}
		}
		for (const p of positions) {
			expect(Math.abs(p.x)).toBeLessThanOrEqual(width / 2);
			expect(Math.abs(p.y)).toBeLessThanOrEqual(depth / 2);
		}
	});

	it('writes a Z-up, meters stage that references every finished object at its place and names the failed one', () => {
		const { usda, layout, placed, failed } = composeStage({ idea: 'a pirate cove', style: 'weathered', objects });
		expect(usda.startsWith('#usda 1.0')).toBe(true);
		expect(usda).toContain('upAxis = "Z"');
		expect(usda).toContain('metersPerUnit = 1');
		expect(usda).toContain('defaultPrim = "Kit"');
		expect(placed).toBe(3);
		expect(failed).toEqual(['Lantern Post']);
		expect(usda).toContain('string[] "threews:failed" = ["Lantern Post"]');
		expect(usda).toContain('# Not generated: Lantern Post (The 3D generator failed.)');
		expect(usda).not.toContain('objects/lantern_post');
		for (const o of objects.filter((x) => x.ok)) expect(usda).toContain(`prepend references = @./objects/${o.slug}/asset.usd@`);
		const boat = layout.positions[1];
		expect(usda).toContain(`double3 xformOp:translate = (${boat.x}, ${boat.y}, 0)`);
		expect(usda).toContain('def PhysicsScene "PhysicsScene"');
	});

	it('writes a Blender script with the same layout, the size hints and the failed names', () => {
		const py = blenderScript({ idea: 'a pirate cove', style: 'weathered', objects });
		const { positions } = layoutKit(objects.map((o) => o.size_m));
		expect(py).toContain('bpy.ops.import_scene.gltf(filepath=model_path(entry))');
		expect(py).toContain(`"slug": "rowboat", "size_m": 3.2, "x": ${positions[1].x}, "y": ${positions[1].y}, "url": "https://cdn.example/boat.glb"`);
		expect(py).toMatch(/NOT_GENERATED = \[\n {4}"Lantern Post",\n\]/);
		expect(py).not.toContain('"slug": "lantern_post"');
	});

	it('estimates from the slower of the image rate and the measured job, plus the wait already in line', () => {
		const e = kitEstimate({
			count: 4,
			rate: { intervalMs: 45_000, basis: 'measured', waitAheadMs: 90_000, depth: 2 },
			job: { ms: 120_000, basis: 'measured', samples: 40 },
		});
		expect(e).toMatchObject({ seconds: 90 + 4 * 120, per_object_seconds: 120, wait_ahead_seconds: 90, people_waiting: 2 });
		expect(e.basis).toEqual({ image_rate: 'measured', job: 'measured', job_samples: 40 });
		const throttled = kitEstimate({ count: 2, rate: { intervalMs: 300_000, basis: 'stated', waitAheadMs: 0 }, job: { ms: 60_000, basis: 'published' } });
		expect(throttled.per_object_seconds).toBe(300);
	});
});

describe('time left while a kit runs', () => {
	const est = { seconds: 600, per_object_seconds: 150 };
	const t0 = 1_000_000;

	it('counts down the running object instead of holding the estimate flat between refreshes', async () => {
		const { remainingSeconds } = await import('../src/scene-kit/kit-rules.js');
		const items = [{ status: 'running', started_at: t0 }, { status: 'pending' }, { status: 'pending' }, { status: 'pending' }];
		expect(remainingSeconds(est, items, t0)).toBe(600);
		expect(remainingSeconds(est, items, t0 + 60_000)).toBe(540);
		expect(remainingSeconds(est, items, t0 + 120_000)).toBe(480);
	});

	it('never credits the running object with more than most of one object, so an overrun does not read as done', async () => {
		const { remainingSeconds } = await import('../src/scene-kit/kit-rules.js');
		const items = [{ status: 'queued', started_at: t0 }, { status: 'pending' }];
		expect(remainingSeconds({ seconds: 300, per_object_seconds: 150 }, items, t0 + 900_000)).toBe(165);
		expect(remainingSeconds({ seconds: 150, per_object_seconds: 150 }, [{ status: 'running', started_at: t0 }], t0 + 900_000)).toBe(30);
	});

	it('ignores a clock ahead of the server and objects that are not running', async () => {
		const { remainingSeconds } = await import('../src/scene-kit/kit-rules.js');
		expect(remainingSeconds(est, [{ status: 'running', started_at: t0 + 50_000 }], t0)).toBe(600);
		expect(remainingSeconds(est, [{ status: 'done', started_at: t0 }, { status: 'pending' }], t0 + 60_000)).toBe(600);
		expect(remainingSeconds(null, [], t0)).toBeNull();
	});
});

describe('delivery endpoints', () => {
	const batch = {
		batch_id: 'kit-1',
		kind: 'kit',
		kit: { idea: 'a pirate cove', style: 'weathered' },
		created_at: '2026-12-08T00:00:00.000Z',
		items: [
			{ index: 0, name: 'Treasure Chest', size_m: 0.9, status: 'done', glb_url: 'https://cdn.example/chest.glb', prompt: 'a chest' },
			{ index: 1, name: 'Rowboat', size_m: 3.2, status: 'failed', message: 'The 3D generator failed.', prompt: 'a boat' },
			{ index: 2, name: 'Rope Coil', size_m: 0.5, status: 'done', glb_url: 'https://cdn.example/rope.glb', prompt: 'a coil' },
		],
	};

	async function loadHandler({ startUsdExport }) {
		vi.resetModules();
		vi.doMock('../api/_lib/usage.js', () => ({ recordEvent: vi.fn() }));
		vi.doMock('../api/_lib/db.js', () => ({ sql: vi.fn(async () => []) }));
		vi.doMock('../api/_lib/rate-limit.js', () => ({
			limits: { sceneKitDeliver: async () => ({ success: true }), sceneKitPropose: async () => ({ success: true }) },
			clientIp: () => '203.0.113.9',
		}));
		vi.doMock('../api/_lib/creator-account.js', () => ({
			requireCreator: async () => ({ user: { id: 'acct-kit' } }),
			resolveCreator: async () => ({ user: { id: 'acct-kit' } }),
		}));
		vi.doMock('../api/forge-batch.js', () => ({
			MAX_KIT_ITEMS: 12,
			loadOwnedBatch: async (req, who, id) => ({ queue: true, batch: id === 'kit-1' ? batch : null }),
		}));
		vi.doMock('../api/_lib/usd-export.js', async (orig) => ({ ...(await orig()), startUsdExport }));
		return (await import('../api/scene-kit.js')).default;
	}

	function req(url) {
		return { method: 'GET', url, headers: { host: 'three.ws', 'x-forwarded-proto': 'https' }, on() {} };
	}
	function res() {
		const chunks = [];
		return {
			statusCode: 200,
			headers: {},
			chunks,
			setHeader(k, v) {
				this.headers[String(k).toLowerCase()] = v;
			},
			getHeader(k) {
				return this.headers[String(k).toLowerCase()];
			},
			write(c) {
				chunks.push(Buffer.from(c));
				return true;
			},
			end(c) {
				if (c) chunks.push(Buffer.from(c));
				this.ended = true;
			},
			body() {
				return Buffer.concat(this.chunks);
			},
			json() {
				return JSON.parse(this.body().toString('utf8'));
			},
		};
	}

	const realFetch = globalThis.fetch;
	afterEach(() => {
		globalThis.fetch = realFetch;
		vi.doUnmock('../api/forge-batch.js');
		vi.doUnmock('../api/_lib/usd-export.js');
		vi.doUnmock('../api/_lib/creator-account.js');
		vi.doUnmock('../api/_lib/rate-limit.js');
	});

	const glb = (tag) => new Uint8Array([0x67, 0x6c, 0x54, 0x46, ...strToU8(tag)]);

	it('zips every finished GLB with the manifest and the Blender script, and names the failed object', async () => {
		const handler = await loadHandler({ startUsdExport: vi.fn() });
		globalThis.fetch = vi.fn(async (url) => new Response(glb(String(url))));
		const r = res();
		await handler(req('/api/scene-kit?batch=kit-1&deliver=zip'), r);
		expect(r.statusCode).toBe(200);
		expect(r.headers['content-type']).toBe('application/zip');
		const files = unzipSync(new Uint8Array(r.body()));
		expect(Object.keys(files).sort()).toEqual(['README.txt', 'import_kit.py', 'manifest.json', 'models/rope_coil.glb', 'models/treasure_chest.glb']);
		const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']));
		expect(manifest.not_generated).toEqual(['Rowboat']);
		expect(manifest.objects[1]).toMatchObject({ name: 'Rowboat', status: 'not_generated', reason: 'The 3D generator failed.' });
		expect(new TextDecoder().decode(files['README.txt'])).toContain('Rowboat: The 3D generator failed.');
	});

	it('reports OpenUSD progress per object, then streams the stage with each asset', async () => {
		let status = 'running';
		const startUsdExport = vi.fn(async ({ src, size_m, label }) => ({
			job: 'a'.repeat(40),
			status,
			stage_label: status === 'done' ? 'Ready' : 'Converting to OpenUSD',
			progress: status === 'done' ? 1 : 0.3,
			...(status === 'done'
				? { files: { zip: `${src}.usd.zip`, report: `${src}.report.json` }, summary: { label, size_m, passed: true } }
				: {}),
		}));
		const handler = await loadHandler({ startUsdExport });
		const r1 = res();
		await handler(req('/api/scene-kit?batch=kit-1&deliver=usd'), r1);
		expect(r1.json()).toMatchObject({ status: 'running', ready: false });
		expect(startUsdExport).toHaveBeenCalledWith({ src: 'https://cdn.example/chest.glb', prompt: 'a chest', label: 'Treasure Chest', size_m: 0.9 });
		expect(r1.json().objects.map((o) => o.status)).toEqual(['running', 'not_generated', 'running']);

		const early = res();
		await handler(req('/api/scene-kit?batch=kit-1&deliver=usd&download=1'), early);
		expect(early.statusCode).toBe(409);

		status = 'done';
		globalThis.fetch = vi.fn(async (url) => {
			const u = String(url);
			if (u.endsWith('.report.json')) return new Response(JSON.stringify({ validation: { passed: true } }));
			return new Response(zipSync({ 'asset.usd': strToU8('PXR-USDC'), 'textures/base.png': new Uint8Array([1, 2, 3]) }));
		});
		const r2 = res();
		await handler(req('/api/scene-kit?batch=kit-1&deliver=usd&download=1'), r2);
		expect(r2.statusCode).toBe(200);
		const files = unzipSync(new Uint8Array(r2.body()));
		expect(Object.keys(files).sort()).toEqual([
			'README.txt',
			'manifest.json',
			'objects/rope_coil/asset.usd',
			'objects/rope_coil/textures/base.png',
			'objects/treasure_chest/asset.usd',
			'objects/treasure_chest/textures/base.png',
			'scene.usda',
			'validation.json',
		]);
		const usda = new TextDecoder().decode(files['scene.usda']);
		expect(usda).toContain('@./objects/treasure_chest/asset.usd@');
		expect(usda).toContain('"threews:failed" = ["Rowboat"]');
		expect(JSON.parse(new TextDecoder().decode(files['validation.json'])).objects[0].validation).toEqual({ passed: true });
	});

	it('answers a kit that is not the caller\'s with 404', async () => {
		const handler = await loadHandler({ startUsdExport: vi.fn() });
		const r = res();
		await handler(req('/api/scene-kit?batch=someone-else&deliver=zip'), r);
		expect(r.statusCode).toBe(404);
		expect(r.json().error).toBe('kit_not_found');
	});
});
