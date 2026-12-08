/**
 * /account is the natural URL for "my account", and the Forge's bring-your-own-key
 * hint links there in its source and in every translated copy of the string
 * (forge.ui.byok_save_html). The account page actually lives at
 * /dashboard/account, so without a route /account answered 404 and a shopper who
 * wanted to save their key hit a dead page. The console sweep and the link audit
 * of 2026-12-08 both caught it.
 *
 * The assertions run against the production resolver (server/route-resolve.mjs)
 * so they test what serves traffic, not a copy of it.
 */

import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import { loadRouteTable, resolvePhase1 } from '../server/route-resolve.mjs';

const { phase1Routes } = loadRouteTable(fileURLToPath(new URL('../vercel.json', import.meta.url)));

function resolve(target) {
	const url = new URL(`http://three.ws${target}`);
	const r = resolvePhase1(phase1Routes, { headers: {} }, url);
	const location = r.headers?.Location || r.headers?.location || null;
	return { status: r.status || null, location, path: r.path };
}

describe('/account shortcut', () => {
	it.each(['/account', '/account/'])('%s 301s to the account page', (from) => {
		const r = resolve(from);
		expect(r.status).toBe(301);
		expect(r.location).toBe('/dashboard/account');
	});

	it('the account page itself still renders', () => {
		const r = resolve('/dashboard/account');
		expect(r.status).toBeNull();
		expect(r.path).toBe('/dashboard-next/account.html');
	});

	it('does not swallow longer paths that merely start with "account"', () => {
		expect(resolve('/accounts').location).not.toBe('/dashboard/account');
		expect(resolve('/account-link').location).not.toBe('/dashboard/account');
	});
});
