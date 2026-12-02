// Platform-run synthetic activity is a closed product (api/_lib/closed-products.js,
// key `synthetic_activity`). Each engine below made the platform look busier than
// its real users made it, which is wash trading, fake reviews and inflated usage
// figures under US law:
//
//   - the circulation engine (api/_lib/circulation.js, driven by pulse-tick) had a
//     pool of platform-owned bot agents tip, pay, trade $THREE, launch coins, buy
//     each other's skills and leave each other five-star reviews;
//   - the launcher's GLOBAL scope had those platform agents mint pump.fun coins on
//     a cadence from platform money.
//
// The engines are removed as code, not parked behind a flag, and every public
// figure leaves out the rows they already wrote.
//
// The x402 ring (ring tick, seed cron, fresh single-use wallets and the volume,
// datapoint and live-feed pipelines) is outside the closure and keeps running.
// Its payer wallets are left out of every published x402 figure, so the
// platform paying its own endpoints is never counted as outside usage.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const H = vi.hoisted(() => ({ queries: [], configs: [] }));

// Query-recording fake `sql`. The launcher reads its enabled configs from
// launcher_config; every other query returns no rows. The circulation and x402
// assertions check that nothing is queried at all.
vi.mock('../api/_lib/db.js', () => {
	const sql = (strings) => {
		if (!Array.isArray(strings)) return { __frag: true };
		const q = strings.join(' ').toLowerCase();
		H.queries.push(q);
		if (q.includes('from launcher_config where enabled')) {
			// Mirror the real WHERE clause so a scope filter in SQL is honoured.
			const userOnly = q.includes("scope = 'user'");
			return Promise.resolve(H.configs.filter((c) => !userOnly || c.scope === 'user'));
		}
		if (q.includes('as c from launcher_queue')) return Promise.resolve([{ c: 5 }]);
		if (q.includes('as c from launcher_runs')) return Promise.resolve([{ c: 0 }]);
		if (q.includes('from launcher_queue q')) {
			return Promise.resolve([
				{
					id: 'agent-1',
					user_id: 'user-1',
					name: 'Nova',
					avatar_id: 'av-1',
					solana_address: 'AgentAddr1111',
				},
			]);
		}
		if (q.includes('insert into launcher_runs')) return Promise.resolve([{ id: 'run-1' }]);
		return Promise.resolve([]);
	};
	return { sql, isDbUnavailableError: () => false, isDbCapacityError: () => false };
});

vi.mock('../api/_lib/cron-auth.js', () => ({ requireCron: vi.fn(() => true) }));

vi.mock('../api/_lib/launcher-funding.js', () => ({
	masterBalanceSol: vi.fn(async () => 10),
	dailySpentSol: vi.fn(async () => 0),
	fundAgentForLaunch: vi.fn(async () => ({
		ok: true,
		signature: 'fund-sig',
		lamports: 30_000_000,
	})),
}));

vi.mock('../api/_lib/launcher-sources.js', () => ({
	pickSource: vi.fn(async () => ({
		kind: 'trend',
		name: 'Turbo Otter',
		symbol: 'TURBOTTR',
		description: 'test coin',
		trigger_source: 'trending',
		trigger_detail: { top_narrative: 'otters' },
	})),
}));
vi.mock('../api/_lib/auth.js', () => ({ createSession: vi.fn(async () => 'session-token') }));
vi.mock('../api/_lib/agent-pumpfun.js', () => ({ solanaConnection: vi.fn(() => ({})) }));
vi.mock('../api/_lib/avatar-wallet.js', () => ({
	getSolBalance: vi.fn(async () => ({ sol: 0, lamports: 0 })),
}));

const root = resolve(import.meta.dirname, '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

function fakeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: '',
		headersSent: false,
		writableEnded: false,
		setHeader(k, v) {
			this.headers[String(k).toLowerCase()] = v;
		},
		getHeader(k) {
			return this.headers[String(k).toLowerCase()];
		},
		end(b) {
			this.body = b ?? '';
			this.writableEnded = true;
			this.headersSent = true;
		},
	};
}

async function callCron(path) {
	const { default: handler } = await import(`../api/cron/${path}.js`);
	const res = fakeRes();
	await handler({ method: 'GET', url: `/api/cron/${path}`, query: {}, headers: {} }, res);
	return { status: res.statusCode, body: JSON.parse(res.body) };
}

