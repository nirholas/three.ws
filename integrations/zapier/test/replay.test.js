'use strict';

// Offline replay of the recorded live run (test/fixtures/live-run.json):
// test/scenario.js runs every step again against the exact responses
// production gave, and every request the app makes must match the recorded
// one (method, URL with query, body) in the same order. A change that alters
// what the app sends, or how it reads a real response, fails here without a
// network or a key. Re-record with ZAPIER_LIVE=1 ZAPIER_RECORD=1 (see
// live.test.js).

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const App = require('../index');
const { timing } = require('../lib/api');
const { runScenario } = require('./scenario');
const { assertScenario } = require('./expectations');
const { fakeZ } = require('./fake-z');
const recording = require('./fixtures/live-run.json');

const sameUrl = (a, b) => {
	const x = new URL(a);
	const y = new URL(b);
	const query = (u) => [...u.searchParams.entries()].sort(([p], [q]) => p.localeCompare(q));
	return x.origin === y.origin && x.pathname === y.pathname && JSON.stringify(query(x)) === JSON.stringify(query(y));
};

describe('three.ws Zapier app, replaying the recorded production run', () => {
	const realSleep = timing.sleep;
	before(() => {
		timing.sleep = async () => {};
	});
	after(() => {
		timing.sleep = realSleep;
	});

	it('makes the same requests in the same order and reads every response the same way', async () => {
		let next = 0;
		const sent = [];
		const respond = (request) => {
			const expected = recording.exchanges[next];
			const where = `request ${next + 1} (${request.method} ${request.url})`;
			assert.ok(expected, `${where}: the recording has no more requests`);
			assert.equal(request.method, expected.method, `${where}: method`);
			assert.ok(sameUrl(request.url, expected.url), `${where}: expected ${expected.url}`);
			assert.deepEqual(request.body, expected.body, `${where}: body`);
			sent.push(request);
			next++;
			return expected;
		};

		const call = async (kind, key, inputData = {}, authData = { apiKey: 'sk_live_replay' }) => {
			const bundle = { authData, inputData, meta: { isLoadingSample: false, isFillingDynamicDropdown: false, page: 0 } };
			const z = fakeZ(respond, bundle);
			if (kind === 'auth') {
				const me = await App.authentication.test(z, bundle);
				return { ...me, label: App.authentication.connectionLabel(z, { ...bundle, inputData: me }) };
			}
			const group = { trigger: 'triggers', create: 'creates', search: 'searches' }[kind];
			return App[group][key].operation.perform(z, bundle);
		};

		assertScenario(await runScenario({ call, wait: async () => {}, stamp: recording.stamp }));
		assert.equal(next, recording.exchanges.length, 'every recorded request was made');

		// The key goes to three.ws, as a bearer token, on every request.
		assert.ok(sent.every((r) => new URL(r.url).host === 'three.ws'));
		assert.ok(sent.every((r) => /^Bearer sk_live_/.test(r.headers.authorization) && r.headers['x-forge-client'] === 'zapier'));
	});
});
