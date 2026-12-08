// @vitest-environment jsdom
//
// /x402's bazaar lists services from third-party facilitators, and each listing
// may carry an icon URL its publisher chose. Several point at tunnel hosts that
// no longer exist (a dead `*.run.pinggy-free.link` name answers
// ERR_NAME_NOT_RESOLVED), and the browser logs "Failed to load resource" for
// each one before the card's onerror can swap in the initial, so /bazaar never
// loaded with a clean console. The 2026-12-08 console sweep caught two of them.
//
// Icons now go through the same-origin /api/img proxy with fallback=none
// (src/shared/upstream-logo.js does the same for the DeFi tables): a dead icon
// answers 204, the browser logs nothing, and the card still paints the
// listing's initial. It also stops handing every visitor's IP to the
// publisher's host.
//
// The stub is the network boundary only: the bazaar list endpoint's real shape.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const html = readFileSync(join(ROOT, 'public/bazaar.html'), 'utf8');
const body = html.slice(html.indexOf('<body'), html.lastIndexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');

const DEAD_ICON = 'https://example-tunnel.invalid/icon.png';
const item = (over) => ({
	resource: 'https://svc.example.com/api/thing',
	type: 'http',
	serviceName: 'Thing',
	description: 'A paid thing',
	accepts: [{ network: 'solana', maxAmountRequired: '10000', asset: 'USDC', payTo: 'THREEsyntheticPayTo1111111111111111111111' }],
	facilitator: 'synthetic',
	...over,
});

describe('/bazaar listing icons', () => {
	beforeEach(() => {
		document.body.innerHTML = body.replace(/^<body[^>]*>/, '');
		vi.stubGlobal(
			'fetch',
			vi.fn(async () =>
				new Response(
					JSON.stringify({ resources: [item({ iconUrl: DEAD_ICON }), item({ resource: 'https://svc.example.com/api/other', serviceName: 'Other' })], total: 2, sources: ['synthetic'], errors: [] }),
					{ status: 200, headers: { 'content-type': 'application/json' } },
				),
			),
		);
		vi.resetModules();
	});
	afterEach(() => vi.unstubAllGlobals());

	it('loads a publisher icon through the same-origin proxy, quiet on a dead host', async () => {
		await import('../public/bazaar.js');
		await vi.waitFor(() => expect(document.querySelectorAll('#results .card').length).toBe(2));
		const [withIcon, without] = document.querySelectorAll('#results .card');
		const img = withIcon.querySelector('.icon img');
		expect(img).not.toBeNull();
		const src = new URL(img.getAttribute('src'), 'https://three.ws');
		expect(src.origin + src.pathname).toBe('https://three.ws/api/img');
		expect(src.searchParams.get('url')).toBe(DEAD_ICON);
		expect(src.searchParams.get('fallback')).toBe('none');
		expect(src.searchParams.get('w')).toBe('72');
		// The designed fallback still runs when the proxy answers with no bytes.
		img.dispatchEvent(new Event('error'));
		expect(withIcon.querySelector('.icon img')).toBeNull();
		expect(withIcon.querySelector('.icon').textContent).toBe('T');
		expect(without.querySelector('.icon img')).toBeNull();
	});
});