const CLOSED = { ok: true, closed: true, product: 'synthetic_activity' };

beforeEach(() => {
	H.queries.length = 0;
	H.configs = [];
	vi.clearAllMocks();
});

describe('synthetic_activity is a listed closed product', () => {
	it('is on the server list and in the bundled client copy', async () => {
		const { CLOSED_PRODUCTS } = await import('../api/_lib/closed-products.js');
		const { CLOSED_COPY } = await import('../src/shared/closed-product.js');
		const p = CLOSED_PRODUCTS.synthetic_activity;
		expect(p).toBeTruthy();
		expect(p.why).toMatch(/activity|volume|review/i);
		expect(CLOSED_COPY.synthetic_activity.title).toBe(p.title);
		expect(CLOSED_COPY.synthetic_activity.still_open).toBe(p.stillOpen);
	});
});

describe('the circulation engine is closed', () => {
	it('runCirculationTick is a closed no-op that touches no database or chain', async () => {
		const { runCirculationTick } = await import('../api/_lib/circulation.js');
		const out = await runCirculationTick();
		expect(out).toEqual(CLOSED);
		expect(H.queries).toEqual([]);
	});

	it('pulse-tick answers closed', async () => {
		const r = await callCron('pulse-tick');
		expect(r.status).toBe(200);
		expect(r.body).toEqual(CLOSED);
		expect(H.queries).toEqual([]);
	});

	it('keeps only the avatar clone helper and the closed tick', async () => {
		const mod = await import('../api/_lib/circulation.js');
		expect(Object.keys(mod).sort()).toEqual(['cloneAvatarFor', 'runCirculationTick']);
		expect(existsSync(resolve(root, 'api/_lib/circulation-personas.js'))).toBe(false);
		const src = read('api/_lib/circulation.js');
		for (const gone of [
			'executeAgentTrade',
			'agent_reviews',
			'skill_purchases',
			'launch-agent',
			'circulation_actions',
		]) {
			expect(src, gone).not.toContain(gone);
		}
	});
});

