import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Shared, test-controlled state for the fake DB + mocks. vi.hoisted lets the
// mock factories (hoisted above imports) read/write it.
const H = vi.hoisted(() => ({
	configs: [],
	agent: { id: 'agent-1', user_id: 'user-1', name: 'Nova', avatar_id: 'av-1', solana_address: 'AgentAddr1111', twitter: 'https://x.com/nova_agent', website: 'https://nova.example', telegram: null },
	queueCount: 5,
	lastRun: [], // [] ⇒ cadence not gated
	fund: { ok: true, signature: 'fund-sig', lamports: 30_000_000 },
	masterSol: 10,
	agentSol: 1, // agent wallet balance for the self-funded user path
}));

// Query-aware fake `sql`: routes by the joined template text, ignores values.
vi.mock('../api/_lib/db.js', () => {
	const sql = (strings, ...vals) => {
		if (!Array.isArray(strings)) return { __frag: true }; // sql(identifier) fragment
		const q = strings.join(' ').toLowerCase();
		const rows =
			q.includes('create ') || q.includes('insert into launcher_config') ? []
			: q.includes('from launcher_config where enabled') ? H.configs
			: q.includes('select created_at from launcher_runs') ? H.lastRun
			: q.includes('as c from launcher_runs') ? [{ c: 0 }]
			: q.includes('as c from launcher_queue') ? [{ c: H.queueCount }]
			: q.includes('from launcher_queue q') ? [H.agent]
			: q.includes('insert into launcher_runs') ? [{ id: 'run-1' }]
			: q.includes('select status from launcher_runs') ? []
			: [];
		return Promise.resolve(rows);
	};
	return { sql, isDbUnavailableError: () => false, isDbCapacityError: () => false };
});

vi.mock('../api/_lib/launcher-funding.js', () => ({
	masterBalanceSol: vi.fn(async () => H.masterSol),
	dailySpentSol: vi.fn(async () => 0),
	fundAgentForLaunch: vi.fn(async () => H.fund),
}));

vi.mock('../api/_lib/launcher-sources.js', () => ({
	pickSource: vi.fn(async () => ({
		kind: 'random',
		name: 'Turbo Otter',
		symbol: 'TURBOTTR',
		description: 'test coin',
		trigger_source: 'random',
		trigger_detail: { top_narrative: 'otters' },
	})),
}));

vi.mock('../api/_lib/auth.js', () => ({ createSession: vi.fn(async () => 'session-token') }));
vi.mock('../api/_lib/agent-pumpfun.js', () => ({ solanaConnection: vi.fn(() => ({})) }));
// Agent-wallet balance read for the self-funded user path.
vi.mock('../api/_lib/avatar-wallet.js', () => ({
	getSolBalance: vi.fn(async () => ({ sol: H.agentSol, lamports: Math.round(H.agentSol * 1e9) })),
}));

import { runLauncherTick } from '../api/_lib/launcher-engine.js';
import { fundAgentForLaunch } from '../api/_lib/launcher-funding.js';
import { pickSource } from '../api/_lib/launcher-sources.js';

function makeConfig(over = {}) {
	return {
		id: 'cfg-user', scope: 'user', user_id: 'user-1',
		enabled: true, dry_run: true, paused: false, pause_reason: null,
		mode: 'random', sources: [], categories: [],
		target_cadence_seconds: 60, max_per_hour: 30,
		per_launch_sol: 0.03, dev_buy_sol: 0, daily_sol_cap: 1,
		buyback_bps: 5000, network: 'devnet', ...over,
	};
}

beforeEach(() => {
	H.configs = [];
	H.lastRun = [];
	H.queueCount = 5;
	H.fund = { ok: true, signature: 'fund-sig', lamports: 30_000_000 };
	H.masterSol = 10;
	H.agentSol = 1;
	vi.clearAllMocks();
});

function makeUserConfig(over = {}) {
	return makeConfig({
		id: 'cfg-user', scope: 'user', user_id: 'user-1',
		dry_run: false, dev_buy_sol: 0.01, daily_sol_cap: 1, ...over,
	});
}

describe('runLauncherTick: disabled', () => {
	it('is fully inert when no config is enabled (no scopes, no spend)', async () => {
		H.configs = [];
		const out = await runLauncherTick();
		expect(out.ok).toBe(true);
		expect(out.scopes).toBe(0);
		expect(out.results).toEqual([]);
		expect(fundAgentForLaunch).not.toHaveBeenCalled();
	});
});

