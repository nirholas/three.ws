// The two-step verification step (/login/verify and /api/auth/mfa/verify)
// redirects to ?next= after a correct code. Its own guard only refused a
// leading '//' or '/\', so '/\t/evil.example' (the browser drops the tab and
// sees '//evil.example') and backslashes later in the path sent a freshly
// signed-in user to another site. It now applies the same rules as
// src/safe-next.js, plus its own: never back to /login, and at most 2048 chars.

import { describe, it, expect, vi } from 'vitest';

vi.mock('../api/_lib/db.js', () => ({ sql: async () => [] }));

const { safeNext } = await import('../api/auth/mfa/[action].js');

describe('MFA safeNext', () => {
	it('keeps same-origin paths', () => {
		expect(safeNext('/dashboard/teams?x=1')).toBe('/dashboard/teams?x=1');
		expect(safeNext('  /create  ')).toBe('/create');
	});

	it('refuses paths a browser turns into another origin', () => {
		for (const bad of ['//evil.example', '/\\evil.example', '/\t/evil.example', '/\n/evil.example', '/a\\..\\..\\evil.example', 'https://evil.example', 'javascript:alert(1)']) {
			expect(safeNext(bad), JSON.stringify(bad)).toBe('/dashboard');
		}
	});

	it('never sends the user back to the sign-in pages and caps the length', () => {
		expect(safeNext('/login?next=/x')).toBe('/dashboard');
		expect(safeNext(`/${'a'.repeat(5000)}`).length).toBe(2048);
	});
});
