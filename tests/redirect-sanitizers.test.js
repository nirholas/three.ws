// Every same-origin redirect guard must keep the browser on three.ws.
//
// Three hand-rolled guards checked the raw string for a leading "//" or a
// backslash but missed the two other ways a browser turns a path into another
// host:
//   - Tab and newline. The WHATWG URL parser strips them, so "/\t/evil.com"
//     resolves exactly like "//evil.com". The MFA step returned it as `next`
//     and public/login-verify.js passed it to location.replace; a tab is also a
//     legal header byte, so a Location header carries it to the browser intact.
//   - Dot segments. "/.//evil.com" is a harmless path as a string, but a guard
//     that re-serializes it through new URL(...).pathname gets "//evil.com",
//     a protocol-relative URL (api/auth/handoff.js, and the MCP OAuth callback's
//     return path in api/_lib/mcp-connections/service.js).
//
// The test resolves each guard's output the way a browser resolves a Location
// header or location.replace() argument, against a three.ws page, and asserts
// the host never changes.

import { describe, it, expect } from 'vitest';

import { safeNext as mfaSafeNext } from '../api/auth/mfa/[action].js';
import { safeHandoffPath } from '../api/auth/handoff.js';
import { safeReturnTo, returnPath } from '../api/_lib/mcp-connections/service.js';

const OFF_SITE = [
	'//evil.com',
	'/\\evil.com',
	'/\t/evil.com',
	'/\n/evil.com',
	'/\r/evil.com',
	'/.//evil.com',
	'/./\t/evil.com',
	'/%2e//evil.com',
	'https://evil.com',
	'javascript:alert(1)',
];

function hostOf(out) {
	if (typeof out !== 'string') return 'three.ws';
	return new URL(out, 'https://three.ws/login/verify').host;
}

const guards = {
	'auth/mfa safeNext': (v) => mfaSafeNext(v),
	'auth/handoff safeHandoffPath': (v) => safeHandoffPath(v),
	'mcp-connections safeReturnTo': (v) => safeReturnTo(v),
	'mcp-connections returnPath (OAuth callback)': (v) => returnPath(v, { mcp_connected: 'x' }),
};

describe('same-origin redirect guards keep the browser on three.ws', () => {
	for (const [name, guard] of Object.entries(guards)) {
		for (const payload of OFF_SITE) {
			it(`${name} contains ${JSON.stringify(payload)}`, () => {
				expect(hostOf(guard(payload))).toBe('three.ws');
			});
		}
	}

	it('still passes ordinary same-origin paths through', () => {
		expect(mfaSafeNext('/teams/abc?tab=members')).toBe('/teams/abc?tab=members');
		expect(safeHandoffPath('/dashboard?x=1#y')).toBe('/dashboard?x=1#y');
		expect(safeReturnTo('/agent/123/connections')).toBe('/agent/123/connections');
		expect(returnPath('/agent/123/connections', { mcp_connected: 'c1' })).toBe('/agent/123/connections?mcp_connected=c1');
	});

	it('mfa safeNext never sends a verified sign-in back to /login', () => {
		expect(mfaSafeNext('/login?next=/x')).toBe('/dashboard');
	});
});
