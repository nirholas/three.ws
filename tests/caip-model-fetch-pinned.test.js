// /api/v1/agents/:caip fetches the model a card names (attacker-authored, plain
// http allowed) and reports whether its sha256 matched. Through the unpinned
// fetchSafePublicUrl, a DNS-rebinding host could pass the address check and then
// connect to an internal address, and the match boolean leaked what it served;
// the body was also read with no size limit. The fetch must be IP-pinned and
// capped. (A functional check needs a public rebinding DNS name, so this pins
// the call site; the pinned helper has its own tests in ssrf-pinned-lookup.)

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../api/v1/agents/[...caip].js', import.meta.url), 'utf8');
const verifyCard = src.slice(src.indexOf('async function verifyCard'), src.indexOf('async function sha256Hex'));

describe('CAIP card model integrity fetch', () => {
	it('uses the IP-pinned fetch', () => {
		expect(verifyCard).toMatch(/fetchSafePublicUrlPinned\(/);
		expect(verifyCard).not.toMatch(/fetchSafePublicUrl\(/);
	});

	it('caps the bytes it will read', () => {
		expect(verifyCard).toMatch(/maxBytes:\s*MODEL_VERIFY_MAX_BYTES/);
		expect(src).toMatch(/const MODEL_VERIFY_MAX_BYTES = \d/);
	});
});
