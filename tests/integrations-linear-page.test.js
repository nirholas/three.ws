// /integrations/linear is the install link in Linear's integration directory
// and the page the OAuth callback returns to. It lists scopes and explains
// every install outcome, so it must stay in step with the code that requests
// those scopes and redirects with those outcomes, and it must be routable.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LINEAR_SCOPES } from '../api/_lib/linear-installs.js';
import { OUTCOMES, readOutcome } from '../src/integrations-linear.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');
const html = read('pages/integrations-linear.html');

describe('/integrations/linear page content', () => {
	it('explains exactly the scopes the install requests', () => {
		const block = html.match(/<ul class="lnx-scopes"[\s\S]*?<\/ul>/)[0];
		const listed = [...block.matchAll(/<li><code>([a-z:_]+)<\/code>/g)].map((m) => m[1]);
		expect([...listed].sort()).toEqual([...LINEAR_SCOPES].sort());
	});

	it('explains every outcome the install and callback handlers redirect with', () => {
		const install = read('api/linear/install.js');
		const oauth = read('api/linear/oauth.js');
		const statuses = [
			...[...install.matchAll(/\?install=([a-z_]+)/g)].map((m) => m[1]),
			...[...oauth.matchAll(/outcome\(res, '([a-z_]+)'\)/g)].map((m) => m[1]),
		];
		expect(new Set(statuses).size).toBeGreaterThanOrEqual(5);
		for (const s of statuses) {
			expect(Object.keys(OUTCOMES), s).toContain(s);
			expect(readOutcome(`?install=${s}`)).toEqual({ kind: s });
		}
	});

	it('only trusts a well-formed workspace key from the query', () => {
		expect(readOutcome('?installed=1&workspace=acme-co')).toEqual({ kind: 'installed', workspace: 'acme-co' });
		expect(readOutcome('?installed=1&workspace=a%2Fb%3Fx')).toEqual({ kind: 'installed', workspace: null });
		expect(readOutcome('?installed=1')).toEqual({ kind: 'installed', workspace: null });
		expect(readOutcome('?install=__proto__')).toBeNull();
		expect(readOutcome('?install=toString')).toBeNull();
		expect(readOutcome('')).toBeNull();
	});

	it('links the privacy section that covers the agent', () => {
		expect(html).toContain('/legal/privacy#linear');
		expect(read('public/legal/privacy.html')).toContain('id="linear"');
	});
});

describe('/integrations/linear routing', () => {
	it.each(['/integrations/linear', '/integrations/linear/', '/integrations/linear?installed=1&workspace=acme'])(
		'serves the page for %s',
		async (href) => {
			const { loadRouteTable, resolvePhase1 } = await import('../server/route-resolve.mjs');
			const { phase1Routes } = loadRouteTable(path.join(ROOT, 'vercel.json'));
			const out = resolvePhase1(phase1Routes, { headers: {} }, new URL(href, 'https://three.ws'));
			expect(out.terminal).toBeNull();
			expect(out.path).toBe('/integrations-linear.html');
		},
	);

	it('is a build input, a dev rewrite and a listed page', () => {
		const vite = read('vite.config.js');
		expect(vite).toContain("'integrations-linear': resolve(__dirname, 'pages/integrations-linear.html')");
		expect(vite).toContain("filePath = resolve(root, 'pages/integrations-linear.html')");
		expect(JSON.stringify(JSON.parse(read('data/pages.json')))).toContain('"path":"/integrations/linear"');
	});
});
