// Synthetic Data Studio API layer: api/_lib/synthetic.js and the
// generate_synthetic_dataset MCP tool, talking to a real HTTP server on
// loopback that speaks the workers/synthetic-data contract. Only the catalog
// lookup, the worker address and the sleep between polls are injected.

import { createServer } from 'node:http';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createSyntheticHandler, toolDefs } from '../api/_mcp3d/tools/synthetic.js';
import {
	parseRecipe,
	pollSyntheticJob,
	priceAtomicsFor,
	quoteFor,
	resolveAssets,
	startSyntheticJob,
	SyntheticError,
	toJob,
} from '../api/_lib/synthetic.js';

const KEY = 'worker-secret';
const JOB = 'a'.repeat(40);
const GLB = 'https://93.184.216.34/models/crate.glb';

const worker = { posts: [], polls: 0, doneAfter: 3, refuse: null };

const DONE = {
	job_id: JOB,
	status: 'done',
	stage: 'done',
	progress: 1,
	images: 12,
	images_done: 12,
	files: {
		zip: 'https://storage.googleapis.com/b/synthetic/x/dataset.zip',
		report: 'https://storage.googleapis.com/b/synthetic/x/report.json',
		preview_grid: 'https://storage.googleapis.com/b/synthetic/x/grid.jpg',
	},
	summary: { images: 12, annotations: 40, class_histogram: { crate: 40 } },
};

function startWorker() {
	return new Promise((resolve) => {
		const server = createServer((req, res) => {
			let raw = '';
			req.on('data', (c) => (raw += c));
			req.on('end', () => {
				const send = (status, body) => {
					res.writeHead(status, { 'content-type': 'application/json' });
					res.end(JSON.stringify(body));
				};
				if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, { detail: 'invalid API key' });
				if (req.method === 'POST' && req.url === '/jobs') {
					if (worker.refuse) return send(worker.refuse.status, { detail: worker.refuse.detail });
					worker.posts.push(JSON.parse(raw));
					worker.polls = 0;
					return send(202, { job_id: JOB, status: 'queued', stage: 'queued', progress: 0, images: 12 });
				}
				if (req.method === 'GET' && req.url === `/jobs/${JOB}`) {
					worker.polls += 1;
					if (worker.polls < worker.doneAfter) {
						return send(200, { job_id: JOB, status: 'running', stage: 'rendering', progress: 0.456, images: 12, images_done: 5 });
					}
					return send(200, DONE);
				}
				send(404, { detail: 'job not found' });
			});
		});
		server.listen(0, '127.0.0.1', () => resolve(server));
	});
}

let server;
let config;
const recipe = (over = {}) => ({
	classes: [{ name: 'crate', source: { type: 'glb', url: GLB } }],
	images: 12,
	...over,
});

beforeAll(async () => {
	server = await startWorker();
	const base = `http://127.0.0.1:${server.address().port}`;
	config = () => ({ base, key: KEY });
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
	worker.posts = [];
	worker.polls = 0;
	worker.refuse = null;
});

describe('parseRecipe and pricing', () => {
	it('rejects an invalid recipe with every problem listed', () => {
		let err;
		try {
			parseRecipe({ classes: [], images: 0 });
		} catch (e) {
			err = e;
		}
		expect(err).toBeInstanceOf(SyntheticError);
		expect(err.status).toBe(422);
		expect(err.code).toBe('invalid_recipe');
		expect(err.details.errors.length).toBeGreaterThan(0);
	});

	it('prices 24 images or fewer as the free preview and larger renders in atomics', () => {
		expect(priceAtomicsFor(parseRecipe(recipe({ images: 24 })))).toBeNull();
		expect(quoteFor(parseRecipe(recipe({ images: 24 }))).free).toBe(true);
		const paid = quoteFor(parseRecipe(recipe({ images: 1000 })));
		expect(paid.free).toBe(false);
		expect(paid.total_usdc).toBe(20);
		expect(priceAtomicsFor(parseRecipe(recipe({ images: 1000 })))).toBe('20000000');
	});

	it('never treats a photoreal render as free, even at 12 images', () => {
		const q = quoteFor(parseRecipe(recipe({ photoreal: true })));
		expect(q.free).toBe(false);
		expect(priceAtomicsFor(parseRecipe(recipe({ photoreal: true })))).not.toBeNull();
	});
});

describe('resolveAssets', () => {
	it('resolves a catalog class through the catalog and blocks an unknown id', async () => {
		const r = parseRecipe({ classes: [{ name: 'crate', source: { type: 'catalog', id: 'plastic_crate_01' } }], images: 12 });
		const ok = await resolveAssets(r, {}, { catalogItem: async (id) => (id === 'object:plastic_crate_01' ? { url: GLB } : null) });
		expect(ok).toEqual({ crate: GLB });
		await expect(resolveAssets(r, {}, { catalogItem: async () => null })).rejects.toMatchObject({
			status: 422,
			code: 'unresolved_assets',
		});
	});

	it('asks for a GLB when a class is a Forge prompt, and accepts one in assets', async () => {
		const r = parseRecipe({ classes: [{ name: 'robot', source: { type: 'forge', prompt: 'a small robot' } }], images: 12 });
		await expect(resolveAssets(r)).rejects.toMatchObject({ code: 'unresolved_assets' });
		expect(await resolveAssets(r, { robot: GLB })).toEqual({ robot: GLB });
	});

	it('refuses a non-public URL', async () => {
		const r = parseRecipe(recipe());
		await expect(resolveAssets(r, { crate: 'http://169.254.169.254/x.glb' })).rejects.toMatchObject({ code: 'unresolved_assets' });
	});
});

