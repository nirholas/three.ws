// The watch acts for its owner, so every owner route needs a token. The server prints a
// six-digit code; typing it on the watch swaps it for the token. A code works once.

import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { HttpError, rateLimiter } from '../../coinbase-checkout-agent/src/app.js';

const CODE_LIFE_MS = 10 * 60_000;

export function createPairing({ now = Date.now, announce = () => {} } = {}) {
	const token = randomBytes(32).toString('base64url');
	// One budget for everyone: a six-digit code must not be guessable by spreading out.
	const limit = rateLimiter(5, now);
	let code = null;

	function issue() {
		code = { value: String(randomInt(1_000_000)).padStart(6, '0'), expires: now() + CODE_LIFE_MS };
		announce(code.value);
		return code.value;
	}
	const same = (a, b) => {
		const [x, y] = [Buffer.from(String(a)), Buffer.from(b)];
		return x.length === y.length && timingSafeEqual(x, y);
	};

	return {
		issue,
		pair(value) {
			limit('pair');
			if (!code || now() > code.expires) {
				issue();
				throw new HttpError(410, 'code_expired', 'That code expired. The server printed a new one.');
			}
			if (!same(value, code.value)) throw new HttpError(403, 'wrong_code', 'That code does not match.');
			code = null;
			return { token };
		},
		check(req) {
			const given = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
			if (!given || !same(given, token)) throw new HttpError(401, 'not_paired', 'Pair this watch first.');
		},
	};
}
