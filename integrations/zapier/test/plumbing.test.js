'use strict';

// The request plumbing and dropdown paging, on cases a single live run does not
// reach: a rate limit, a request to another host, and a list longer than one
// page.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const App = require('../index');
const { compact, list, viewerUrl } = require('../lib/api');
const { fakeZ } = require('./fake-z');

const bundle = (inputData = {}, meta = {}) => ({ authData: { apiKey: 'sk_live_unit' }, inputData, meta: { page: 0, ...meta } });

describe('request plumbing', () => {
	it('attaches the key to three.ws only', async () => {
		const seen = [];
		const z = fakeZ((req) => (seen.push(req), { status: 200, response: { ok: true } }), bundle());
		await z.request({ url: 'https://three.ws/api/v1/me' });
		await z.request({ url: 'https://example.org/model.glb' });
		assert.equal(seen[0].headers.authorization, 'Bearer sk_live_unit');
		assert.equal(seen[1].headers.authorization, undefined);
		assert.equal(seen[1].headers['x-forge-client'], undefined);
	});

	it('turns 429 into a ThrottledError that honors Retry-After', async () => {
		const z = fakeZ(() => ({ status: 429, response: { error: 'rate_limited', message: 'Slow down.' }, retryAfter: '17' }), bundle());
		await assert.rejects(z.request({ url: 'https://three.ws/api/v1/agents' }), (err) => {
			assert.equal(err.name, 'ThrottledError');
			assert.equal(JSON.parse(err.message).delay, 17);
			return true;
		});
	});

	it('defaults to a 60 second retry when 429 has no Retry-After', async () => {
		const z = fakeZ(() => ({ status: 429, response: null }), bundle());
		await assert.rejects(z.request({ url: 'https://three.ws/api/v1/agents' }), (err) => JSON.parse(err.message).delay === 60);
	});

	it('keeps the API message, code and status on other errors', async () => {
		const z = fakeZ(() => ({ status: 400, response: { error: { code: 'invalid_parameter', message: 'name is too long.' } } }), bundle());
		await assert.rejects(z.request({ url: 'https://three.ws/api/v1/agents', method: 'POST', body: {} }), (err) => {
			assert.equal(err.code, 'invalid_parameter');
			assert.equal(err.status, 400);
			assert.equal(JSON.parse(err.message).message, 'name is too long. (HTTP 400)');
			return true;
		});
	});

	it('drops empty inputs and splits comma lists', () => {
		assert.deepEqual(compact({ a: 1, b: '', c: null, d: undefined, e: [], f: 0, g: false }), { a: 1, f: 0, g: false });
		assert.deepEqual(list(' a, b ,,c'), ['a', 'b', 'c']);
		assert.deepEqual(list(['x ', ' y']), ['x', 'y']);
		assert.equal(viewerUrl(null), null);
		assert.equal(viewerUrl('https://three.ws/cdn/a b.glb'), 'https://three.ws/viewer?src=https%3A%2F%2Fthree.ws%2Fcdn%2Fa%20b.glb');
	});
});