describe('worker calls', () => {
	it('starts a job with the bearer key and returns the public job shape', async () => {
		const r = parseRecipe(recipe());
		const job = await startSyntheticJob(r, { crate: GLB }, { config });
		expect(worker.posts[0].assets).toEqual({ crate: GLB });
		expect(worker.posts[0].recipe.images).toBe(12);
		expect(job).toMatchObject({ job: JOB, status: 'queued', poll: `/api/synthetic?job=${JOB}` });
	});

	it('maps a worker refusal to 422 with the worker detail', async () => {
		worker.refuse = { status: 422, detail: 'asset too large' };
		await expect(startSyntheticJob(parseRecipe(recipe()), { crate: GLB }, { config })).rejects.toMatchObject({
			status: 422,
			code: 'worker_refused',
			message: 'asset too large',
		});
	});

	it('reports not_configured when the worker address is missing', async () => {
		await expect(startSyntheticJob(parseRecipe(recipe()), {}, { config: () => ({ base: '', key: '' }) })).rejects.toMatchObject({
			status: 503,
			code: 'not_configured',
		});
	});

	it('polls, rejects a malformed id and maps an unknown job to 404', async () => {
		expect((await pollSyntheticJob(JOB, { config })).status).toBe('running');
		await expect(pollSyntheticJob('nope', { config })).rejects.toMatchObject({ status: 400 });
		await expect(pollSyntheticJob('b'.repeat(40), { config })).rejects.toMatchObject({ status: 404, code: 'job_not_found' });
	});

	it('turns a record into a job with a stage label and rounded progress', () => {
		expect(toJob({ job_id: JOB, status: 'running', stage: 'fetching', progress: 0.33333, images: 4 })).toMatchObject({
			stage_label: 'Downloading and preparing the models',
			progress: 0.33,
			images_done: 0,
		});
	});
});

describe('generate_synthetic_dataset tool', () => {
	let handler;
	beforeAll(() => {
		handler = createSyntheticHandler({
			resolve: (r, a) => resolveAssets(r, a),
			start: (r, a) => startSyntheticJob(r, a, { config }),
			poll: (j) => pollSyntheticJob(j, { config }),
			sleep: async () => {},
			pollMs: 0,
		});
	});

	it('is registered, not read-only and not destructive', () => {
		const def = toolDefs.find((d) => d.name === 'generate_synthetic_dataset');
		expect(Object.keys(def.inputSchema.properties)).toEqual(
			expect.arrayContaining(['recipe', 'assets', 'quote_only', 'job', 'wait_seconds']),
		);
		expect(def.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
	});

	it('quotes without rendering', async () => {
		const out = await handler({ recipe: recipe({ images: 1000 }), quote_only: true });
		expect(out.structuredContent.quote.total_usdc).toBe(20);
		expect(worker.posts).toHaveLength(0);
	});

	it('never tells a free preview caller a minimum charge applies', async () => {
		// Seen live on 2026-12-02: a 4-image quote read "free preview tier, minimum charge applied".
		const out = await handler({ recipe: recipe({ images: 4 }), quote_only: true });
		expect(out.structuredContent.quote.free).toBe(true);
		expect(out.content[0].text).toBe('Quote: 4 images, free preview tier.');
	});

	it('does not start a paid render, and points at the x402 route', async () => {
		const out = await handler({ recipe: recipe({ images: 1000 }) });
		expect(out.structuredContent).toMatchObject({ requires_payment: true, pay_url: 'https://three.ws/api/synthetic' });
		expect(worker.posts).toHaveLength(0);
	});

	it('renders a free preview, waits and returns the files', async () => {
		const out = await handler({ recipe: recipe(), wait_seconds: 30 });
		expect(out.isError).toBeUndefined();
		expect(worker.posts).toHaveLength(1);
		expect(out.content[0].text).toContain('Dataset ready: 12 images, 40 annotations (crate 40).');
		expect(out.content[0].text).toContain(DONE.files.zip);
		expect(out.structuredContent).toMatchObject({ job: JOB, status: 'done' });
	});

	it('returns the running job when the wait is zero, then collects it by id', async () => {
		const running = await handler({ recipe: recipe(), wait_seconds: 0 });
		expect(running.structuredContent.status).toBe('queued');
		expect(running.content[0].text).toContain(`job="${JOB}"`);
		worker.polls = 5;
		const done = await handler({ job: JOB });
		expect(done.structuredContent.status).toBe('done');
	});

	it('returns a tool error for an invalid recipe', async () => {
		const out = await handler({ recipe: { classes: [] } });
		expect(out.isError).toBe(true);
		expect(out.structuredContent.code).toBe('invalid_recipe');
	});
});
