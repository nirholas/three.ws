// EU and UK buyers are asked before a service starts inside their 14 days
// (src/shared/early-start.js, api/legal/early-start.js), everyone else is not,
// and a failed check never blocks a purchase.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const audits = [];
vi.mock('../api/_lib/audit.js', () => ({ logAuditNow: async (e) => (audits.push(e), true), logAudit: () => {} }));
vi.mock('../api/_lib/auth.js', () => ({ getSessionUser: async () => ({ id: 'u1' }) }));
vi.mock('../api/_lib/rate-limit.js', () => ({ limits: { publicIp: async () => ({ success: true }) }, clientIp: () => '203.0.113.9' }));
vi.mock('../src/shared/confirm-action.js', () => ({ confirmAction: async () => true }));

const { default: handler, WITHDRAWAL_COUNTRIES } = await import('../api/legal/early-start.js');
const { confirmEarlyStart, EARLY_START_TEXT } = await import('../src/shared/early-start.js');

function call({ method = 'GET', body, country } = {}) {
	return new Promise((done) => {
		const h = {};
		const res = {
			statusCode: 200, headersSent: false,
			setHeader(k, v) { h[k.toLowerCase()] = v; }, getHeader: (k) => h[k.toLowerCase()], removeHeader(k) { delete h[k.toLowerCase()]; },
			writeHead(c) { this.statusCode = c; return this; }, write: () => true,
			end(out) { this.headersSent = true; done({ status: this.statusCode, body: out ? JSON.parse(String(out)) : null }); },
		};
		handler({
			method, url: '/api/legal/early-start',
			headers: { host: 'three.ws', 'content-type': 'application/json', ...(country ? { 'cf-ipcountry': country } : {}) },
			rawBody: body ? Buffer.from(JSON.stringify(body)) : undefined, socket: { remoteAddress: '203.0.113.9' },
		}, res);
	});
}

describe('api/legal/early-start', () => {
	it('applies to the 30 EEA countries and the UK, and nobody else', async () => {
		expect(WITHDRAWAL_COUNTRIES.size).toBe(31);
		for (const c of ['DE', 'FR', 'NO', 'GB']) expect((await call({ country: c })).body.applies, c).toBe(true);
		for (const c of ['US', 'CH', 'XX', undefined]) expect((await call({ country: c })).body.applies, String(c)).toBe(false);
	});

	it('records the request, and refuses one that names nothing', async () => {
		expect((await call({ method: 'POST', country: 'DE', body: { item: 'plan:pro', path: '/pricing' } })).body.recorded).toBe(true);
		expect(audits[0]).toMatchObject({ userId: 'u1', action: 'early-start-request', resourceId: 'plan:pro', meta: { country: 'DE', path: '/pricing' } });
		for (const body of [{}, { item: '<b>' }, { item: 5 }]) expect((await call({ method: 'POST', body })).status).toBe(400);
		expect(audits).toHaveLength(1);
	});
});

describe('confirmEarlyStart', () => {
	const site = (applies) => vi.fn(async (_u, init) => ({ ok: true, json: async () => (init?.method === 'POST' ? { ok: true } : { applies }) }));
	const ask = { item: 'plan:pro', name: 'Pro' };

	it('says nothing to a buyer it does not concern', async () => {
		const confirm = vi.fn();
		expect(await confirmEarlyStart(ask, { fetchImpl: site(false), confirm })).toBe(true);
		expect(confirm).not.toHaveBeenCalled();
	});

	it('records a yes, and stops on a no', async () => {
		const yes = site(true);
		expect(await confirmEarlyStart(ask, { fetchImpl: yes, confirm: async () => true })).toBe(true);
		expect(JSON.parse(yes.mock.calls[1][1].body).item).toBe('plan:pro');
		const no = site(true);
		expect(await confirmEarlyStart(ask, { fetchImpl: no, confirm: async () => false })).toBe(false);
		expect(no).toHaveBeenCalledTimes(1);
	});

	it('never blocks a purchase when the check is down', async () => {
		const confirm = vi.fn();
		expect(await confirmEarlyStart(ask, { fetchImpl: async () => { throw new Error('offline'); }, confirm })).toBe(true);
		expect(await confirmEarlyStart(ask, { fetchImpl: async () => ({ ok: false }), confirm })).toBe(true);
		expect(confirm).not.toHaveBeenCalled();
	});

	it('tells the buyer about the 14 days, the refund and when the right ends', () => {
		expect(EARLY_START_TEXT).toMatch(/14 days/);
		expect(EARLY_START_TEXT).toMatch(/refund the part you have not used/);
		expect(EARLY_START_TEXT).toMatch(/lose the right to cancel once everything/);
	});
});

describe('where it is wired', () => {
	it('every consumer checkout asks before it pays', () => {
		for (const f of ['pages/pricing.html', 'src/credits.js', 'src/dashboard-next/pages/developers-plan.js', 'src/dashboard-next/pages/data-api.js']) {
			expect(readFileSync(f, 'utf8'), f).toMatch(/await confirmEarlyStart\(/);
		}
	});

	it('keeps sanctions refusals and early-start requests out of the yearly prune', () => {
		const exempt = readFileSync('api/cron/[name].js', 'utf8').match(/AUDIT_LOG_RETENTION_EXEMPT_ACTIONS = \[(.*?)\]/)[1];
		expect(exempt).toContain("'sanctions.address_blocked'");
		expect(exempt).toContain("'early-start-request'");
		expect(readFileSync('api/_lib/sanctions-screen.js', 'utf8')).toContain("action: 'sanctions.address_blocked'");
	});
});
