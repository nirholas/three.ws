// /club labor market: the token scan a dancer hands back for a paid job.
//
// Covers the pure report (api/_lib/club/scan.js), the paid handler's
// validate / scan / ledger path (api/x402/dancer-scan.js, driven with injected
// scan + db so no network or database is touched), the Token Scout persona's
// plan (api/_lib/x402/agents/club-scout.js) and the tip-row shaping that
// carries a scan to the room.

import { describe, it, expect, vi } from 'vitest';

vi.mock('../api/_lib/x402-paid-endpoint.js', () => ({ paidEndpoint: (spec) => spec }));

const { buildScanReport, scanLine, scanToken, pickMint, cleanLabel } = await import('../api/_lib/club/scan.js');
const { handleScan, DEFAULT_SCAN_DANCE } = await import('../api/x402/dancer-scan.js');
const { planScout, scoutTargets, persona: scout, THREE_MINT } = await import('../api/_lib/x402/agents/club-scout.js');
const { shapeTipRow } = await import('../api/_lib/club/tip-rows.js');

const NOW = new Date('2026-12-20T12:00:00.000Z');

const okSnap = {
	status: 'ok',
	sources: ['dexscreener'],
	snapshot: {
		address: THREE_MINT, name: 'three.ws', symbol: 'THREE',
		priceUsd: 0.0001234, change24h: 12.34, marketCapUsd: 123_400, liquidityUsd: 45_600, volume24hUsd: 7_890,
	},
};
const okSec = {
	status: 'ok',
	sources: ['solana-rpc'],
	riskLevel: 'low',
	reasons: ['mint and freeze authorities are revoked, holders are not concentrated, and liquidity is healthy'],
	checks: { mintAuthorityRevoked: true, freezeAuthorityRevoked: true, topHolderPctFlag: false, metadataMutable: false, liquidityUsd: 45_600 },
};

describe('pickMint', () => {
	it('accepts a base58 Solana address and trims it', () => {
		expect(pickMint(`  ${THREE_MINT} `)).toBe(THREE_MINT);
	});
	it.each(['', 'not a mint', '0x1234567890abcdef1234567890abcdef12345678', 'O'.repeat(40)])('rejects %j with a 400', (v) => {
		try {
			pickMint(v);
			throw new Error('expected a throw');
		} catch (err) {
			expect(err.status).toBe(400);
			expect(err.code).toBe('invalid_mint');
		}
	});
});

describe('cleanLabel', () => {
	it('strips control and bidi characters and caps length', () => {
		expect(cleanLabel('A\u202eB\u0007C', 10)).toBe('ABC');
		expect(cleanLabel('x'.repeat(40), 8)).toBe('xxxxxxx…');
		expect(cleanLabel('   ', 8)).toBeNull();
		expect(cleanLabel(42, 8)).toBeNull();
	});
});

describe('buildScanReport', () => {
	it('folds market and safety into one report with a spoken line', () => {
		const r = buildScanReport(THREE_MINT, okSnap, okSec, NOW);
		expect(r).toMatchObject({
			mint: THREE_MINT, symbol: 'THREE', name: 'three.ws',
			priceUsd: 0.0001234, change24h: 12.34, marketCapUsd: 123_400, liquidityUsd: 45_600, volume24hUsd: 7_890,
			risk: 'low',
			checks: { mintAuthorityRevoked: true, freezeAuthorityRevoked: true, topHolderConcentrated: false, metadataMutable: false },
			scannedAt: NOW.toISOString(),
		});
		expect(r.sources).toEqual(['dexscreener', 'solana-rpc']);
		expect(r.line).toBe('$THREE is at $0.0001234, up 12.3% today, $123.4K cap, $45.6K liquidity. Authorities revoked, holders spread out. Low risk.');
	});

	it('reports safety alone when the token has no market yet', () => {
		const r = buildScanReport(THREE_MINT, { status: 'not_found' }, { ...okSec, riskLevel: 'high', checks: { mintAuthorityRevoked: false } }, NOW);
		expect(r.priceUsd).toBeNull();
		expect(r.risk).toBe('high');
		expect(r.line).toBe('FeMb…pump has no live price yet. A live rug lever is open. High risk.');
	});

	it('never trusts an unknown risk level from upstream', () => {
		const r = buildScanReport(THREE_MINT, okSnap, { ...okSec, riskLevel: 'moon' }, NOW);
		expect(r.risk).toBe('unknown');
	});

	it('says flat and down plainly', () => {
		const flat = scanLine({ ...buildScanReport(THREE_MINT, okSnap, okSec, NOW), change24h: 0.01 });
		expect(flat).toContain('flat today');
		const down = scanLine({ ...buildScanReport(THREE_MINT, okSnap, okSec, NOW), change24h: -40 });
		expect(down).toContain('down 40% today');
	});
});