describe('dropdown paging', () => {
	const agentsPage = (cursor) => {
		if (!cursor) return { data: [{ id: 'a1', name: 'One' }], meta: { hasMore: true, nextCursor: 'c2' } };
		if (cursor === 'c2') return { data: [{ id: 'a2', name: 'Two' }], meta: { hasMore: false, nextCursor: null } };
		throw new Error(`unexpected cursor ${cursor}`);
	};
	const perform = App.triggers.list_agents.operation.perform;

	it('walks every page through the cursor store, then stops', async () => {
		const requests = [];
		const respond = (req) => {
			const cursor = new URL(req.url).searchParams.get('cursor');
			requests.push(cursor);
			return { status: 200, response: agentsPage(cursor) };
		};
		const z = fakeZ(respond, bundle());
		assert.deepEqual(await perform(z, bundle({}, { page: 0 })), [{ id: 'a1', name: 'One' }]);
		assert.equal(await z.cursor.get(), 'c2');
		assert.deepEqual(await perform(z, bundle({}, { page: 1 })), [{ id: 'a2', name: 'Two' }]);
		assert.deepEqual(await perform(z, bundle({}, { page: 2 })), [], 'the page after the last is empty, not page one again');
		assert.deepEqual(requests, [null, 'c2']);
	});

	it('never touches the cursor store when everything fits on page one', async () => {
		const z = fakeZ(() => ({ status: 200, response: { data: [{ id: 'a1', name: 'One' }], meta: { hasMore: false } } }), bundle());
		z.cursor.get = z.cursor.set = async () => assert.fail('the cursor store is not needed for one page');
		assert.deepEqual(await perform(z, bundle()), [{ id: 'a1', name: 'One' }]);
	});

	it('returns nothing for a later page with no stored cursor', async () => {
		const z = fakeZ(() => assert.fail('no request is needed'), bundle());
		assert.deepEqual(await App.triggers.list_models.operation.perform(z, bundle({}, { page: 3 })), []);
	});
});

describe('Generate 3D Model on a prompt Forge has cached', () => {
	const { exchange } = require('./fixtures/forge-cache-hit.json');

	it('returns the GLB from the submit response without polling', async () => {
		const requests = [];
		const z = fakeZ((req) => {
			requests.push(`${req.method} ${req.url}`);
			return exchange;
		}, bundle());
		const out = await App.creates.generate_model.operation.perform(z, bundle({ prompt: exchange.body.prompt, tier: 'draft' }));
		assert.deepEqual(requests, ['POST https://three.ws/api/forge']);
		assert.equal(out.status, 'done');
		assert.equal(out.cached, true);
		assert.equal(out.jobId, null);
		assert.equal(out.glbUrl, exchange.response.glb_url);
		assert.equal(out.viewerUrl, `https://three.ws/viewer?src=${encodeURIComponent(exchange.response.glb_url)}`);
		assert.equal(out.prompt, exchange.body.prompt);
	});
});

describe('Start Agent Run event stream', () => {
	const { lastRunEvent } = require('../creates/agents');
	const run = (status) => ({ id: 'r1', status });

	it('takes the done event, else the last status event', () => {
		const sse = (events) => events.map(([event, data, id]) => `${id ? `id: ${id}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
		assert.deepEqual(lastRunEvent(sse([['status', run('queued')], ['step', { seq: 1 }, 1], ['status', run('running')], ['done', run('completed')]])), run('completed'));
		assert.deepEqual(lastRunEvent(`${sse([['status', run('running')], ['reconnect', { after: 3 }]])}: keepalive\n\n`), run('running'));
		assert.equal(lastRunEvent(''), null);
		assert.deepEqual(lastRunEvent(`${sse([['status', run('running')]])}event: done\ndata: {"id":"r1","sta`), run('running'), 'a cut-off last event keeps the state before it');
	});
});

describe('3D Model Generation Failed', () => {
	it('includes stalled jobs unless Include Stalled Generations is turned off', async () => {
		const unfinished = [
			{ id: 'stalled', status: 'running', stalled: true },
			{ id: 'failed', status: 'failed', stalled: false },
		];
		const { perform, inputFields } = App.triggers.generation_failed.operation;
		const ids = async (inputData) => {
			const b = bundle(inputData);
			return (await perform(fakeZ(() => ({ status: 200, response: { unfinished } }), b), b)).map((g) => g.id);
		};
		assert.equal(inputFields.find((f) => f.key === 'includeStalled').default, 'true');
		assert.deepEqual(await ids({}), ['stalled', 'failed']);
		assert.deepEqual(await ids({ includeStalled: true }), ['stalled', 'failed']);
		assert.deepEqual(await ids({ includeStalled: false }), ['failed']);
	});
});
