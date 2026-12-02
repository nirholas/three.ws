/**
 * Agent Wallet hub: EVM chains tab.
 *
 * Solana is the agent's home wallet (Balance tab). Next to it every agent also
 * holds ONE custodial EVM address that works on each chain of the EVM leg:
 * Base, Robinhood Chain, BNB Chain and Elysium. This tab shows what that
 * address holds on each chain, live, and lets the owner send from it to an
 * address on the agent's Allowlist.
 *
 * Data: GET /api/agents/:id/evm-wallet/balances (public, so visitors see the
 * same balances). Owner only: POST .../evm-wallet/quote prices a transfer and
 * signs nothing; POST .../evm-wallet/transfer sends it after the owner reviews
 * recipient, amount and chain and confirms. The server enforces the Allowlist,
 * the per-chain spend ceilings and the freeze switch; this UI only shows them.
 * Rules: api/_lib/evm-leg/wallet.js, docs/agent-wallets.md ("EVM leg").
 */

import { registerWalletTab } from '../registry.js';
import { formatUsd } from '../util.js';
import { consumeCsrfToken } from '../../api.js';
import { ensureRiskAck } from '../../shared/risk-ack.js';
import { injectStyle as injectBaseStyle } from './withdraw.js';

const STYLE_ID = 'awh-chains-style';
const STYLE = `
.awh-ch { display:flex; flex-direction:column; gap: var(--space-5,20px); }
.awh-ch-intro { margin:0; font-size: var(--text-sm,.764rem); line-height:1.55; color: var(--ink-dim,#9ca3af); max-width:66ch; }
.awh-ch-h { margin:0 0 var(--space-2,8px); font-family: var(--font-display,system-ui); font-size: var(--text-md,.9375rem); font-weight:600; color: var(--ink-bright,#fff); }
.awh-ch-addr { display:flex; align-items:center; gap: var(--space-2,8px); flex-wrap:wrap; background: var(--surface-1,rgba(255,255,255,.03)); border:1px solid var(--stroke,rgba(255,255,255,.08)); border-radius: var(--radius-md,10px); padding:10px 12px; }
.awh-ch-addr code { flex:1 1 280px; font-family: var(--font-mono,ui-monospace,monospace); font-size: var(--text-sm,.764rem); color: var(--ink,#e8e8e8); word-break:break-all; }
.awh-ch-grid { display:grid; grid-template-columns: repeat(auto-fill, minmax(220px,1fr)); gap: var(--space-3,12px); }
.awh-ch-card { background: var(--surface-1,rgba(255,255,255,.03)); border:1px solid var(--stroke,rgba(255,255,255,.08)); border-radius: var(--radius-md,10px); padding:12px 14px; display:flex; flex-direction:column; gap:6px; transition: border-color var(--duration-fast,140ms); }
.awh-ch-card:hover { border-color: var(--stroke-strong,rgba(255,255,255,.14)); }
.awh-ch-card[data-state="error"] { border-color: color-mix(in srgb, var(--warn,#fbbf24) 35%, transparent); }
.awh-ch-top { display:flex; align-items:baseline; justify-content:space-between; gap:8px; }
.awh-ch-name { font-weight:600; color: var(--ink-bright,#fff); font-size: var(--text-md,.8125rem); }
.awh-ch-id { font-size: var(--text-2xs,.6875rem); color: var(--ink-dim,#888); font-family: var(--font-mono,ui-monospace,monospace); }
.awh-ch-usd { font-family: var(--font-mono,ui-monospace,monospace); font-size: var(--text-lg,1.1rem); color: var(--ink-bright,#fff); }
.awh-ch-rows { list-style:none; margin:0; padding:0; font-size: var(--text-sm,.764rem); }
.awh-ch-rows li { display:flex; justify-content:space-between; gap:8px; padding:2px 0; }
.awh-ch-rows li span:first-child { color: var(--ink-dim,#888); }
.awh-ch-rows li span:last-child { font-family: var(--font-mono,ui-monospace,monospace); color: var(--ink,#e8e8e8); text-align:right; }
.awh-ch-card a, .awh-ch-link { color: var(--ink-dim,#aaa); font-size: var(--text-2xs,.6875rem); text-decoration:none; border-bottom:1px dotted currentColor; align-self:flex-start; }
.awh-ch-card a:hover, .awh-ch-link:hover { color: var(--ink,#e8e8e8); }
.awh-ch-card a:focus-visible, .awh-ch-link:focus-visible { outline: var(--focus-ring-width,2px) solid var(--focus-ring-color,#fff); outline-offset:2px; }
.awh-ch-warn { font-size: var(--text-sm,.764rem); color: var(--warn,#fbbf24); line-height:1.45; }
.awh-ch-bar { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
.awh-ch-skel { height:132px; border-radius: var(--radius-md,10px); background: var(--surface-2,rgba(255,255,255,.05)); animation: awh-skel 1.4s ease-in-out infinite; }
.awh-ch-form { display:grid; grid-template-columns: 1fr 1fr; gap: 0 var(--space-3,12px); }
.awh-ch-form .full { grid-column: 1 / -1; }
.awh-sum.awh-ch-sum .r .v { overflow-wrap:anywhere; }
.awh-ch-sum .blk { color: var(--danger,#f87171); font-size: var(--text-sm,.764rem); margin:6px 0 0; padding-left:18px; }
.awh-ch-linkbtn { appearance:none; background:none; border:none; padding:0; font:inherit; color: inherit; cursor:pointer; border-bottom:1px dotted currentColor; }
.awh-ch-linkbtn:hover { color: var(--ink-bright,#fff); }
.awh-ch-linkbtn:focus-visible { outline: var(--focus-ring-width,2px) solid var(--focus-ring-color,#fff); outline-offset:2px; }
@keyframes awh-skel { 0%,100% { opacity:.5; } 50% { opacity:1; } }
@media (max-width: 560px) {
	.awh-ch-form { grid-template-columns: 1fr; }
	.awh-sum.awh-ch-sum .r { flex-direction:column; align-items:flex-start; gap:2px; }
	.awh-sum.awh-ch-sum .r .v { text-align:left; }
}
@media (prefers-reduced-motion: reduce) { .awh-ch-skel { animation:none; } }
`;