describe('scanToken', () => {
	it('throws a 503 (not charged) when every upstream is down', async () => {
		await expect(scanToken(THREE_MINT, {
			snapshot: async () => ({ status: 'upstream_down' }),
			security: async () => { throw new Error('rpc down'); },
		})).rejects.toMatchObject({ status: 503, code: 'data_unavailable' });
	});
	it('throws a 404 (not charged) when every source answered and none knows the mint', async () => {
		await expect(scanToken(THREE_MINT, {
			snapshot: async () => ({ status: 'not_found' }),
			security: async () => ({ status: 'not_found' }),
		})).rejects.toMatchObject({ status: 404, code: 'token_not_found' });
	});
	it('returns the report when either side answered', async () => {
		const r = await scanToken(THREE_MINT, { snapshot: async () => okSnap, security: async () => ({ status: 'upstream_down' }), now: NOW });
		expect(r.symbol).toBe('THREE');
		expect(r.risk).toBe('unknown');
	});
});

describe('dancer-scan handler', () => {
	function fakeDb() {
		const calls = [];
		const db = (strings, ...values) => {
			calls.push({ query: strings.join('?'), values });
			return Promise.resolve([]);
		};
		return { db, calls };
	}
	const report = buildScanReport(THREE_MINT, okSnap, okSec, NOW);
	const requirement = { network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', amount: '5000', asset: 'USDC' };

	it('scans, books the routine and writes the report to the tip ledger', async () => {
		const { db, calls } = fakeDb();
		const scan = vi.fn(async () => report);
		const ticket = await handleScan(
			{ req: { query: { dancer: '3', mint: THREE_MINT, dance: 'rumba' } }, requirement, payer: 'PayerWallet1111111111111111111111111111111' },
			{ scan, db },
		);
		expect(scan).toHaveBeenCalledWith(THREE_MINT);
		expect(ticket).toMatchObject({ ok: true, dancer: '3', dance: 'rumba', amountAtomics: '5000', scan: report });
		expect(calls).toHaveLength(1);
		expect(calls[0].query).toMatch(/insert into club_tips/);
		expect(calls[0].query).toMatch(/scan\)/);
		expect(JSON.parse(calls[0].values.at(-1))).toEqual(report);
	});

	it('defaults the routine when no dance is named', async () => {
		const { db } = fakeDb();
		const ticket = await handleScan({ req: { query: { dancer: '1', mint: THREE_MINT } }, requirement }, { scan: async () => report, db });
		expect(ticket.dance).toBe(DEFAULT_SCAN_DANCE);
	});

	it('rejects a bad dancer or mint before scanning (nothing charged, nothing written)', async () => {
		const { db, calls } = fakeDb();
		const scan = vi.fn();
		await expect(handleScan({ req: { query: { dancer: '9', mint: THREE_MINT } } }, { scan, db })).rejects.toMatchObject({ status: 400 });
		await expect(handleScan({ req: { query: { dancer: '1', mint: 'nope' } } }, { scan, db })).rejects.toMatchObject({ status: 400 });
		expect(scan).not.toHaveBeenCalled();
		expect(calls).toHaveLength(0);
	});

	it('writes nothing when the scan fails, so the failed job never reaches the ledger', async () => {
		const { db, calls } = fakeDb();
		const scan = async () => { throw Object.assign(new Error('down'), { status: 503 }); };
		await expect(handleScan({ req: { query: { dancer: '1', mint: THREE_MINT } }, requirement }, { scan, db })).rejects.toMatchObject({ status: 503 });
		expect(calls).toHaveLength(0);
	});
});

