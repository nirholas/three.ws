// Names shown to other people must never be derived from an email address.
//
// Google, Microsoft and SAML sign-in used to store the part of the email before
// the "@" as the display name when the provider sent no name, and the public
// leaderboards printed that stored name for anyone without a username. That put
// half of a private email address on a public page.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isEmailDerivedName, publicName } from '../api/_lib/public-name.js';

describe('isEmailDerivedName', () => {
	it('recognises the local part of the account email, in any case', () => {
		expect(isEmailDerivedName('ada.byron', 'ada.byron@example.com')).toBe(true);
		expect(isEmailDerivedName(' Ada.Byron ', 'ada.byron@example.com')).toBe(true);
	});

	it('recognises a whole email address even when it is not the account email', () => {
		expect(isEmailDerivedName('ada@example.com', null)).toBe(true);
	});

	it('leaves a chosen name, an X-style handle and an empty name alone', () => {
		expect(isEmailDerivedName('Ada Lovelace', 'ada.byron@example.com')).toBe(false);
		expect(isEmailDerivedName('@ada', 'someone@example.com')).toBe(false);
		expect(isEmailDerivedName(null, 'ada@example.com')).toBe(false);
	});
});

describe('publicName', () => {
	it('prefers the display name, then the username, then the fallback', () => {
		expect(publicName({ display_name: 'Ada', username: 'ada1', email: 'x@example.com' }, 'anon')).toBe('Ada');
		expect(publicName({ display_name: 'x', username: 'ada1', email: 'x@example.com' }, 'anon')).toBe('ada1');
		expect(publicName({ display_name: 'x', username: null, email: 'x@example.com' }, 'anon')).toBe('anon');
		expect(publicName({ email: 'x@example.com' }, 'anon')).toBe('anon');
		expect(publicName(null, 'anon')).toBe('anon');
	});
});

describe('no code path turns an email into a name', () => {
	const FILES = [
		'api/auth/google/[action].js',
		'api/auth/microsoft/[action].js',
		'api/auth/saml/[action].js',
		'api/microsoft-marketplace/[action].js',
		'api/bounties.js',
		'api/bounties/[id]/submissions.js',
		'api/stage/tip.js',
		'api/_lib/coin-control/index.js',
	];
	it.each(FILES)('%s', (file) => {
		const src = readFileSync(fileURLToPath(new URL(`../${file}`, import.meta.url)), 'utf8');
		expect(src).not.toMatch(/email\s*\??\.\s*split\(\s*['"]@/);
	});
});
