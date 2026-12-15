// "Counted on chain" on the homepage: what anyone can check about $THREE.
//
// GET /api/three-token/liquidity  what the burned LP tokens lock in the main pool
// GET /api/three-token/stats      wallets holding $THREE, agents made on three.ws
// GET /api/three/access           the features that holding $THREE unlocks today
// GET /api/three/stats            settled $THREE payments
//
// The four reads are separate, so one failing hides its own tile and nothing else.
// A figure that could not be read is never shown as a zero. The spend tile appears
// with the first settled payment. Nothing is fetched until the section is near the
// viewport, because it sits below the fold.

const compact = (n) => {
	const v = Number(n);
	if (!Number.isFinite(v) || v <= 0) return null;
	if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
	if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
	return Math.round(v).toLocaleString('en-US');
};

const positive = (n) => Number.isFinite(Number(n)) && Number(n) > 0;

/** Tiles from the pool snapshot: { key: { value, note?, href? } }. Pure. */
export function liquidityTiles(s) {
	if (!positive(s?.three_amount)) return {};
	const pool = s.pool ? `https://solscan.io/account/${encodeURIComponent(s.pool)}` : null;
	const out = {
		locked: {
			value: compact(s.three_amount),
			note: positive(s.pct_of_supply) ? `${(s.pct_of_supply * 100).toFixed(1)}% of supply` : null,
			href: pool,
		},
	};
	if (positive(s.sol_amount)) out.sol = { value: compact(s.sol_amount), href: pool };
	return out;
}

/** Holder and agent counts. Pure. */
export function tokenTiles(s) {
	const out = {};
	if (positive(s?.token?.holders)) out.holders = { value: compact(s.token.holders) };
	if (positive(s?.protocol?.total_agents)) out.agents = { value: compact(s.protocol.total_agents) };
	return out;
}

/** How many features holding unlocks today, and the smallest holding that opens one. Pure. */
export function accessTiles(s) {
	const live = (s?.features ?? []).filter((f) => f?.enforced);
	if (!live.length) return {};
	const from = Math.min(...live.map((f) => Number(f.required?.min_usd)).filter((n) => n > 0));
	return { unlocks: { value: String(live.length), note: Number.isFinite(from) ? `from $${from.toLocaleString('en-US')} held` : null } };
}

/** Settled spend, absent until a payment has settled. Pure. */
export function spendTiles(s) {
	const spent = Number(s?.gross_atomics) / 10 ** (s?.token?.decimals ?? 6);
	const count = Number(s?.payment_count) || 0;
	if (!count || !positive(spent)) return {};
	return { spent: { value: compact(spent) ?? '', note: `${count.toLocaleString('en-US')} payment${count === 1 ? '' : 's'}` } };
}

const SOURCES = [
	{ url: '/api/three-token/liquidity', keys: ['locked', 'sol'], tiles: liquidityTiles },
	{ url: '/api/three-token/stats', keys: ['holders', 'agents'], tiles: tokenTiles },
	{ url: '/api/three/access', keys: ['unlocks'], tiles: accessTiles },
	{ url: '/api/three/stats', keys: ['spent'], tiles: spendTiles },
];

async function getJson(url) {
	const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
	if (!res.ok) throw new Error(`${url} ${res.status}`);
	return res.json();
}

function fill(tile, data) {
	tile.querySelector('[data-htl-value]').textContent = data.value;
	const note = tile.querySelector('[data-htl-note]');
	if (note && data.note) note.textContent = data.note;
	if (data.href) tile.href = data.href;
	tile.classList.remove('is-loading');
	tile.hidden = false;
}

/** Read all four sources and fill the tiles. Resolves to how many tiles are showing. */
export async function load(root, read = getJson) {
	const grid = root.querySelector('[data-htl-grid]');
	const error = root.querySelector('[data-htl-error]');
	const tileFor = (key) => root.querySelector(`[data-htl="${key}"]`);
	error.hidden = true;
	grid.hidden = false;
	grid.setAttribute('aria-busy', 'true');
	const shown = await Promise.all(
		SOURCES.map(async ({ url, keys, tiles }) => {
			const data = await read(url).then(tiles).catch(() => ({}));
			let n = 0;
			for (const key of keys) {
				const tile = tileFor(key);
				if (!tile) continue;
				if (data[key]?.value) {
					fill(tile, data[key]);
					n += 1;
				} else tile.hidden = true;
			}
			return n;
		}),
	);
	const total = shown.reduce((a, b) => a + b, 0);
	grid.setAttribute('aria-busy', 'false');
	grid.hidden = total === 0;
	error.hidden = total > 0;
	return total;
}

function mount(root) {
	root.querySelector('[data-htl-retry]').addEventListener('click', () => load(root));
	if (!('IntersectionObserver' in window)) return load(root);
	const io = new IntersectionObserver(
		(entries) => {
			if (!entries.some((e) => e.isIntersecting)) return;
			io.disconnect();
			load(root);
		},
		{ rootMargin: '400px 0px' },
	);
	io.observe(root);
}

const root = typeof document === 'undefined' ? null : document.getElementById('home-three-live');
if (root) mount(root);
