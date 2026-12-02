// requireRealFundsAgreement() with `addresses`: a sanctioned destination or
// acting wallet is refused with 451 sanctioned_address and an audit row, before
// the agreement is read and before anything is signed. Clean addresses pass.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';

process.env.PUBLIC_APP_ORIGIN ||= 'https://app.test';
process.env.OFAC_RUNTIME_REFRESH = '0';

const snapshot = JSON.parse(readFileSync(new URL('../data/ofac-crypto-addresses.json', import.meta.url), 'utf8'));
const sol = snapshot.addresses.find((a) => a.currency === 'SOL');
const eth = snapshot.addresses.find((a) => a.currency === 'ETH');
const CLEAN = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';

const sqlState = { calls: [] };
vi.mock('../api/_lib/db.js', () => ({
	sql: vi.fn(async (strings, ...values) => {
		sqlState.calls.push({ query: strings.join('?'), values });
		return [{ created_at: new Date(), signature_name: 'Ada', context: 'withdraw' }];
	}),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
}));
const audits = [];
vi.mock('../api/_lib/audit.js', () => ({ logAudit: (e) => audits.push(e) }));

const { requireRealFundsAgreement, resetRealFundsAgreementCache } = await import('../api/_lib/real-funds-agreement.js');

function makeRes() {
	return {
		statusCode: 200, headers: {}, body: '', headersSent: false, writableEnded: false,
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		end(chunk) { if (chunk !== undefined) this.body += chunk; this.writableEnded = true; },
	};
}
const req = { headers: {}, url: '/api/x' };

beforeEach(() => {
	sqlState.calls = [];
	audits.length = 0;
	resetRealFundsAgreementCache();
});

describe('requireRealFundsAgreement addresses', () => {
	it('refuses a sanctioned destination with 451, audits it, and never reads the agreement', async () => {
		const res = makeRes();
		const ok = await requireRealFundsAgreement(req, res, { userId: 'u1', network: 'mainnet', context: 'withdraw', addresses: [CLEAN, sol.address] });
		expect(ok).toBe(false);
		expect(res.statusCode).toBe(451);
		const body = JSON.parse(res.body);
		expect(body.error).toBe('sanctioned_address');
		expect(res.body).not.toContain(sol.address);
		expect(res.body).not.toContain(sol.name);
		expect(sqlState.calls).toHaveLength(0);
		expect(audits).toHaveLength(1);
		expect(audits[0]).toMatchObject({ userId: 'u1', action: 'sanctions.address_blocked', resourceId: sol.address, meta: { context: 'withdraw', currency: 'SOL', sdn_uid: sol.uid } });
	});

	it('refuses a sanctioned EVM address regardless of case', async () => {
		const res = makeRes();
		const ok = await requireRealFundsAgreement(req, res, { userId: 'u1', network: 'mainnet', addresses: [eth.address.toUpperCase().replace('0X', '0x')] });
		expect(ok).toBe(false);
		expect(res.statusCode).toBe(451);
	});

	it('lets clean addresses through to the agreement check', async () => {
		const res = makeRes();
		const ok = await requireRealFundsAgreement(req, res, { userId: 'u1', network: 'mainnet', addresses: [CLEAN, null, undefined] });
		expect(ok).toBe(true);
		expect(audits).toHaveLength(0);
	});

	it('leaves devnet exempt', async () => {
		const res = makeRes();
		expect(await requireRealFundsAgreement(req, res, { userId: 'u1', network: 'devnet', addresses: [sol.address] })).toBe(true);
	});

	it('still works with no addresses', async () => {
		expect(await requireRealFundsAgreement(req, makeRes(), { userId: 'u1', network: 'mainnet' })).toBe(true);
	});
});