const EVM_ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

function injectStyle() {
	injectBaseStyle();
	if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
	const tag = document.createElement('style');
	tag.id = STYLE_ID;
	tag.textContent = STYLE;
	document.head.appendChild(tag);
}

async function call(url, { method = 'GET', body = null, csrf = false, headers = {} } = {}) {
	try {
		const opts = { method, credentials: 'include', headers: { ...headers } };
		if (body != null) {
			opts.headers['content-type'] = 'application/json';
			opts.body = JSON.stringify(body);
		}
		// Only the transfer itself burns a single-use CSRF token; the quote signs nothing.
		if (csrf) {
			const token = await consumeCsrfToken();
			if (token) opts.headers['x-csrf-token'] = token;
		}
		const r = await fetch(url, opts);
		let j = null;
		try {
			j = await r.json();
		} catch {
			j = null;
		}
		if (!r.ok) {
			return { ok: false, status: r.status, code: j?.error || 'error', message: j?.error_description || `Request failed (${r.status}).`, detail: j?.detail || null };
		}
		return { ok: true, status: r.status, data: j?.data ?? j };
	} catch (err) {
		return { ok: false, status: 0, code: 'network_error', message: `Could not reach three.ws: ${err?.message || 'network error'}. Check your connection and try again.` };
	}
}

function fmt(n, max = 6) {
	if (n == null) return '-';
	const v = Number(n);
	if (!Number.isFinite(v)) return String(n);
	return v.toLocaleString(undefined, { maximumFractionDigits: max });
}

