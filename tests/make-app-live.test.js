/**
 * Live run of the three.ws Make app against production.
 *
 * Runs every module, RPC, the connection test, the trigger's webhook
 * attach/detach and the 404 error case through the IML runner, exactly as Make
 * evaluates integrations/make/app.mjs. This is the scenario set Make's review
 * asks for, run from the terminal before anyone builds it in Make.
 *
 * Opt-in because it creates (then deletes) a real agent, sends it a message and
 * submits a real Forge draft:
 *   MAKE_LIVE=1 THREE_WS_API_KEY=<three.ws API key> npx vitest run tests/make-app-live.test.js
 * MAKE_RECORD=1 also rewrites integrations/make/test/fixtures/live-run.json,
 * which tests/make-app.test.js replays offline. Headers (and so the key) are
 * never recorded.
 */
import { describe, it, expect } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import def from '../integrations/make/app.mjs';
import { createRunner, fetchHttp } from '../integrations/make/tools/iml-runner.mjs';
import { runScenario, recordingHttp } from '../integrations/make/tools/scenario.mjs';

const LIVE = process.env.MAKE_LIVE === '1';
const KEY = process.env.THREE_WS_API_KEY || '';
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), '../integrations/make/test/fixtures/live-run.json');

describe.skipIf(!LIVE)('three.ws Make app, live against production', () => {
	it(
		'runs every module, the trigger hooks and the error case',
		async () => {
			expect(KEY, 'set THREE_WS_API_KEY to a three.ws API key').not.toBe('');
			const input = {
				prompt: 'a small wooden chair',
				hookUrl: 'https://example.com/three-ws-make-app-check',
				stamp: new Date().toISOString().slice(0, 16),
			};
			const rec = recordingHttp(fetchHttp);
			const run = createRunner(def, { http: rec.http, connection: { apiKey: KEY } });
			const steps = await runScenario(run, { apiKey: KEY, ...input });

			expect(steps.connection.uid).toMatch(/\S/);
			expect(steps.rpc.listEventTypes.length).toBeGreaterThan(10);
			expect(steps.rpc.listChatModels.length).toBeGreaterThan(0);
			expect(steps.createAgent.id).toMatch(/\S/);
			expect(steps.getAgent.id).toBe(steps.createAgent.id);
			expect(steps.updateAgent.name).toContain('(renamed)');
			expect(steps.sendMessage.content).toMatch(/\S/);
			expect(steps.deleteAgent.deleted).toBe(true);
			expect(steps.errorCase).toMatchObject({ raised: true, type: 'DataError', statusCode: 404 });
			expect(steps.generateModel.jobId).toMatch(/\S/);
			expect(['queued', 'running', 'done']).toContain(steps.generateModel.status);
			expect(steps.saveModel.avatar.id).toMatch(/\S/);
			expect(steps.getModel.id).toBe(steps.saveModel.avatar.id);
			expect(steps.makeApiCall.statusCode).toBe(200);
			expect(steps.attach.externalHookId).toMatch(/\S/);

			// The key is sent on every call and sanitized in every log line.
			expect(run.log.every((l) => !JSON.stringify(l).includes(KEY))).toBe(true);

			if (process.env.MAKE_RECORD === '1') {
				const recording = JSON.stringify({ recordedAt: new Date().toISOString(), input, exchanges: rec.exchanges }, null, '\t');
				expect(recording.includes(KEY)).toBe(false);
				mkdirSync(dirname(FIXTURE), { recursive: true });
				writeFileSync(FIXTURE, `${recording}\n`);
			}
		},
		300_000,
	);
});
