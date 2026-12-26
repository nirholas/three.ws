// The workflow editor's steps call the same endpoints as the main Forge page,
// so a refusal must read the same way in both places. The main page routes
// every wait through src/forge-throttle.js (provider pacing vs the user's own
// allowance vs the daily cap) and screens job failure text before showing it.
// These tests hold the workflow executors to that standard.

import { describe, it, expect } from 'vitest';
import { errorFromResponse, jobFailedMessage, retryLabel, runFailureText } from '../src/forge-workflows/errors.js';

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);

function res(status, headers = {}) {
	return { status, headers: new Headers(headers) };
}

function err(status, body, headers, ctx = {}) {
	return errorFromResponse(res(status, headers), body, 'Generation', { now: NOW, signedIn: true, ...ctx });
}

describe('throttles are told apart the way the main page tells them apart', () => {
	it('a provider pacing the image step is not blamed on the user and retries on its own', () => {
		const e = err(429, { error: 'rate_limited', queued: true, retry_after: 45 });
		expect(e.code).toBe('provider_busy');
		expect(e.retryAfter).toBe(45);
		expect(e.autoRetry).toBe(true);
		expect(e.message).not.toMatch(/rate limited|your (allowance|limit)/i);
	});

	it('an upstream engine 429 is provider pacing too', () => {
		const e = err(429, { error: 'rate_limited', queued: false, retry_after: 20 });
		expect(e.code).toBe('provider_busy');
		expect(e.autoRetry).toBe(true);
	});

	it('the free engines at capacity retry on their own', () => {
		const e = err(503, { error: 'provider_busy', retry_after: 30 });
		expect(e.code).toBe('provider_busy');
		expect(e.autoRetry).toBe(true);
		expect(e.retryAfter).toBe(30);
	});

	it('a provider wait longer than the auto-retry ceiling is left to the user', () => {
		const e = err(503, { error: 'provider_busy', retry_after: 600 });
		expect(e.code).toBe('provider_busy');
		expect(e.autoRetry).toBe(false);
		expect(e.retryAfter).toBe(600);
	});

	it('the user own allowance says so, never auto-retries, and resets at a stated time', () => {
		const e = err(429, { error: 'rate_limited', retry_after: 120 }, { 'ratelimit-limit': '10', 'ratelimit-reset': '120' });
		expect(e.code).toBe('user_rate_limit');
		expect(e.autoRetry).toBe(false);
		expect(e.retryAfter).toBe(120);
		expect(e.message).toMatch(/allowance/i);
		expect(e.message).toMatch(/Nothing was charged/);
	});

	it('signed out, the allowance answer offers sign-in and explains the shared network allowance', () => {
		const e = err(429, { error: 'rate_limited' }, { 'ratelimit-limit': '3', 'ratelimit-reset': '60' }, { signedIn: false, signInHref: '/login?next=%2Fforge%2Fworkflows' });
		expect(e.code).toBe('user_rate_limit');
		expect(e.message).toMatch(/not signed in/);
		expect(e.actions.map((a) => a.label)).toContain('Sign in');
	});

	it('the paid daily cap points at midnight UTC and the free engines', () => {
		const e = err(429, { error: 'daily_limit_reached' });
		expect(e.code).toBe('daily_cap');
		expect(e.autoRetry).toBe(false);
		expect(e.retryAfter).toBe(12 * 3600);
		expect(e.message).toMatch(/free engines stay open/i);
	});
});

