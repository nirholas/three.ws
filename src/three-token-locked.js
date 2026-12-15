// "Locked for good" on /three-token: the liquidity in the main $THREE pool that
// nobody can withdraw, and the $THREE people have spent on three.ws.
//
// GET /api/three-token/liquidity  one on-chain snapshot of the pool
// GET /api/three/stats            settled $THREE payments
//
// Every figure links to the account that proves it. The spend row appears with the
// first settled payment; until then there is nothing to count, so nothing is shown.

import { errorStateHTML } from './shared/state-kit.js';

const esc = (s) =>
	String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const amount = (n) => {
	const v = Number(n);
	if (!Number.isFinite(v)) return '';
	if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
	if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
	return v.toLocaleString('en-US', { maximumFractionDigits: v >= 100 ? 0 : 2 });
};

const tile = (label, value, note) =>
	`<div class="tk-stat"><div class="tk-stat-l">${esc(label)}</div><div class="tk-stat-v">${esc(value)}</div>${note ? `<div class="tk-lk-n">${esc(note)}</div>` : ''}</div>`;

/** The card body for a GET /api/three-token/liquidity snapshot. Pure. */
export function renderLocked(s) {
	const all = s.locked_share === 1;
	const share = `${(s.locked_share * 100).toFixed(s.locked_share * 100 % 1 ? 2 : 0)}%`;
	const lead = all
		? 'Every LP token of the main pool is burned. People can trade against this liquidity, but nobody can take it out, three.ws included.'
		: `${share} of the main pool's LP tokens are burned. People can trade against that share, but nobody can take it out, three.ws included.`;
	const read = new Date(s.as_of);
	const when = Number.isNaN(read.getTime())
		? ''
		: `${s.stale ? 'Last read from Solana' : 'Read from Solana'} ${read.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}. `;
	return `<p class="tk-bb-lead">${esc(lead)}</p>
		<div class="tk-stats tk-lk-stats">
			${tile('$THREE locked', amount(s.three_amount), s.pct_of_supply == null ? '' : `${(s.pct_of_supply * 100).toFixed(1)}% of supply`)}
			${tile('SOL locked', amount(s.sol_amount), 'the other side of the pool')}
			${tile('LP tokens burned', share, s.venue)}
		</div>
		<p class="tk-bb-lead tk-lk-src">${esc(when)}The amounts move as people trade. Check it yourself: <a href="https://solscan.io/account/${esc(s.pool)}" target="_blank" rel="noopener">the pool</a> and <a href="https://solscan.io/token/${esc(s.lp.mint)}" target="_blank" rel="noopener">its LP token supply</a>.</p>`;
}

/** Settled $THREE spend, or '' while no payment has settled. Pure. */
export function renderSpent(stats) {
	const count = Number(stats?.payment_count) || 0;
	const spent = Number(stats?.gross_atomics) / 10 ** (stats?.token?.decimals ?? 6);
	if (!count || !(spent > 0)) return '';
	return `<div class="tk-stats tk-lk-stats">${tile('$THREE spent on three.ws', amount(spent), `${count.toLocaleString('en-US')} payment${count === 1 ? '' : 's'}, settled on chain`)}</div>`;
}

export const LOCKED_CSS = `
	.tk-lk { margin-bottom:18px; }
	.tk-lk-stats { margin:0 0 12px; }
	.tk-lk-stats .tk-stat { background:var(--tk-inset); }
	.tk-lk-n { font-size:12px; color:var(--tk-muted); margin-top:3px; }
	.tk-lk-src { margin:0; font-size:12.5px; }
	.tk-lk-skel { height:132px; }
`;

const getJson = (url) =>
	fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20_000) }).then((r) =>
		r.ok ? r.json() : Promise.reject(new Error(`${url} ${r.status}`)),
	);

/** Mount the section. The pool and the spend load apart, so one failing never blanks the other. */
export function mountLocked(host) {
	host.innerHTML = '<h2>Locked for good</h2><div data-lk-pool aria-live="polite"></div><div data-lk-spent></div>';
	const poolEl = host.querySelector('[data-lk-pool]');

	const loadPool = async () => {
		poolEl.setAttribute('aria-busy', 'true');
		poolEl.innerHTML = '<div class="tk-skel tk-lk-skel"></div>';
		try {
			poolEl.innerHTML = renderLocked(await getJson('/api/three-token/liquidity'));
		} catch {
			poolEl.innerHTML = errorStateHTML({
				title: 'The pool did not load',
				body: 'Solana did not answer in time. The liquidity is unaffected. Retry in a moment.',
				actions: [{ label: 'Retry', id: 'lk-retry', primary: true }],
			});
		} finally {
			poolEl.setAttribute('aria-busy', 'false');
		}
	};

	host.addEventListener('click', (e) => {
		if (e.target.closest('[data-sk-action="lk-retry"]')) loadPool();
	});

	loadPool();
	getJson('/api/three/stats')
		.then((stats) => { host.querySelector('[data-lk-spent]').innerHTML = renderSpent(stats); })
		.catch(() => {}); // an optional row: the pool card stands on its own
}
