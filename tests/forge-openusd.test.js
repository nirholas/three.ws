// The OpenUSD export row's user-facing messages (src/forge-openusd.js).
// POST /api/forge/export-usd requires an account, and a signed-out caller gets
// the shared sign-in body from api/_lib/creator-account.js, which carries its
// sentence in `message` rather than the `error_description` that error() uses.
import { describe, expect, it } from 'vitest';

import { simulationView, usdErrorMessage } from '../src/forge-openusd.js';

describe('usdErrorMessage', () => {
	it('tells a signed-out user to sign in instead of "try again"', () => {
		const body = {
			error: 'sign_in_required',
			message: 'Sign in to export a model to OpenUSD. A three.ws account is free.',
			sign_in_url: '/login',
		};
		const text = usdErrorMessage(401, body);
		expect(text).toBe('Sign in to export a model to OpenUSD. A three.ws account is free.');
		expect(text).not.toMatch(/try again/i);
	});

	it('still asks for sign-in on a 401 whose body could not be read', () => {
		expect(usdErrorMessage(401, {})).toMatch(/^Sign in/);
	});

	it('keeps the existing mappings', () => {
		expect(usdErrorMessage(404, { error: 'job_not_found' })).toBe('The export expired. Start it again.');
		expect(usdErrorMessage(404, { error: 'creation_not_found' })).toMatch(/make it unlisted/);
		expect(usdErrorMessage(429, {})).toMatch(/Too many OpenUSD exports/);
		expect(usdErrorMessage(503, {})).toMatch(/not available/);
		expect(usdErrorMessage(400, { error_description: 'label must be a short class name such as "chair" or "robot".' })).toMatch(
			/^label must be/,
		);
		expect(usdErrorMessage(502, {})).toMatch(/not answering/);
	});
});

// The simulation section of the result panel: one designed state per
// `simulation.status` the API sends (api/_lib/sim-validate.js).
describe('simulationView', () => {
	const engine = (passed, causes = []) => ({
		status: 'ran',
		version: '1.8.0',
		passed,
		drops: 7,
		drops_passed: passed ? 7 : 4,
		causes,
	});

	it('shows nothing for a job without a check', () => {
		expect(simulationView(undefined)).toBeNull();
	});

	it('shows the stage of a running check and says the files are ready', () => {
		const v = simulationView({ status: 'pending', stage: 'physics', stage_label: 'Dropping it in ovphysx and Newton', progress: 0.25 });
		expect(v).toMatchObject({ tone: 'pending', busy: true, progress: 0.25 });
		expect(v.text).toMatch(/^Dropping it in ovphysx and Newton\./);
		expect(v.text).toMatch(/files above are ready/);
	});

	it('stops showing a spinner when the panel gave up waiting', () => {
		const v = simulationView({ status: 'pending', stage: 'starting' }, { timedOut: true });
		expect(v).toMatchObject({ tone: 'pending', busy: false, title: 'Simulation check still running' });
	});

	it('says what passed, per engine and camera, with the frames and the report', () => {
		const v = simulationView({
			status: 'passed',
			physics: { status: 'passed', agreement: true, engines: { ovphysx: engine(true), newton: engine(true) } },
			sensors: {
				status: 'passed',
				expected_label: 'chair',
				views: 8,
				views_with_label: 8,
				frames: [{ color: 'https://x/cam0_color.png', semantic: 'https://x/cam0_semantic.png' }],
			},
			report: 'https://x/simulation.json',
		});
		expect(v.tone).toBe('passed');
		expect(v.text).toMatch(/Dropped 7 times in ovphysx and Newton/);
		expect(v.text).toMatch(/"chair" came back .* 8 of 8 cameras/);
		expect(v.chips.map((c) => [c.label, c.value, c.ok])).toEqual([
			['ovphysx', '7/7 drops', true],
			['Newton', '7/7 drops', true],
			['Cameras', '8/8 saw "chair"', true],
		]);
		expect(v.frames).toHaveLength(1);
		expect(v.report).toBe('https://x/simulation.json');
	});

	it('says what failed and what to try, and flags engines that disagree', () => {
		const advice = [{ cause: 'penetrated_floor', what: 'Part of the body sank through the floor.', try: 'Thicken thin parts.' }];
		const v = simulationView({
			status: 'failed',
			physics: {
				status: 'failed',
				agreement: false,
				advice,
				engines: { ovphysx: engine(false, ['penetrated_floor']), newton: engine(true) },
			},
			sensors: { status: 'passed', expected_label: 'shield', views: 8, views_with_label: 7 },
		});
		expect(v).toMatchObject({ tone: 'failed', title: 'Simulation check failed', disagree: true });
		expect(v.advice).toEqual(advice);
		expect(v.chips[0]).toMatchObject({ label: 'ovphysx', value: '4/7 drops', ok: false });
		expect(v.chips[0].title).toMatch(/sank into the floor/);
	});

	it('names an engine that could not run instead of hiding it', () => {
		const v = simulationView({
			status: 'unavailable',
			physics: {
				status: 'unavailable',
				engines: { ovphysx: { status: 'unavailable', reason: 'no NVIDIA GPU on this host' } },
			},
			sensors: { status: 'unavailable', reason: 'no NVIDIA GPU on this host' },
		});
		expect(v).toMatchObject({ tone: 'muted', title: 'Simulation check not run' });
		expect(v.chips).toEqual([
			{ label: 'ovphysx', value: 'not run', ok: null, title: 'no NVIDIA GPU on this host' },
			{ label: 'Cameras', value: 'not run', ok: null, title: 'no NVIDIA GPU on this host' },
		]);
	});

	it('reports a server without the service as unavailable with its own message', () => {
		const message = 'The physics check is not switched on for this server. The export itself is complete and valid.';
		expect(simulationView({ status: 'unavailable', reason: 'not_configured', message })).toMatchObject({
			tone: 'muted',
			text: message,
			chips: [],
		});
	});

	it('explains a check that errored and when it can be retried', () => {
		const v = simulationView({ status: 'error', message: 'The physics check could not run on this file.', detail: 'not a USD layer' });
		expect(v).toMatchObject({ tone: 'error', detail: 'not a USD layer' });
		expect(v.text).toMatch(/ten minutes/);
	});

	it('explains a static collider that is not dropped', () => {
		const v = simulationView({
			status: 'passed',
			physics: { status: 'not_applicable', reason: 'static collider by design' },
			sensors: { status: 'passed', expected_label: 'building', views: 8, views_with_label: 8 },
		});
		expect(v.text).toMatch(/^Not dropped: static collider by design\./);
		expect(v.chips[0]).toMatchObject({ label: 'Physics', value: 'not dropped', ok: null });
	});
});
