'use strict';

// Live run of the three.ws Zapier app against production, inside Zapier's own
// runtime (zapier-platform-core's app tester): every step of test/scenario.js.
//
// Opt-in, because it creates and then deletes a real agent, sends it a message,
// starts a two-step run, submits one draft generation and saves one private
// model to the key's library (Connector keys cannot delete models, so it stays):
//
//   ZAPIER_LIVE=1 THREE_WS_API_KEY=<Connector key> npm test
//
// ZAPIER_RECORD=1 also rewrites test/fixtures/live-run.json, which
// replay.test.js replays offline. Request headers (and so the key) are never
// recorded, and the recording is refused if the key appears anywhere in it.
// test/minimize.js trims each response to what the fixture needs.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const zapier = require('zapier-platform-core');
const App = require('../index');
const { runScenario } = require('./scenario');
const { assertScenario } = require('./expectations');
const { minimize } = require('./minimize');

const LIVE = process.env.ZAPIER_LIVE === '1';
const KEY = process.env.THREE_WS_API_KEY || '';
const FIXTURE = join(__dirname, 'fixtures', 'live-run.json');

const parse = (text) => {
	if (text === undefined || text === null || text === '') return null;
	if (typeof text !== 'string') return text;
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
};

describe('three.ws Zapier app, live against production', { skip: !LIVE && 'set ZAPIER_LIVE=1 to run against production' }, () => {
	it('runs every trigger, action and search, and the error cases', { timeout: 600_000 }, async () => {
		assert.match(KEY, /^sk_live_/, 'set THREE_WS_API_KEY to a three.ws Connector key');
		const exchanges = [];
		const recorder = (response) => {
			const url = new URL(response.request.url);
			exchanges.push({
				method: (response.request.method || 'GET').toUpperCase(),
				url: `${url.origin}${url.pathname}${url.search}`,
				body: parse(response.request.body),
				status: response.status,
				retryAfter: response.getHeader('retry-after') || null,
				response: minimize(response.request.url, response.status, parse(response.content)),
			});
			return response;
		};
		const appTester = zapier.createAppTester({ ...App, afterResponse: [recorder, ...App.afterResponse] });
		const meta = { isLoadingSample: false, isFillingDynamicDropdown: false, page: 0, zap: { id: 'three-ws-live-run' } };

		const call = async (kind, key, inputData = {}, authData = { apiKey: KEY }) => {
			const bundle = { authData, inputData, meta };
			if (kind === 'auth') {
				const me = await appTester(App.authentication.test, bundle);
				const label = await appTester(App.authentication.connectionLabel, { ...bundle, inputData: me });
				return { ...me, label };
			}
			const group = { trigger: 'triggers', create: 'creates', search: 'searches' }[kind];
			return appTester(App[group][key].operation.perform, bundle);
		};
		const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
		const stamp = new Date().toISOString().slice(0, 16);

		const serialize = () => JSON.stringify({ recordedAt: new Date().toISOString(), stamp, exchanges }, null, '\t');
		try {
			assertScenario(await runScenario({ call, wait, stamp }));
		} catch (err) {
			// Keep what happened for diagnosis, outside the repo.
			const recording = serialize();
			if (!recording.includes(KEY)) {
				const path = join(tmpdir(), `three-ws-zapier-failed-run-${Date.now()}.json`);
				writeFileSync(path, recording);
				err.message += `\nRecorded exchanges: ${path}`;
			}
			throw err;
		}

		const recording = serialize();
		assert.equal(recording.includes(KEY), false, 'the API key must never be recorded');
		if (process.env.ZAPIER_RECORD === '1') writeFileSync(FIXTURE, `${recording}\n`);
	});
});