describe('runLauncherTick: dry run', () => {
	it('selects a coin + agent and records a dry_run without moving SOL', async () => {
		H.configs = [makeConfig({ dry_run: true })];
		const out = await runLauncherTick();
		expect(out.scopes).toBe(1);
		const r = out.results[0];
		expect(r.dry_run).toBe(true);
		expect(r.name).toBe('Turbo Otter');
		expect(r.symbol).toBe('TURBOTTR');
		expect(fundAgentForLaunch).not.toHaveBeenCalled(); // the safety contract
	});

	it('floors the dry_run cadence so previews cannot burn an LLM call per minute', async () => {
		H.configs = [makeConfig({ dry_run: true, target_cadence_seconds: 60 })];
		// Last dry run 5 minutes ago: past the configured 60s, inside the 900s floor.
		H.lastRun = [{ created_at: new Date(Date.now() - 5 * 60 * 1000).toISOString() }];
		const out = await runLauncherTick();
		expect(out.results[0].skipped).toMatch(/cadence/);
		expect(pickSource).not.toHaveBeenCalled();
	});

	it('does not floor the cadence for live scopes', async () => {
		H.configs = [makeConfig({ dry_run: false, target_cadence_seconds: 60 })];
		H.lastRun = [{ created_at: new Date(Date.now() - 5 * 60 * 1000).toISOString() }];
		const fetchMock = vi.fn(async (url) => {
			const u = String(url);
			if (u.includes('/api/pump/build-metadata')) return { status: 200, json: async () => ({ metadata_url: 'ipfs://meta' }) };
			if (u.includes('/api/pump/launch-agent')) return { status: 200, json: async () => ({ mint: 'MINTlive', signature: 'sig' }) };
			return { status: 404, json: async () => ({}) };
		});
		vi.stubGlobal('fetch', fetchMock);

		const out = await runLauncherTick();
		expect(out.results[0].mint).toBe('MINTlive'); // 5 min > 60s cadence ⇒ proceeds
		vi.unstubAllGlobals();
	});
});

