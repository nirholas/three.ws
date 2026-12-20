// /club labor market: the browser side of the dancers' token scans.
//
// A scan is a paid job (/api/x402/dancer-scan): a dancer performs a routine and
// hands back a live read of a Solana token. This module owns how that read is
// shown, in two places:
//
//   • the scan card, pinned under a dancer's floating tag while she performs the
//     job (ClubTipHud.showScan renders it with scanCardHTML), so the room sees
//     what she found as she dances;
//   • the Labor market panel in the side bar: the last 24 hours in numbers (jobs,
//     USDC paid, how much came from platform agents, tokens read) and the most
//     recent reports, fed by /api/club/scans on boot and by every scan row that
//     arrives on the tips stream after that.
//
// Token names and symbols are on-chain metadata anyone can write: every string
// from a report goes through esc() before it touches markup.

export const SCAN_ENDPOINT = '/api/x402/dancer-scan';
export const SCANS_URL = '/api/club/scans?limit=12';
export const SCAN_PRICE_LABEL = '$0.005';
export const THREE_MINT = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';

const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const LIST_MAX = 12;

/** True for a string shaped like a Solana mint. */
export function isMint(v) {
	return MINT_RE.test(String(v ?? '').trim());
}

export function esc(s) {
	return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Compact USD for a market figure: $1.23M, $45.6K, $0.0001234. */
export function fmtMarketUsd(n) {
	if (n == null || !Number.isFinite(Number(n))) return '-';
	const v = Number(n);
	const a = Math.abs(v);
	if (a >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
	if (a >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
	if (a >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
	if (a >= 1) return `$${v.toFixed(2)}`;
	if (a === 0) return '$0';
	return `$${v.toPrecision(4).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')}`;
}

/** Signed 24 h change: "+12.3%", "-4.0%", or "-" when unknown. */
export function fmtChange(n) {
	if (n == null || !Number.isFinite(Number(n))) return '-';
	const v = Math.round(Number(n) * 10) / 10;
	return `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
}

/** USDC atomics (6 dp) to a short dollar string. */
export function fmtAtomics(atomics) {
	const n = Number(atomics);
	if (!Number.isFinite(n) || n <= 0) return '$0';
	const usd = n / 1e6;
	return usd >= 1 ? `$${usd.toFixed(2)}` : `$${usd.toFixed(3)}`;
}

/** What to call a token in one word: $SYMBOL, its name, or a short mint. */
export function tokenLabel(scan) {
	if (scan?.symbol) return `$${scan.symbol}`;
	if (scan?.name) return scan.name;
	const m = String(scan?.mint ?? '');
	return m ? `${m.slice(0, 4)}…${m.slice(-4)}` : 'token';
}

const RISK_COPY = { low: 'Low risk', medium: 'Medium risk', high: 'High risk', unknown: 'Risk unknown' };

/** Who paid, as the room says it. A platform wallet is an agent, never a person. */
export function payerLabel({ payer, agent, local }) {
	if (local) return 'you';
	const short = payer ? `${String(payer).slice(0, 4)}…${String(payer).slice(-4)}` : 'someone';
	return agent ? `agent ${short}` : short;
}

/**
 * The card a dancer holds up while she performs a scan job.
 * @param {object} scan  the report (api/_lib/club/scan.js buildScanReport)
 * @param {{ who: string }} ctx
 */
export function scanCardHTML(scan, { who }) {
	const risk = RISK_COPY[scan.risk] ? scan.risk : 'unknown';
	const change = Number(scan.change24h);
	const dir = Number.isFinite(change) ? (change > 0 ? 'is-up' : change < 0 ? 'is-down' : '') : '';
	return `
		<div class="club-scan-head">
			<span class="club-scan-token">${esc(tokenLabel(scan))}</span>
			<span class="club-scan-risk is-${risk}">${RISK_COPY[risk]}</span>
		</div>
		<dl class="club-scan-grid">
			<div><dt>Price</dt><dd>${esc(fmtMarketUsd(scan.priceUsd))}</dd></div>
			<div><dt>24h</dt><dd class="${dir}">${esc(fmtChange(scan.change24h))}</dd></div>
			<div><dt>Cap</dt><dd>${esc(fmtMarketUsd(scan.marketCapUsd))}</dd></div>
			<div><dt>Liquidity</dt><dd>${esc(fmtMarketUsd(scan.liquidityUsd))}</dd></div>
		</dl>
		<p class="club-scan-line">“${esc(scan.line || '')}”</p>
		<p class="club-scan-for">Scan for ${esc(who)}</p>
	`;
}

/**
 * The side-bar panel: totals for the last 24 hours and the latest reports.
 */
export class ClubLaborPanel {
	/**
	 * @param {object} opts
	 * @param {HTMLElement} opts.root            the panel's list container
	 * @param {HTMLElement} opts.statsEl         the totals line
	 * @param {(dancerId: string) => string} opts.dancerName
	 * @param {(mint: string) => void} [opts.onRescan]  "scan it again" from a report
	 */
	constructor({ root, statsEl, dancerName, onRescan }) {
		this.root = root;
		this.statsEl = statsEl;
		this.dancerName = dancerName;
		this.onRescan = onRescan;
		this.seen = new Set();
		this.totals = null;
		this.loaded = false;
		root.addEventListener('click', (e) => {
			const btn = e.target.closest?.('[data-rescan]');
			if (btn && this.onRescan) this.onRescan(btn.dataset.rescan);
		});
	}

	async load({ attempt = 0 } = {}) {
		try {
			const res = await fetch(SCANS_URL, { headers: { accept: 'application/json' } });
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const body = await res.json();
			this.totals = body.last24h || null;
			this.loaded = true;
			this.root.innerHTML = '';
			this.seen.clear();
			// Oldest first so add() leaves the newest on top.
			for (const row of (body.scans || []).slice().reverse()) this.add(row, { fresh: false });
			this._renderStats();
			if (!body.scans?.length) this._renderEmpty();
		} catch (err) {
			if (attempt < 2) {
				await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
				return this.load({ attempt: attempt + 1 });
			}
			this._renderError(err);
		}
	}

	/**
	 * Add one scan job (a tips-stream row or a local ticket) to the top.
	 * @param {object} row  needs ticket_id|ticketId, dancer, scan, payer, agent, amount_atomics|amountAtomics
	 */
	add(row, { fresh = true, local = false } = {}) {
		const scan = row?.scan;
		const id = row?.ticket_id ?? row?.ticketId;
		if (!scan || !id || this.seen.has(id)) return;
		this.seen.add(id);
		if (fresh && this.totals) {
			this.totals.jobs += 1;
			const atomics = Number(row.amount_atomics ?? row.amountAtomics) || 0;
			this.totals.totalAtomics = String((Number(this.totals.totalAtomics) || 0) + atomics);
			if (row.agent) {
				this.totals.agentJobs += 1;
				this.totals.agentAtomics = String((Number(this.totals.agentAtomics) || 0) + atomics);
			}
			this._renderStats();
		}
		this.root.querySelector('.club-labor-empty')?.remove();
		const risk = RISK_COPY[scan.risk] ? scan.risk : 'unknown';
		const li = document.createElement('li');
		li.className = 'club-labor-item';
		if (fresh) li.classList.add('is-new');
		const who = payerLabel({ payer: row.payer, agent: row.agent === true, local });
		const mint = isMint(scan.mint) ? scan.mint : '';
		li.innerHTML = `
			<div class="club-labor-row">
				<span class="club-labor-token">${esc(tokenLabel(scan))}</span>
				<span class="club-labor-price">${esc(fmtMarketUsd(scan.priceUsd))} <span class="${Number(scan.change24h) > 0 ? 'is-up' : Number(scan.change24h) < 0 ? 'is-down' : ''}">${esc(fmtChange(scan.change24h))}</span></span>
				<span class="club-scan-risk is-${risk}">${RISK_COPY[risk]}</span>
			</div>
			<p class="club-labor-line">${esc(scan.line || '')}</p>
			<div class="club-labor-meta">
				<span>${esc(this.dancerName(String(row.dancer)))} for ${row.agent ? '<span class="club-tip-agent">agent</span>' : ''} ${esc(row.agent ? who.replace(/^agent /, '') : who)}</span>
				<span class="club-labor-links">
					${mint ? `<a href="https://solscan.io/token/${esc(mint)}" target="_blank" rel="noopener noreferrer">Solscan</a>` : ''}
					${mint && this.onRescan ? `<button type="button" class="club-labor-rescan" data-rescan="${esc(mint)}">Scan again</button>` : ''}
				</span>
			</div>
		`;
		this.root.prepend(li);
		for (const el of Array.from(this.root.children).slice(LIST_MAX)) el.remove();
	}

	_renderStats() {
		const t = this.totals;
		if (!this.statsEl) return;
		if (!t) {
			this.statsEl.textContent = '';
			return;
		}
		const people = Math.max(0, t.jobs - t.agentJobs);
		this.statsEl.innerHTML = `
			<span><b>${t.jobs}</b> jobs</span>
			<span><b>${esc(fmtAtomics(t.totalAtomics))}</b> paid</span>
			<span><b>${people}</b> from people</span>
			<span><b>${t.agentJobs}</b> from agents</span>
			<span><b>${t.tokens}</b> tokens read</span>
		`;
		this.statsEl.setAttribute('aria-label', `Last 24 hours: ${t.jobs} scan jobs, ${fmtAtomics(t.totalAtomics)} paid, ${people} from people and ${t.agentJobs} from platform agents, ${t.tokens} tokens read`);
	}

	_renderEmpty() {
		this.root.innerHTML = `<li class="club-labor-empty">No scans yet tonight. Paste a token address on a pole and hire her: she dances and reads it back for ${SCAN_PRICE_LABEL}.</li>`;
	}

	_renderError(err) {
		this.root.innerHTML = '';
		const li = document.createElement('li');
		li.className = 'club-labor-empty is-error';
		li.innerHTML = `Couldn't load recent scans (${esc(err?.message || 'network error')}). New scans still show up live. <button type="button" class="club-labor-retry">Retry</button>`;
		li.querySelector('button').addEventListener('click', () => this.load());
		this.root.appendChild(li);
	}
}
