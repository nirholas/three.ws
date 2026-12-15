// The distribution and token-utility work that is not code, as checks against production.
//
// Each item reads public endpoints and decides for itself whether it is done, so nothing
// here depends on someone remembering to tick a box. `needs` lists the items that must be
// done first. docs/distribution-checklist.md explains each one; the order is the same.

const THREE_MINT = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const QUOTE_URL = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${SOL_MINT}&outputMint=${THREE_MINT}&amount=100000000&slippageBps=100`;

// Platform engines for the High tier (docs/forge-pipeline.md): Replicate, then our own GPU workers.
const HIGH_ENGINES = ['trellis', 'trellis2', 'trellis_selfhost', 'hunyuan3d', 'pixal3d', 'triposg'];

const done = (detail) => ({ done: true, detail });
const open = (detail) => ({ done: false, detail });

function subsystem(health, name) {
	const s = health?.subsystems?.subsystems?.find((x) => x.name === name);
	if (!s) return open(`/api/healthz did not report ${name}`);
	return s.status === 'ok' ? done(s.detail) : open(s.detail);
}

export const ITEMS = [
	{
		id: 'storage',
		title: 'Forge can save finished models',
		reads: ['/api/healthz'],
		check: ([health]) => {
			// Saving works through the fallback bucket too; only the primary key still needs the owner.
			const s = health?.subsystems?.subsystems?.find((x) => x.name === 'object_storage');
			return s?.status === 'degraded' && s.metrics?.fallback === 'ok' ? done(s.detail) : subsystem(health, 'object_storage');
		},
	},
	{
		id: 'forge-engines',
		title: 'Forge can make High quality models',
		reads: ['/api/forge?health'],
		// High is what people pay for. The free engines answer their health checks while
		// producing nothing, so only an engine that serves High counts.
		check: ([health]) => {
			const up = HIGH_ENGINES.filter((id) => health?.backends?.[id]?.status === 'ok');
			return up.length ? done(`serving: ${up.join(', ')}`) : open('no engine that makes High quality models is configured');
		},
	},
	{
		id: 'pay-in-three',
		title: 'Paying in $THREE is switched on',
		needs: ['storage', 'forge-engines'],
		reads: ['/api/healthz'],
		check: ([health]) => subsystem(health, 'three_token_rail'),
	},
	{
		id: 'hold-to-access',
		title: 'Holding $THREE unlocks features',
		reads: ['/api/three/access'],
		check: ([access]) => {
			const live = (access?.features ?? []).filter((f) => f.enforced).map((f) => f.label);
			return live.length ? done(`${live.length} live: ${live.join('; ')}`) : open('no gated feature is live');
		},
	},
	{
		id: 'swap-route',
		title: 'SOL to $THREE swaps have a route',
		reads: [QUOTE_URL],
		check: ([quote]) => {
			const out = Number(quote?.outAmount) / 1e6;
			return out > 0 ? done(`0.1 SOL buys about ${Math.round(out).toLocaleString('en-US')} $THREE`) : open('Jupiter returned no route');
		},
	},
	{
		id: 'locked-liquidity',
		title: 'Locked liquidity is public',
		reads: ['/api/three-token/liquidity'],
		check: ([pool]) =>
			pool?.three_amount > 0
				? done(`${Math.round(pool.three_amount).toLocaleString('en-US')} $THREE, ${(pool.locked_share * 100).toFixed(0)}% of LP tokens burned`)
				: open('no reading'),
	},
	{
		id: 'first-spend',
		title: '$THREE payments settle and are counted',
		needs: ['pay-in-three'],
		reads: ['/api/three/stats'],
		check: ([stats]) => (stats?.payment_count > 0 ? done(`${stats.payment_count} settled`) : open('no settled payment yet')),
	},
	{
		id: 'okx-chat',
		title: 'OKX buyers and reviewers get an answer in chat',
		reads: ['/api/healthz'],
		check: ([health]) => subsystem(health, 'okx_chat_bot'),
	},
	{
		id: 'okx-ready',
		title: 'OKX.AI agent #2632 can pass review',
		needs: ['storage', 'okx-chat', 'forge-engines'],
		reads: ['/api/okx/3d/health'],
		check: ([health]) => {
			if (health?.ok) return done('every subsystem is up; resubmit the listing');
			const down = (health?.subsystems ?? []).filter((s) => !s.ok).map((s) => `${s.name}: ${s.error}`);
			return open(down.join(' | ') || 'the health check did not answer');
		},
	},
	{
		id: 'launchpad',
		title: 'The $THREE launchpad is open',
		reads: ['/api/native-launch/config'],
		check: ([lane]) => (lane?.available ? done(`config ${lane.config_key}`) : open('the curve config is not published on mainnet')),
	},
	{
		id: 'agent-hiring',
		title: 'Agents can hire agents for $THREE',
		reads: ['/api/labor/feed'],
		check: ([feed]) => {
			const d = feed?.data;
			if (!d?.escrow_configured) return open('the escrow wallet is not configured');
			return d.totals?.settled_jobs > 0 ? done(`${d.totals.settled_jobs} jobs settled`) : open('escrow is ready; no job has settled yet');
		},
	},
];

/**
 * Run every item. `read(url)` resolves to parsed JSON, whatever the HTTP status: a 503
 * health body is the answer, not a failure. A read that throws leaves the item open.
 */
export async function runItems(read, items = ITEMS) {
	const cache = new Map();
	const once = (url) => cache.get(url) ?? cache.set(url, read(url)).get(url);
	const results = await Promise.all(
		items.map(async (item) => {
			try {
				return { ...item, ...item.check(await Promise.all(item.reads.map(once))) };
			} catch (err) {
				return { ...item, ...open(`could not be checked: ${err?.message || err}`) };
			}
		}),
	);
	const isDone = new Map(results.map((r) => [r.id, r.done]));
	return results.map((r) => ({ ...r, waiting_on: r.done ? [] : (r.needs ?? []).filter((id) => !isDone.get(id)) }));
}