describe('Token Scout persona', () => {
	it('acts on roughly one tick in SCOUT_EVERY and is reproducible', () => {
		let acting = 0;
		for (let seed = 0; seed < 3000; seed++) {
			const plan = planScout({ origin: 'https://three.ws', seed, targets: [THREE_MINT], every: 15 });
			if (plan.length) acting += 1;
			expect(planScout({ origin: 'https://three.ws', seed, targets: [THREE_MINT], every: 15 })).toEqual(plan);
		}
		expect(acting).toBeGreaterThan(120);
		expect(acting).toBeLessThan(280);
	});

	it('buys a dancer-scan of a target mint at the scan price', () => {
		let plan = [];
		for (let seed = 0; !plan.length; seed++) plan = planScout({ origin: 'https://three.ws', seed, targets: [THREE_MINT] });
		expect(plan).toHaveLength(1);
		const url = new URL(plan[0].url);
		expect(url.pathname).toBe('/api/x402/dancer-scan');
		expect(url.searchParams.get('mint')).toBe(THREE_MINT);
		expect(['1', '2', '3', '4']).toContain(url.searchParams.get('dancer'));
		expect(plan[0].priceAtomic).toBe(5000);
	});

	it('keeps a tight daily ceiling', () => {
		expect(scout.spendLimits.daily_usd).toBeLessThanOrEqual(0.5);
		expect(scout.spendLimits.per_tx_usd).toBeLessThanOrEqual(0.01);
	});

	it('scans $THREE first and platform launches read at runtime', async () => {
		const launch = 'LaunchSynthetic11111111111111111111111111';
		const sql = async () => [{ mint: launch }, { mint: THREE_MINT }, { mint: 'bad mint' }];
		expect(await scoutTargets(sql)).toEqual([THREE_MINT, launch]);
		expect(await scoutTargets(async () => { throw new Error('db down'); })).toEqual([THREE_MINT]);
		expect(await scoutTargets(null)).toEqual([THREE_MINT]);
	});
});

describe('running the Token Scout on its own', () => {
	it('X402_RING_AGENT_ONLY narrows the roster, and never widens it', async () => {
		const { activePersonas, selectPersonasForTick, PERSONAS } = await import('../api/_lib/x402/agents/index.js');
		expect(activePersonas('').map((p) => p.id)).toEqual(PERSONAS.map((p) => p.id));
		expect(activePersonas('club-scout').map((p) => p.id)).toEqual(['club-scout']);
		expect(activePersonas(' club-scout , nobody ').map((p) => p.id)).toEqual(['club-scout']);
		expect(activePersonas('nobody')).toEqual([]);
		expect(selectPersonasForTick(7, { personas: activePersonas('club-scout') }).map((p) => p.id)).toEqual(['club-scout']);
		expect(selectPersonasForTick(7, { personas: [] })).toEqual([]);
	});
});

describe('tip rows carry the scan', () => {
	it('keeps the report on a scan row and drops the null column on a tip', () => {
		const scanRow = shapeTipRow({ ticket_id: 'a', dancer: '1', dance: 'hiphop', scan: { mint: THREE_MINT }, is_agent: true });
		expect(scanRow.scan).toEqual({ mint: THREE_MINT });
		expect(scanRow.agent).toBe(true);
		const tipRow = shapeTipRow({ ticket_id: 'b', dancer: '1', dance: 'hiphop', scan: null, is_agent: false });
		expect('scan' in tipRow).toBe(false);
	});
});