describe('runLauncherTick: live', () => {
	it('launches through the real signed path from the agent wallet, never funding it', async () => {
		H.configs = [makeConfig({ dry_run: false })];

		// build-metadata then launch-agent over the internal authenticated fetch.
		const fetchMock = vi.fn(async (url) => {
			const u = String(url);
			if (u.includes('/api/pump/build-metadata')) {
				return { status: 200, json: async () => ({ metadata_url: 'ipfs://meta' }) };
			}
			if (u.includes('/api/pump/launch-agent')) {
				return { status: 200, json: async () => ({ mint: 'MINTxyz', signature: 'launch-sig' }) };
			}
			return { status: 404, json: async () => ({}) };
		});
		vi.stubGlobal('fetch', fetchMock);

		const out = await runLauncherTick();
		const r = out.results[0];
		expect(fundAgentForLaunch).not.toHaveBeenCalled();
		expect(r.mint).toBe('MINTxyz');
		expect(r.symbol).toBe('TURBOTTR');
		// metadata build + launch = two internal POSTs
		expect(fetchMock).toHaveBeenCalledTimes(2);

		vi.unstubAllGlobals();
	});

	it('sends a same-site Origin on its internal POSTs so the pump CSRF guard accepts them', async () => {
		H.configs = [makeConfig({ dry_run: false })];
		const fetchMock = vi.fn(async (url) => {
			if (String(url).includes('/api/pump/build-metadata')) {
				return { status: 200, json: async () => ({ metadata_url: 'ipfs://meta' }) };
			}
			return { status: 200, json: async () => ({ mint: 'MINTxyz', signature: 'launch-sig' }) };
		});
		vi.stubGlobal('fetch', fetchMock);

		await runLauncherTick();
		expect(fetchMock).toHaveBeenCalledTimes(2);
		for (const [url, opts] of fetchMock.mock.calls) {
			expect(opts.headers.origin, String(url)).toBe(new URL(String(url)).origin);
		}

		vi.unstubAllGlobals();
	});

	it('forwards the dev buy and the agent socials into the real launch', async () => {
		H.configs = [makeConfig({ dry_run: false, dev_buy_sol: 0.01, per_launch_sol: 0.04 })];

		const bodies = {};
		const fetchMock = vi.fn(async (url, opts) => {
			const u = String(url);
			const body = opts?.body ? JSON.parse(opts.body) : {};
			if (u.includes('/api/pump/build-metadata')) {
				bodies.meta = body;
				return { status: 200, json: async () => ({ metadata_url: 'ipfs://meta' }) };
			}
			if (u.includes('/api/pump/launch-agent')) {
				bodies.launch = body;
				return { status: 200, json: async () => ({ mint: 'MINTxyz', signature: 'launch-sig' }) };
			}
			return { status: 404, json: async () => ({}) };
		});
		vi.stubGlobal('fetch', fetchMock);

		await runLauncherTick();

		// Dev buy rides through to the on-chain initial buy.
		expect(bodies.launch.sol_buy_in).toBe(0.01);
		// The agent's own X + site are forwarded; absent telegram is omitted (server
		// falls back to the three.ws channel).
		expect(bodies.meta.twitter).toBe('https://x.com/nova_agent');
		expect(bodies.meta.website).toBe('https://nova.example');
		expect(bodies.meta).not.toHaveProperty('telegram');

		vi.unstubAllGlobals();
	});

	it('refuses to spend on a degraded (filler) pick in live non-random mode', async () => {
		H.configs = [makeConfig({ dry_run: false, mode: 'hybrid' })];
		pickSource.mockResolvedValueOnce({
			kind: 'random', name: 'Neon Walrus', symbol: 'NEONWALR',
			description: 'filler', trigger_source: 'random', trigger_detail: {},
			degraded: 'llm_error',
		});
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);

		const out = await runLauncherTick();
		expect(out.results[0].skipped).toMatch(/quality gate/);
		expect(fundAgentForLaunch).not.toHaveBeenCalled();
		expect(fetchMock).not.toHaveBeenCalled();

		vi.unstubAllGlobals();
	});

	it('still launches wordlist coins when the operator explicitly chose mode random', async () => {
		H.configs = [makeConfig({ dry_run: false, mode: 'random' })];
		const fetchMock = vi.fn(async (url) => {
			const u = String(url);
			if (u.includes('/api/pump/build-metadata')) return { status: 200, json: async () => ({ metadata_url: 'ipfs://meta' }) };
			if (u.includes('/api/pump/launch-agent')) return { status: 200, json: async () => ({ mint: 'MINTrand', signature: 'sig' }) };
			return { status: 404, json: async () => ({}) };
		});
		vi.stubGlobal('fetch', fetchMock);

		const out = await runLauncherTick();
		expect(out.results[0].mint).toBe('MINTrand');

		vi.unstubAllGlobals();
	});

	it('refuses a platform (global) scope without a pick, a transfer or a launch', async () => {
		H.configs = [makeConfig({ id: 'cfg-global', scope: 'global', user_id: null, dry_run: false })];
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		const out = await runLauncherTick();
		expect(out.results[0].closed).toBe(true);
		expect(out.results[0].skipped).toMatch(/synthetic_activity/);
		expect(pickSource).not.toHaveBeenCalled();
		expect(fundAgentForLaunch).not.toHaveBeenCalled();
		expect(fetchMock).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
	});
});