describe('platform-initiated coin launches are closed', () => {
	const base = {
		enabled: true,
		dry_run: false,
		paused: false,
		pause_reason: null,
		mode: 'trend',
		sources: [],
		categories: [],
		target_cadence_seconds: 60,
		max_per_hour: 30,
		per_launch_sol: 0.03,
		dev_buy_sol: 0.01,
		daily_sol_cap: 1,
		buyback_bps: 5000,
		network: 'devnet',
	};

	it('a global launcher row never funds an agent or launches a coin', async () => {
		H.configs = [{ ...base, id: 'cfg-global', scope: 'global', user_id: null }];
		const fetchMock = vi.fn(async () => ({
			status: 200,
			json: async () => ({ mint: 'MINT', metadata_url: 'ipfs://m' }),
		}));
		vi.stubGlobal('fetch', fetchMock);
		const { runLauncherTick } = await import('../api/_lib/launcher-engine.js');
		const { fundAgentForLaunch, masterBalanceSol } =
			await import('../api/_lib/launcher-funding.js');
		const out = await runLauncherTick();
		vi.unstubAllGlobals();
		expect(fundAgentForLaunch).not.toHaveBeenCalled();
		expect(masterBalanceSol).not.toHaveBeenCalled();
		expect(fetchMock).not.toHaveBeenCalled();
		expect(out.results.some((r) => r.mint)).toBe(false);
		expect(H.queries.some((q) => q.includes("'circulation'"))).toBe(false);
	});

	it('the engine no longer seeds an enabled global row', () => {
		const src = read('api/_lib/launcher-engine.js');
		expect(src).not.toMatch(/values \('global'/);
		expect(src).not.toContain('fundAgentForLaunch');
		expect(src).not.toContain('ownerAllowlist');
	});

	it('a user-scope launcher still runs on the owner’s own agent', async () => {
		H.configs = [{ ...base, id: 'cfg-user', scope: 'user', user_id: 'user-1' }];
		const { runLauncherTick } = await import('../api/_lib/launcher-engine.js');
		const out = await runLauncherTick();
		expect(out.scopes).toBe(1);
		// The stub wallet holds 0 SOL, so the self-funded path asks for a deposit.
		expect(out.results[0].skipped).toMatch(/agent wallet unfunded/);
	});
});

// The x402 ring is not part of the closure (owner decision 2026-12-02): it stays
// running, and the public-figures section below is what keeps its payments from
// being read as outside demand.
describe('the x402 ring keeps running outside the closure', () => {
	it.each(['x402-ring-tick', 'x402-seed-cron', 'x402-fresh-workers'])(
		'%s is the real driver, not the closed body',
		(path) => {
			const src = read(`api/cron/${path}.js`);
			expect(src).not.toMatch(/closed: true/);
			expect(src).not.toMatch(/synthetic_activity/);
		},
	);

	it('the autonomous registry still schedules the ring pipelines', () => {
		const src = read('api/_lib/x402/autonomous-registry.js');
		for (const id of ['volume-bootstrap-loop', 'datapoint-volume-sweep', 'live-feed-seeder', 'ring-rebalance', 'ring-pool-fund']) {
			expect(src, id).toMatch(new RegExp(`id: '${id}'`));
		}
	});

	it('the ring drivers are present', () => {
		for (const f of [
			'api/_lib/x402/pipelines/volume-bootstrap-loop.js',
			'api/_lib/x402/pipelines/datapoint-volume-sweep.js',
			'api/_lib/x402/pipelines/live-feed-seeder.js',
			'api/_lib/x402/fresh-workers/run.js',
			'api/_lib/x402/ring-tick-exec.js',
		]) {
			expect(existsSync(resolve(root, f)), f).toBe(true);
		}
	});

	it('the synthetic_activity notice does not claim the x402 ring is closed', async () => {
		const { CLOSED_PRODUCTS } = await import('../api/_lib/closed-products.js');
		const p = CLOSED_PRODUCTS.synthetic_activity;
		expect(p.why).not.toMatch(/payment/i);
		expect(p.stillOpen).toMatch(/x402/);
	});
});

describe('public figures leave out platform-operated activity', () => {
	it('agent counts skip circulation and ring agents', () => {
		for (const f of [
			'api/home-stats.js',
			'api/platform/stats.js',
			'api/_lib/platform-analytics.js',
		]) {
			const src = read(f);
			expect(src, f).toMatch(/meta->>'circulation'/);
			expect(src, f).toMatch(/meta->>'ring_persona'/);
		}
	});

	it('the Money Pulse gates every public view on real agents', () => {
		const src = read('api/pulse.js');
		const gates = src.match(/is_public = true/g) || [];
		const excluded = src.match(/meta->>'circulation'/g) || [];
		expect(gates.length).toBeGreaterThan(0);
		expect(excluded.length).toBeGreaterThanOrEqual(gates.length);
	});

	it('ratings count only reviews written by people, never machine accounts', () => {
		const reviews = read('api/marketplace/reviews.js');
		const market = read('api/marketplace/[action].js');
		for (const [name, src] of [
			['reviews.js', reviews],
			['[action].js', market],
		]) {
			// Public reads alias the table `r` (the signed-in user's own review and
			// the delete are not public figures and stay unaliased).
			const reads = (src.match(/FROM agent_reviews r\b/g) || []).length;
			const gated = (src.match(/su\.id = r\.user_id AND su\.service_account/g) || []).length;
			expect(reads, name).toBeGreaterThan(0);
			expect(gated, name).toBeGreaterThanOrEqual(reads);
		}
	});

	it('marketplace sales leave out purchases by machine accounts', () => {
		expect(read('api/_lib/platform-analytics.js')).toMatch(/service_account/);
		expect(read('api/pulse.js')).toMatch(/service_account/);
	});

	it('published x402 settlement figures leave out platform payers', async () => {
		const { externalSettleDaily } = await import('../api/_lib/x402/self-facilitator-totals.js');
		const seen = [];
		const fakeSql = (strings, ...vals) => {
			seen.push({ q: strings.join('?'), vals });
			return Promise.resolve([]);
		};
		await externalSettleDaily(fakeSql, 'USDC', new Set(['PlatformPayer111']));
		expect(seen).toHaveLength(1);
		expect(seen[0].q).toMatch(/payer/);
		expect(seen[0].q).not.toMatch(/x402_self_facilitator_rollup/);
		expect(seen[0].vals.some((v) => Array.isArray(v) && v.includes('PlatformPayer111'))).toBe(
			true,
		);
		const analytics = read('api/_lib/platform-analytics.js');
		expect(analytics).toContain('externalSettleDaily');
		expect(analytics).not.toMatch(/includes the platform's own self-cycled agent ring/);
	});
});
