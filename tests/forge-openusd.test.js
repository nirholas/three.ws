// The OpenUSD export row's user-facing messages (src/forge-openusd.js).
// POST /api/forge/export-usd requires an account, and a signed-out caller gets
// the shared sign-in body from api/_lib/creator-account.js, which carries its
// sentence in `message` rather than the `error_description` that error() uses.
import { describe, expect, it } from 'vitest';

import { usdErrorMessage } from '../src/forge-openusd.js';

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