describe('runLauncherTick: live user scope (self-funded)', () => {
	function stubLaunchFetch(overrides = {}) {
		const fetchMock = vi.fn(async (url) => {
			const u = String(url);
			if (u.includes('/api/pump/build-metadata')) {
				return { status: 200, json: async () => ({ metadata_url: 'ipfs://meta' }) };
			}
			if (u.includes('/api/pump/launch-agent')) {
				if (overrides.launch) return overrides.launch;
				return { status: 200, json: async () => ({ mint: 'MINTuser', signature: 'launch-sig' }) };
			}
			return { status: 404, json: async () => ({}) };
		});
		vi.stubGlobal('fetch', fetchMock);
		return fetchMock;
	}

	it('launches from the agent wallet without ever touching the master', async () => {
		H.configs = [makeUserConfig()];
		const fetchMock = stubLaunchFetch();

		const out = await runLauncherTick();
		const r = out.results[0];
		expect(r.mint).toBe('MINTuser');
		// The self-funded contract: no master balance read, no master transfer.
		expect(fundAgentForLaunch).not.toHaveBeenCalled();
		expect(fetchMock).toHaveBeenCalledTimes(2);

		vi.unstubAllGlobals();
	});

	it('skips with the deposit address (never fails) when the agent wallet is unfunded', async () => {
		H.configs = [makeUserConfig()];
		H.agentSol = 0.001; // below base + dev buy + buffer
		const fetchMock = stubLaunchFetch();

		const out = await runLauncherTick();
		const r = out.results[0];
		expect(r.skipped).toMatch(/unfunded/);
		expect(r.deposit_to).toBe('AgentAddr1111');
		expect(r.error).toBeUndefined();
		expect(fetchMock).not.toHaveBeenCalled(); // caught before any launch work
		expect(fundAgentForLaunch).not.toHaveBeenCalled();

		vi.unstubAllGlobals();
	});

	it('treats a 402 from the launch preflight as a recoverable skip, not a failure', async () => {
		H.configs = [makeUserConfig()];
		stubLaunchFetch({
			launch: {
				status: 402,
				json: async () => ({ error: 'insufficient_funds', error_description: 'deposit to AgentAddr1111' }),
			},
		});

		const out = await runLauncherTick();
		const r = out.results[0];
		expect(r.skipped).toMatch(/unfunded/);
		expect(r.error).toBeUndefined();
		expect(r.breaker_tripped).toBeUndefined();

		vi.unstubAllGlobals();
	});

	it('skips when the launch would exceed the daily SOL cap remainder', async () => {
		H.configs = [makeUserConfig({ dev_buy_sol: 0.5, daily_sol_cap: 0.1 })];
		const fetchMock = stubLaunchFetch();

		const out = await runLauncherTick();
		expect(out.results[0].skipped).toMatch(/daily SOL cap/);
		expect(fetchMock).not.toHaveBeenCalled();

		vi.unstubAllGlobals();
	});
});

// The success status of POST /api/pump/launch-agent, read from the handler
// itself so this suite follows the real contract instead of a status someone
// typed into a stub. The engine used to accept exactly 200 while the handler
// answers 201, so the first live autonomous launch would have been recorded as
// failed with a null mint and never claimed.
function launchAgentSuccessStatus() {
	const src = readFileSync(fileURLToPath(new URL('../api/pump/[action].js', import.meta.url)), 'utf8');
	const start = src.indexOf('async function handleLaunchAgent(');
	const end = src.indexOf('\nasync function ', start + 1);
	const body = src.slice(start, end);
	const statuses = [...body.matchAll(/json\(res, (2\d\d), \{\s*ok: true/g)].map((m) => Number(m[1]));
	expect(statuses.length).toBeGreaterThan(0);
	return statuses[statuses.length - 1];
}

describe('runLauncherTick: launch-agent response contract', () => {
	it('records the mint when launch-agent answers with its real 201 success', async () => {
		const status = launchAgentSuccessStatus();
		expect(status).toBe(201);
		H.configs = [makeConfig({ dry_run: false })];
		vi.stubGlobal('fetch', vi.fn(async (url) => {
			const u = String(url);
			if (u.includes('/api/pump/build-metadata')) return { status: 200, json: async () => ({ metadata_url: 'ipfs://meta' }) };
			if (u.includes('/api/pump/launch-agent')) {
				return { status, json: async () => ({ ok: true, mint: 'MINTcreated', signature: 'sig-201' }) };
			}
			return { status: 404, json: async () => ({}) };
		}));

		const out = await runLauncherTick();
		expect(out.results[0].mint).toBe('MINTcreated');
		expect(out.results[0].error).toBeUndefined();

		vi.unstubAllGlobals();
	});

	it('still fails a non-2xx launch even when the body names a mint', async () => {
		H.configs = [makeConfig({ dry_run: false })];
		vi.stubGlobal('fetch', vi.fn(async (url) => {
			const u = String(url);
			if (u.includes('/api/pump/build-metadata')) return { status: 200, json: async () => ({ metadata_url: 'ipfs://meta' }) };
			if (u.includes('/api/pump/launch-agent')) return { status: 502, json: async () => ({ mint: 'MINTghost', error: 'rpc_error' }) };
			return { status: 404, json: async () => ({}) };
		}));

		const out = await runLauncherTick();
		expect(out.results[0].mint).toBeUndefined();
		expect(String(out.results[0].error)).toMatch(/launch 502/);

		vi.unstubAllGlobals();
	});
});