function newKey() {
	if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
	const b = new Uint8Array(16);
	crypto.getRandomValues(b);
	return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

registerWalletTab({
	id: 'chains',
	label: 'EVM chains',
	order: 64,
	ownerOnly: false,
	mount({ panel, ctx }) {
		injectStyle();
		const esc = ctx.escapeHtml;
		const base = (action) => `/api/agents/${encodeURIComponent(ctx.agentId)}/evm-wallet/${action}`;
		const state = {
			load: 'loading', // loading | ready | error
			loadError: null,
			data: null,
			refreshing: false,
			phase: 'form', // form | quoting | confirm | sending | done
			form: { chain: 'base', asset: 'native', to: '', amount: '' },
			formError: null,
			quote: null,
			key: null,
			sendError: null,
			result: null,
		};
		let destroyed = false;

		async function load({ quiet = false } = {}) {
			if (quiet) state.refreshing = true;
			else state.load = 'loading';
			render();
			const res = await call(base('balances'));
			if (destroyed) return;
			state.refreshing = false;
			if (res.ok) {
				state.data = res.data;
				state.load = 'ready';
				const slugs = (res.data.chains || []).map((c) => c.chain);
				if (slugs.length && !slugs.includes(state.form.chain)) state.form.chain = slugs[0];
			} else {
				state.load = state.data ? 'ready' : 'error';
				state.loadError = res;
				if (state.data) ctx.toast(`Could not refresh: ${res.message}`);
			}
			render();
		}

		function chainBy(slug) {
			return (state.data?.chains || []).find((c) => c.chain === slug) || null;
		}

		function assetChoices(c) {
			if (!c) return [{ value: 'native', label: 'Gas coin' }];
			const out = [{ value: 'native', label: `${c.native.symbol}${c.native.amount != null ? ` (${fmt(c.native.amount)})` : ''}` }];
			for (const t of c.tokens || []) out.push({ value: t.symbol, label: `${t.symbol} (${fmt(t.amount)})` });
			if (c.error && c.usdc_configured) out.push({ value: 'USDC', label: 'USDC' });
			return out;
		}

		function cardHtml(c) {
			if (c.error) {
				return `<article class="awh-ch-card" data-state="error" aria-label="${esc(c.name)}">
					<div class="awh-ch-top"><span class="awh-ch-name">${esc(c.name)}</span><span class="awh-ch-id">chain ${esc(c.chain_id)}</span></div>
					<p class="awh-ch-warn">${esc(c.error.message)} The balance is unknown, not zero.</p>
					<button class="awh-btn" type="button" data-act="refresh">Try again</button>
				</article>`;
			}
			const usd = formatUsd(c.usd_total);
			const rows = [c.native, ...(c.tokens || [])]
				.map((t) => `<li><span>${esc(t.symbol)}</span><span>${esc(fmt(t.amount))}${t.usd != null && t.amount > 0 ? ` <small>(${esc(formatUsd(t.usd))})</small>` : ''}</span></li>`)
				.join('');
			return `<article class="awh-ch-card" aria-label="${esc(c.name)}">
				<div class="awh-ch-top"><span class="awh-ch-name">${esc(c.name)}</span><span class="awh-ch-id">chain ${esc(c.chain_id)}</span></div>
				<div class="awh-ch-usd">${usd ? esc(usd) : '<span title="A holding has no live price">Price unavailable</span>'}</div>
				<ul class="awh-ch-rows">${rows}</ul>
				${c.explorer ? `<a href="${esc(c.explorer)}" target="_blank" rel="noopener noreferrer">View on ${esc(c.name)} explorer</a>` : ''}
			</article>`;
		}

		function balancesHtml() {
			if (state.load === 'loading') {
				return `<div class="awh-ch-grid" aria-busy="true" aria-label="Loading EVM balances">${'<div class="awh-ch-skel"></div>'.repeat(4)}</div>`;
			}
			if (state.load === 'error') {
				return `<div class="awh-err" role="alert">${esc(state.loadError?.message || 'Could not load EVM balances.')}<div class="why">${esc((state.loadError?.code || '').replace(/_/g, ' '))}</div></div>
					<button class="awh-btn" type="button" data-act="refresh">Try again</button>`;
			}
			const d = state.data;
			if (!d.address) {
				return `<div class="awh-sum"><p class="awh-ch-intro" style="margin:0">${
					ctx.isOwner
						? 'This agent does not have an EVM address yet, and one could not be created just now. Reload to try again; its Solana wallet is unaffected.'
						: 'This agent has not set up an EVM address yet. Its Solana wallet is on the Balance tab.'
				}</p></div>`;
			}
			const chains = d.chains || [];
			const total = chains.every((c) => !c.error && c.usd_total != null) ? chains.reduce((s, c) => s + c.usd_total, 0) : null;
			const empty = chains.length && chains.every((c) => !c.error && c.usd_total === 0);
			return `
				<section aria-labelledby="awh-ch-addr-h">
					<h2 class="awh-ch-h" id="awh-ch-addr-h">EVM address</h2>
					<div class="awh-ch-addr"><code>${esc(d.address)}</code><button class="awh-btn" type="button" data-act="copy">Copy</button></div>
					<p class="awh-note">The same address on every chain below. Send only on these chains: funds sent on any other network are not tracked here.</p>
				</section>
				<section aria-labelledby="awh-ch-bal-h">
					<div class="awh-ch-bar">
						<h2 class="awh-ch-h" id="awh-ch-bal-h" style="margin:0">Balances${total != null ? ` <small class="awh-ch-id">${esc(formatUsd(total))} total</small>` : ''}</h2>
						<button class="awh-btn" type="button" data-act="refresh" ${state.refreshing ? 'disabled' : ''}>${state.refreshing ? '<span class="awh-spin" aria-hidden="true"></span>Refreshing' : 'Refresh'}</button>
					</div>
					${empty ? `<p class="awh-note">Nothing here yet. ${ctx.isOwner ? 'Fund this address on the chain you want the agent to act on: ETH on Base or Robinhood Chain, BNB on BNB Chain, HYPE on Elysium. Each chain pays gas in its own coin.' : 'The owner has not funded this address on any EVM chain.'}</p>` : ''}
					<div class="awh-ch-grid" style="margin-top:var(--space-3,12px)">${chains.map(cardHtml).join('')}</div>
				</section>`;
		}

		function formHtml() {
			const f = state.form;
			const c = chainBy(f.chain);
			const chains = state.data?.chains || [];
			const busy = state.phase === 'quoting';
			return `
				<form class="awh-ch-form" data-form="quote" novalidate>
					<div class="awh-fld"><label for="awh-ch-chain">Chain</label>
						<select class="awh-sel" id="awh-ch-chain">${chains.map((x) => `<option value="${esc(x.chain)}" ${x.chain === f.chain ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
					<div class="awh-fld"><label for="awh-ch-asset">Asset</label>
						<select class="awh-sel" id="awh-ch-asset">${assetChoices(c).map((a) => `<option value="${esc(a.value)}" ${a.value === f.asset ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}</select></div>
					<div class="awh-fld full"><label for="awh-ch-to">Recipient (0x address)</label>
						<input class="awh-in" id="awh-ch-to" autocomplete="off" spellcheck="false" placeholder="0x..." value="${esc(f.to)}">
						<p class="awh-note">Only addresses active on the agent's <button type="button" class="awh-ch-linkbtn" data-act="allowlist">Allowlist</button> can receive. New entries need your email or password step-up there.</p></div>
					<div class="awh-fld full"><label for="awh-ch-amount">Amount</label>
						<div class="awh-row"><input class="awh-in" id="awh-ch-amount" inputmode="decimal" placeholder="0.0" value="${esc(f.amount)}"><button class="awh-btn" type="button" data-act="max">Max</button></div>
						${f.amount.toLowerCase() === 'max' ? '<p class="awh-note">Sends the whole balance. On the gas coin, the gas is held back.</p>' : ''}</div>
					${state.formError ? `<div class="awh-err full" role="alert">${esc(state.formError)}</div>` : ''}
					<div class="full"><button class="awh-btn awh-btn--primary" type="submit" ${busy ? 'disabled' : ''}>${busy ? '<span class="awh-spin" aria-hidden="true"></span>Pricing' : 'Review transfer'}</button></div>
				</form>`;
		}

		function confirmHtml() {
			const q = state.quote;
			const sending = state.phase === 'sending';
			const p = q.policy || {};
			const blocked = (q.blockers || []).length > 0;
			const spent = `${formatUsd(p.spent_today_usd || 0)} spent today`;
			const limitsText =
				p.per_tx_usd == null && p.daily_usd == null
					? `No USD ceiling set, ${spent}`
					: `${p.per_tx_usd == null ? 'No per-send ceiling' : `${formatUsd(p.per_tx_usd)} per send`}, ${p.daily_usd == null ? 'no daily ceiling' : `${formatUsd(p.daily_usd)} per day`}, ${spent}`;
			return `
				<div class="awh-sum awh-ch-sum" role="group" aria-label="Review transfer">
					<div class="r"><span>Send</span><span class="v">${esc(fmt(q.amount, q.asset.decimals))} ${esc(q.asset.symbol)}${q.usd != null ? ` (${esc(formatUsd(q.usd))})` : ''}</span></div>
					<div class="r"><span>To</span><span class="v">${esc(q.to)}</span></div>
					<div class="r"><span>Chain</span><span class="v">${esc(q.chain_name)} (chain ${esc(q.chain_id)})</span></div>
					<div class="r"><span>Max gas</span><span class="v">${esc(fmt(q.gas.max_cost, 8))} ${esc(q.gas.max_cost_symbol)}${q.gas.max_cost_usd != null ? ` (${esc(formatUsd(q.gas.max_cost_usd))})` : ''}</span></div>
					<div class="r"><span>Allowlisted</span><span class="v">${p.allowlisted ? 'Yes' : 'No'}</span></div>
					<div class="r"><span>Limits on ${esc(q.chain_name)}</span><span class="v">${esc(limitsText)}</span></div>
					${blocked ? `<ul class="blk">${q.blockers.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
				</div>
				${state.sendError ? `<div class="awh-err" role="alert">${esc(state.sendError.message)}<div class="why">${esc((state.sendError.code || '').replace(/_/g, ' '))}</div></div>` : ''}
				<div class="awh-actions">
					<button class="awh-btn" type="button" data-act="back" ${sending ? 'disabled' : ''}>Back</button>
					<button class="awh-btn awh-btn--primary" type="button" data-act="send" ${blocked || sending ? 'disabled' : ''}>${sending ? '<span class="awh-spin" aria-hidden="true"></span>Sending' : `Send ${esc(fmt(q.amount, 6))} ${esc(q.asset.symbol)}`}</button>
				</div>
				${blocked ? '<p class="awh-note">Fix what is listed above, then review again. Nothing has been sent.</p>' : '<p class="awh-note">Nothing is sent until you press Send. A retry after a dropped connection reuses this transfer and never sends twice.</p>'}`;
		}

		function doneHtml() {
			const r = state.result;
			const submitted = r.status === 'submitted';
			return `<div class="awh-ok" role="status">
				<div class="ic" aria-hidden="true">${submitted ? '...' : 'OK'}</div>
				<p>${esc(fmt(r.amount ?? state.quote?.amount, 6))} ${esc(r.asset?.symbol || r.asset || '')} ${submitted ? 'submitted on' : 'sent on'} ${esc(r.chain_name || state.quote?.chain_name || r.chain)}.</p>
				${submitted ? '<p class="awh-note">The chain has not included it yet. Check the explorer; it usually lands within a minute.</p>' : ''}
				${r.explorer ? `<a class="awh-ch-link" href="${esc(r.explorer)}" target="_blank" rel="noopener noreferrer">View transaction</a>` : ''}
				<div class="awh-actions" style="justify-content:center"><button class="awh-btn" type="button" data-act="again">New transfer</button></div>
			</div>`;
		}

		function transferHtml() {
			if (!ctx.isOwner || state.load !== 'ready' || !state.data?.address) return '';
			const body = state.phase === 'done' ? doneHtml() : state.phase === 'confirm' || state.phase === 'sending' ? confirmHtml() : formHtml();
			return `<section aria-labelledby="awh-ch-send-h"><h2 class="awh-ch-h" id="awh-ch-send-h">Send</h2>${body}</section>`;
		}

		// sync: false when the caller already read the form and then changed
		// state.form on purpose (Max, a chain switch), so the DOM copy must not win.
		function render({ sync = true } = {}) {
			if (destroyed) return;
			// A background refresh re-renders while the owner may be typing: keep
			// what is in the form, and the caret, instead of the last submitted copy.
			if (sync && panel.querySelector('[data-form="quote"]')) readForm();
			const active = panel.contains(document.activeElement) ? document.activeElement : null;
			const focusId = active?.id;
			const caret = active && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null;
			panel.innerHTML = `<div class="awh-ch">
				<p class="awh-ch-intro">This agent's home wallet is on Solana (Balance tab). It also holds one EVM address that works on Base, Robinhood Chain, BNB Chain and Elysium, so it can launch, trade and pay where those chains are the venue.</p>
				${balancesHtml()}
				${transferHtml()}
			</div>`;
			const again = focusId ? panel.querySelector(`#${CSS.escape(focusId)}`) : null;
			if (again) {
				again.focus();
				if (caret && typeof again.setSelectionRange === 'function') again.setSelectionRange(...caret);
			}
		}

		function readForm() {
			const f = state.form;
			f.chain = panel.querySelector('#awh-ch-chain')?.value || f.chain;
			f.asset = panel.querySelector('#awh-ch-asset')?.value || f.asset;
			f.to = (panel.querySelector('#awh-ch-to')?.value || '').trim();
			f.amount = (panel.querySelector('#awh-ch-amount')?.value || '').trim();
		}

		async function review() {
			readForm();
			const f = state.form;
			if (!EVM_ADDR_RE.test(f.to)) state.formError = 'Enter the recipient as a 0x address (42 characters).';
			else if (f.to.toLowerCase() === String(state.data.address).toLowerCase()) state.formError = 'That is the agent wallet itself.';
			else if (!(f.amount.toLowerCase() === 'max' || (/^\d+(\.\d+)?$/.test(f.amount) && Number(f.amount) > 0))) state.formError = 'Enter an amount greater than zero, or press Max.';
			else state.formError = null;
			if (state.formError) return render();
			state.phase = 'quoting';
			render();
			const res = await call(base('quote'), { method: 'POST', body: { chain: f.chain, asset: f.asset, to: f.to, amount: f.amount } });
			if (destroyed) return;
			if (!res.ok) {
				state.phase = 'form';
				state.formError = res.message;
				return render();
			}
			state.quote = res.data;
			state.key = newKey();
			state.sendError = null;
			state.phase = 'confirm';
			render();
		}

		async function send() {
			const q = state.quote;
			if (!q || state.phase === 'sending') return;
			if (!(await ensureRiskAck({ context: 'evm-transfer' }))) return;
			state.phase = 'sending';
			state.sendError = null;
			render();
			// Send the amount the owner approved, never "max" again: the balance may
			// have moved since the quote.
			const res = await call(base('transfer'), {
				method: 'POST',
				csrf: true,
				headers: { 'idempotency-key': state.key },
				body: { chain: q.chain, asset: q.asset.address || 'native', to: q.to, amount: q.amount },
			});
			if (destroyed) return;
			if (res.ok) {
				state.result = res.data;
				state.phase = 'done';
				ctx.toast(res.data.status === 'confirmed' ? 'Transfer confirmed' : 'Transfer submitted');
				render();
				load({ quiet: true });
				return;
			}
			state.phase = 'confirm';
			state.sendError = res;
			// A spent or failed key cannot be reused: give the next attempt a fresh one.
			if (res.code === 'transfer_failed' || res.code === 'reverted') state.key = newKey();
			render();
		}

		panel.addEventListener('click', async (e) => {
			const btn = e.target.closest('[data-act]');
			if (!btn) return;
			const act = btn.dataset.act;
			if (act === 'refresh') load({ quiet: state.load === 'ready' });
			else if (act === 'copy') {
				const ok = await ctx.copyToClipboard(state.data?.address);
				ctx.toast(ok ? 'EVM address copied' : 'Copy failed. Select the address and copy it manually.');
			} else if (act === 'max') {
				readForm();
				state.form.amount = 'max';
				render({ sync: false });
			} else if (act === 'allowlist') {
				document.querySelector('[data-awh-tab="whitelist"]')?.click();
			} else if (act === 'back') {
				state.phase = 'form';
				state.quote = null;
				render();
			} else if (act === 'send') send();
			else if (act === 'again') {
				state.phase = 'form';
				state.quote = null;
				state.result = null;
				state.form.amount = '';
				render();
			}
		});
		panel.addEventListener('submit', (e) => {
			if (e.target.matches('[data-form="quote"]')) {
				e.preventDefault();
				review();
			}
		});
		panel.addEventListener('change', (e) => {
			if (e.target.id === 'awh-ch-chain') {
				readForm();
				state.form.asset = 'native';
				render({ sync: false });
			}
		});

		load();
		return {
			onShow() {
				if (state.load === 'ready' && state.phase === 'form') load({ quiet: true });
			},
			destroy() {
				destroyed = true;
			},
		};
	},
});