describe('refusals that are not a countdown', () => {
	it('an offline lane names the engines to switch to and sets no wait', () => {
		const e = err(503, { error: 'lane_offline', message: 'This engine is offline right now.', retry_backends: ['trellis_selfhost', 'triposg'] });
		expect(e.code).toBe('lane_offline');
		expect(e.retryAfter).toBe(0);
		expect(e.autoRetry).toBe(false);
		expect(e.message).toMatch(/Generate step/);
		expect(e.message).not.toMatch(/Retry in/);
	});

	// Seen live on 2026-12-07: the rig worker refused at Google's front end. The
	// API now answers 503 rig_offline (retryable: false), and the Auto-rig step
	// must say the engine is offline with no countdown, not "try again".
	it('an offline rig worker says so on the Auto-rig step and sets no wait', () => {
		const body = {
			error: 'rig_offline',
			title: 'Auto-rig is offline',
			message: 'Auto-rig is offline right now: its worker cannot be reached, so trying again will not help until it is back. Your model is unchanged and this did not count against your rig allowance.',
			retryable: false,
		};
		const e = errorFromResponse(res(503), body, 'Auto-rig', { now: NOW, signedIn: true });
		expect(e.code).toBe('rig_offline');
		expect(e.retryAfter).toBe(0);
		expect(e.autoRetry).toBe(false);
		expect(e.message).toMatch(/cannot be reached/i);
		expect(e.message).toMatch(/will not help/i);
		expect(e.message).toMatch(/model is unchanged/i);
		expect(e.message).not.toMatch(/Try again in|busy/i);
	});

	it('a busy engine that offers other engines suggests switching instead of waiting', () => {
		const e = err(503, { error: 'provider_busy', retry_after: 30, retry_backends: ['triposg'] });
		expect(e.code).toBe('lane_busy');
		expect(e.autoRetry).toBe(false);
		expect(e.message).toMatch(/another engine/i);
	});

	it('out of credits quotes the server answer and links to buying more', () => {
		const e = err(402, { error: 'insufficient_credits', message: 'This needs 20 credits and you have 5.' });
		expect(e.code).toBe('insufficient_credits');
		expect(e.message).toMatch(/needs 20 credits and you have 5/);
		expect(e.autoRetry).toBe(false);
	});

	it('storage paused keeps its own wording and wait', () => {
		const e = err(503, { error: 'storage_unavailable' });
		expect(e.code).toBe('storage_unavailable');
		expect(e.autoRetry).toBe(false);
		expect(e.retryAfter).toBe(60);
	});

	it('an unconfigured engine is not offered a countdown', () => {
		const e = err(503, { error: 'unconfigured' });
		expect(e.code).toBe('unconfigured');
		expect(e.retryAfter).toBe(0);
	});

	it('the holder perk, sign-in, key and photo refusals keep their actions', () => {
		expect(err(401, { error: 'unauthorized' }, {}, { signInHref: '/login' }).actions[0].label).toBe('Sign in');
		const hold = err(402, { error: 'three_hold_required', acquire: { swap_url: '/three#buy' } });
		expect(hold.code).toBe('hold_required');
		expect(hold.actions.map((a) => a.label)).toEqual(['Get $THREE', 'Holder perks']);
		expect(err(400, { error: 'needs_key' }).code).toBe('needs_key');
		expect(err(422, { error: 'image_not_usable' }).code).toBe('image_not_usable');
	});

	it('server text that leaks internals is never shown', () => {
		const e = err(500, { error: 'internal_error', message: 'TypeError at /srv/app/node_modules/x.js:12' });
		expect(e.message).not.toMatch(/node_modules|TypeError/);
	});
});

describe('job failure text is screened like the main page', () => {
	it('shows a plain sentence the server already masked', () => {
		expect(jobFailedMessage('Generation', 'The engine could not read this photo.')).toBe('Generation failed: The engine could not read this photo.');
	});

	it('replaces worker text that names a vendor, a host or a stack', () => {
		for (const raw of ['CUDA out of memory', 'replicate returned 500', 'https://x.hf.space/run failed', 'Traceback (most recent call last)']) {
			const m = jobFailedMessage('Auto-rig', raw);
			expect(m).not.toContain(raw);
			expect(m).toMatch(/^Auto-rig failed\./);
		}
	});
});

describe('the retry button states the wait in readable units', () => {
	it('reads seconds, minutes and hours the way the main page countdown does', () => {
		expect(retryLabel(0)).toBe('Retry');
		expect(retryLabel(45)).toBe('Retry (wait ~45s)');
		expect(retryLabel(125)).toBe('Retry (wait ~2:05)');
		expect(retryLabel(12 * 3600)).toBe('Retry (wait ~12 h)');
	});
});

describe('a failed step names one way on', () => {
	const localLink = expect.objectContaining({ href: '/forge-local', primary: true });

	it('leads with building on this computer when no free engine can generate', () => {
		expect(err(503, { error: 'free_lane_unavailable', retry_after: 15 }).actions).toEqual([localLink]);
		expect(err(503, { error: 'unconfigured' }).actions).toEqual([localLink]);
		expect(err(503, { error: 'storage_unavailable' }).actions).toEqual([localLink]);
	});

	it('does not offer it when an engine is named, or for a step it cannot do', () => {
		expect(err(503, { error: 'provider_busy', retry_backends: ['nvidia'] }).actions).toEqual([]);
		expect(errorFromResponse(res(503), { error: 'unconfigured' }, 'Auto-rig', { now: NOW }).actions).toEqual([]);
	});

	it('does not tell people to retry when the step names something better, or must change first', () => {
		const run = (error) => runFailureText([{ nodeId: 'a', status: 'failed', error }], () => 'Generate 3D');
		expect(run(err(401, {}))).toMatch(/Next: Sign in\.$/);
		expect(run(err(503, { error: 'free_lane_unavailable' }))).toMatch(/Next: Generate on your computer instead .*\.$/);
		expect(run(err(503, { error: 'lane_offline' }))).toMatch(/Change that step, then press Retry failed\.$/);
	});

	it('sums up the run: what failed, why, what is waiting, and the button to press', () => {
		const steps = [
			{ nodeId: 'a', status: 'done' },
			{ nodeId: 'b', status: 'failed', error: { message: 'The engine stopped.' } },
			{ nodeId: 'c', status: 'skipped' },
		];
		expect(runFailureText(steps, () => 'Generate 3D')).toBe(
			'Failed: Generate 3D. The engine stopped. 1 later step is waiting on it. Finished steps are kept. Press Retry failed to carry on from there.',
		);
	});
});
