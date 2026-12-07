/**
 * What the Rig button says while it waits, and which answers it retries
 * (src/forge-rig-status.js).
 *
 * Measured on production 2026-11-27: a hound took 205 seconds on the non-human
 * rigger, yet the page gave up after four minutes, so a creature on a cold
 * worker failed in the browser while the job was still running. The page also
 * offered "Try again" on a refusal that would only repeat itself.
 */
import { describe, it, expect } from 'vitest';
import {
	RIG_LONG_WAIT_MS,
	RIG_POLL_BUDGET_MS,
	formatElapsed,
	isRigOffline,
	isRigRefusal,
	rigFailureError,
	rigWaitMessage,
} from '../src/forge-rig-status.js';

describe('the Rig wait budget', () => {
	it('outlasts the slowest measured creature on a cold worker', () => {
		// 205 s measured warm, plus a cold start of a few minutes.
		expect(RIG_POLL_BUDGET_MS).toBeGreaterThanOrEqual(15 * 60 * 1000);
		// The server kills a job at 45 min; the page must never outwait it.
		expect(RIG_POLL_BUDGET_MS).toBeLessThan(45 * 60 * 1000);
	});
});

describe('isRigRefusal', () => {
	it.each([
		[422, 'rig_not_riggable'],
		[422, 'rig_multiple_pieces'],
		[413, 'rig_too_large'],
		[413, 'rig_too_complex'],
		[422, 'rig_invalid_model'],
		[400, 'invalid_glb_url'],
		[422, 'rig_fetch_failed'],
	])('treats %i %s as a refusal with no retry', (status, error) => {
		expect(isRigRefusal(status, { error })).toBe(true);
	});

	it.each([
		[502, 'rig_fetch_failed'],
		[429, 'rig_too_large'],
		[503, 'storage_unavailable'],
		[500, 'rig_failed'],
		[409, 'already_rigged'],
		[401, 'unauthorized'],
	])('lets %i %s be retried or handled elsewhere', (status, error) => {
		expect(isRigRefusal(status, { error })).toBe(false);
	});

	it('copes with an empty body', () => {
		expect(isRigRefusal(422, null)).toBe(false);
	});
});

// Measured live on 2026-12-07: a person and a wolf each got "Try again in a
// moment" and a Try again button while the rig worker could not be reached at
// all. The server now answers 503 rig_offline; the page says so and offers no
// retry, because a retry cannot help until the worker is back.
describe('isRigOffline', () => {
	it('reads 503 rig_offline as the worker being out of reach', () => {
		expect(isRigOffline(503, { error: 'rig_offline' })).toBe(true);
	});

	it.each([
		[502, 'rig_failed'],
		[503, 'storage_unavailable'],
		[200, 'rig_offline'],
	])('does not read %i %s as offline', (status, error) => {
		expect(isRigOffline(status, { error })).toBe(false);
	});

	it('copes with an empty body', () => {
		expect(isRigOffline(503, null)).toBe(false);
	});
});

describe('rigFailureError', () => {
	// The sentences production sent on 2026-12-07 for a lamppost and a pair of
	// sandals: each says why and what to do instead, so they are shown whole.
	const LAMPPOST = {
		error: 'rig_not_riggable',
		title: 'This model has no body to rig',
		message:
			'It was made as a lamppost, which has no limbs to move. Rigging gives a model bones to move, so it needs a body: a person, a character or an animal. To move this object, place it in a scene and animate it there, or generate a character holding or wearing it and rig that.',
	};
	const SANDALS = {
		error: 'rig_multiple_pieces',
		title: 'This model is several separate pieces',
		message:
			'It is 2 separate pieces that do not touch, and one skeleton cannot drive pieces that are apart. Rig one figure at a time: split it with Segment and rig the piece you want, or generate a single figure.',
		pieces: 2,
	};

	it.each([
		['an object', LAMPPOST],
		['a multi-piece model', SANDALS],
	])('shows the refusal for %s word for word, as a refusal with no retry', (_label, body) => {
		const e = rigFailureError(422, body);
		expect(e.message).toBe(body.message);
		expect(e.title).toBe(body.title);
		expect(e.refusal).toBe(true);
		expect(e.retry).toBe(false);
	});

	it('never shows refusal text carrying a link, markup or a vendor name', () => {
		const e = rigFailureError(422, {
			error: 'rig_not_riggable',
			title: '<b>x</b>',
			message: 'Replicate says no: see https://example.com/err for details.',
		});
		expect(e.message).not.toMatch(/https?:|replicate/i);
		expect(e.message).toMatch(/cannot be rigged/);
		expect(e.title).toBe('This model cannot be rigged');
		expect(e.refusal).toBe(true);
	});

	it('says the worker is offline, from the copy map, with no retry', () => {
		const e = rigFailureError(503, { error: 'rig_offline', message: 'whatever the server says' });
		expect(e.title).toBe('Auto-rig is offline');
		expect(e.message).toMatch(/cannot be reached/);
		expect(e.message).toMatch(/did not count against your rig allowance/);
		expect(e.message).not.toMatch(/whatever the server says/);
		expect(e.refusal).toBe(false);
		expect(e.retry).toBe(false);
	});

	it('keeps an ordinary failure retryable', () => {
		const e = rigFailureError(502, { error: 'rig_failed', message: 'The rigger could not start this job.' });
		expect(e.retry).toBe(true);
		expect(e.refusal).toBe(false);
	});
});

describe('formatElapsed', () => {
	it.each([
		[0, '0:00'],
		[7_400, '0:07'],
		[205_000, '3:25'],
		[RIG_POLL_BUDGET_MS, '20:00'],
		[-50, '0:00'],
	])('%i ms reads %s', (ms, text) => {
		expect(formatElapsed(ms)).toBe(text);
	});
});

describe('rigWaitMessage', () => {
	it('names the check before the job and the check after it', () => {
		expect(rigWaitMessage({ phase: 'checking' })).toMatch(/before it goes to the rigger/);
		expect(rigWaitMessage({ phase: 'verifying' })).toMatch(/test animation/);
	});

	it('says a worker may be starting while the job is queued', () => {
		expect(rigWaitMessage({ phase: 'queued' })).toMatch(/one is starting now/);
	});

	it('sets a creature apart from a figure, since it takes minutes, not seconds', () => {
		expect(rigWaitMessage({ phase: 'running', subject: 'creature' })).toMatch(/three to four minutes/);
		expect(rigWaitMessage({ phase: 'running', subject: 'humanoid' })).toMatch(/under a minute/);
		expect(rigWaitMessage({ phase: 'running' })).toMatch(/under a minute/);
	});

	it('says plainly that a long wait is a long wait, and how long the page keeps going', () => {
		for (const phase of ['queued', 'running']) {
			const text = rigWaitMessage({ phase, subject: 'creature', elapsedMs: RIG_LONG_WAIT_MS });
			expect(text).toMatch(/^Still working/);
			expect(text).toMatch(/20 minutes/);
		}
	});

	it('keeps the check phases on their own copy however long they run', () => {
		expect(rigWaitMessage({ phase: 'verifying', elapsedMs: RIG_LONG_WAIT_MS * 2 })).toMatch(/test animation/);
	});
});
