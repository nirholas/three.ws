// Passport card: what an agent's key may spend, on its public page.
// ==================================================================
// Reads GET /api/agents/:id/passport, which returns the platform-signed record
// plus a verification block re-read from chain on that request. The card only
// renders what the endpoint says: the plain-words limit, whether each grant is
// active, revoked or expired right now, what is left this period, and links a
// reader follows to check every part on the block explorer themselves.
//
// mountPassportCard({ mount, agentId, isOwner, onState }) returns { refresh, destroy }.
// onState reports 'loading' | 'empty' | 'passport' | 'private' | 'off' | 'error'.

import { shortAddress } from './address.js';

const STYLE_ID = 'tws-passport-card-styles';
const GUIDE = '/docs/agent-passport';

const esc = (s) =>
	String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const STATUS = {
	active: { label: 'active', tone: 'ok' },
	not_started: { label: 'starts later', tone: '' },
	revoked: { label: 'revoked', tone: 'off' },
	expired: { label: 'expired', tone: 'off' },
	not_approved: { label: 'not approved', tone: 'bad' },
	unverified: { label: 'unverified', tone: 'bad' },
};

function ensureStyles() {
	if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
	const style = document.createElement('style');
	style.id = STYLE_ID;
	style.textContent = `
.psp { display: flex; flex-direction: column; gap: var(--space-md, 1rem); font-family: var(--font-body, Inter, sans-serif); color: var(--ink, #e8e8e8); min-width: 0; }
.psp-sk { border-radius: var(--radius-md, 10px); background: linear-gradient(100deg, var(--skeleton-base, rgba(255,255,255,.04)) 30%, var(--skeleton-sheen, rgba(255,255,255,.09)) 50%, var(--skeleton-base, rgba(255,255,255,.04)) 70%); background-size: 200% 100%; animation: psp-shimmer 1.4s linear infinite; }
@keyframes psp-shimmer { to { background-position: -200% 0; } }
.psp-sk-a { height: 40px; } .psp-sk-b { height: 14px; width: 70%; } .psp-sk-c { height: 14px; width: 40%; }
.psp-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.psp-badge { display: inline-flex; align-items: center; gap: 6px; font-size: var(--text-xs, .72rem); font-weight: 600; border-radius: var(--radius-pill, 999px); padding: 3px 10px; border: 1px solid var(--stroke, rgba(255,255,255,.12)); color: var(--ink-dim, #999); }
.psp-badge.ok { color: var(--success, #34d399); border-color: color-mix(in srgb, var(--success, #34d399) 40%, transparent); }
.psp-badge.bad { color: var(--danger, #f87171); border-color: color-mix(in srgb, var(--danger, #f87171) 40%, transparent); }
.psp-net { font-size: var(--text-2xs, .6875rem); color: var(--ink-faint, #777); text-transform: uppercase; letter-spacing: .06em; }
.psp-grant { border: 1px solid var(--stroke, rgba(255,255,255,.08)); background: var(--surface-1, rgba(255,255,255,.03)); border-radius: var(--radius-md, 10px); padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
.psp-grant.off { opacity: .72; }
.psp-line { margin: 0; font-size: var(--text-md, .875rem); line-height: 1.45; color: var(--ink-bright, #fff); }
.psp-meta { display: flex; gap: 10px; flex-wrap: wrap; font-size: var(--text-2xs, .6875rem); color: var(--ink-dim, #999); font-variant-numeric: tabular-nums; }
.psp-pill { display: inline-block; font-size: 10px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; padding: 1px 6px; border-radius: var(--radius-pill, 999px); border: 1px solid var(--stroke, rgba(255,255,255,.12)); color: var(--ink-dim, #999); }
.psp-pill.ok { color: var(--success, #34d399); border-color: color-mix(in srgb, var(--success, #34d399) 40%, transparent); }
.psp-pill.bad { color: var(--danger, #f87171); border-color: color-mix(in srgb, var(--danger, #f87171) 40%, transparent); }
.psp-revoke { margin: 0; font-size: var(--text-sm, .78rem); color: var(--ink-dim, #999); }
.psp-ids { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; }
.psp-id { border: 1px solid var(--stroke, rgba(255,255,255,.08)); border-radius: var(--radius-md, 10px); padding: 7px 10px; display: flex; flex-direction: column; gap: 2px; min-width: 0; color: inherit; text-decoration: none; transition: border-color var(--duration-fast, .14s) var(--ease-standard, ease), background var(--duration-fast, .14s) var(--ease-standard, ease); }
a.psp-id:hover { border-color: var(--stroke-strong, rgba(255,255,255,.22)); background: var(--surface-2, rgba(255,255,255,.05)); }
a.psp-id:active { background: var(--surface-3, rgba(255,255,255,.08)); }
.psp-k { font-size: var(--text-2xs, .6875rem); text-transform: uppercase; letter-spacing: .06em; color: var(--ink-faint, #777); }
.psp-v { font-family: var(--font-mono, monospace); font-size: var(--text-sm, .78rem); overflow-wrap: anywhere; }
.psp-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.psp-btn { display: inline-flex; align-items: center; gap: 6px; font: inherit; font-size: var(--text-sm, .78rem); font-weight: 600; color: var(--ink-bright, #fff); background: var(--surface-2, rgba(255,255,255,.06)); border: 1px solid var(--stroke-strong, rgba(255,255,255,.18)); border-radius: var(--radius-pill, 999px); padding: 6px 14px; cursor: pointer; text-decoration: none; transition: background var(--duration-fast, .14s) var(--ease-standard, ease), transform var(--duration-fast, .14s) var(--ease-standard, ease); }
.psp-btn:hover { background: var(--surface-3, rgba(255,255,255,.1)); transform: translateY(-1px); }
.psp-btn:active { transform: translateY(0); }
.psp-btn.ghost { background: transparent; border-color: var(--stroke, rgba(255,255,255,.12)); color: var(--ink-dim, #bbb); }
.psp a:focus-visible, .psp button:focus-visible { outline: var(--focus-ring-width, 2px) solid var(--focus-ring-color, #a78bfa); outline-offset: var(--focus-ring-offset, 2px); }
.psp-foot { margin: 0; font-size: var(--text-2xs, .6875rem); color: var(--ink-faint, #777); line-height: 1.5; }
.psp-problems { margin: 0; padding-left: 18px; font-size: var(--text-xs, .72rem); color: var(--danger, #f87171); }
.psp-empty { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; }
.psp-empty p { margin: 0; font-size: var(--text-sm, .78rem); color: var(--ink-dim, #999); line-height: 1.5; }
.psp-err { color: var(--danger, #f87171); }
.psp-fade { animation: psp-in var(--duration-base, .24s) var(--ease-emphasized, cubic-bezier(.22,1,.36,1)) both; }
@keyframes psp-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .psp-sk, .psp-fade { animation: none; } }
`;
	(document.head || document.documentElement).appendChild(style);
}

function skeleton() {
	return `<div class="psp" aria-busy="true" aria-label="Loading passport">
		<div class="psp-sk psp-sk-a"></div><div class="psp-sk psp-sk-b"></div><div class="psp-sk psp-sk-c"></div>
	</div>`;
}

function money(units, token) {
	if (!token || token.decimals == null) return `${units} units`;
	const v = Number(units) / 10 ** token.decimals;
	return token.symbol === 'USDC' ? `$${v.toFixed(2)}` : `${v} ${token.symbol || ''}`.trim();
}

function untilWords(endSec) {
	const ms = endSec * 1000 - Date.now();
	if (ms <= 0) return 'now';
	const h = Math.round(ms / 3_600_000);
	if (h < 1) return `in ${Math.max(1, Math.round(ms / 60_000))} min`;
	if (h < 48) return `in ${h} h`;
	return `in ${Math.round(h / 24)} days`;
}

function grantHtml(g, line, v, tokens) {
	const st = STATUS[v.status] || STATUS.unverified;
	const meta = [];
	if (v.period) {
		meta.push(`${esc(money(v.period.remaining, tokens[g.token]))} left this period`);
		meta.push(`${esc(money(v.period.spent, tokens[g.token]))} spent`);
		meta.push(`resets ${esc(untilWords(v.period.end))}`);
	}
	meta.push(g.kind === 'spend-permission' ? 'spend permission' : 'account policy');
	if (g.payees?.length) meta.push(`paid to ${g.payees.map((p) => esc(shortAddress(p))).join(', ')}`);
	return `<div class="psp-grant${st.tone === 'off' ? ' off' : ''}">
		<p class="psp-line">${esc(line.text)} <span class="psp-pill ${st.tone}">${esc(st.label)}</span></p>
		<div class="psp-meta">${meta.map((m) => `<span>${m}</span>`).join('')}</div>
	</div>`;
}

function idTile(label, value, href) {
	if (!value) return '';
	const inner = `<span class="psp-k">${esc(label)}</span><span class="psp-v">${esc(value)}</span>`;
	return href
		? `<a class="psp-id" href="${esc(href)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(label)} on the block explorer">${inner}</a>`
		: `<div class="psp-id">${inner}</div>`;
}

function render(data, agentId) {
	const { passport: p, verification: v, summary, links, chain, tokens = {} } = data;
	const ok = v.ok;
	const badge = ok
		? `<span class="psp-badge ok">Checked on chain</span>`
		: `<span class="psp-badge bad">Check failed</span>`;
	const grants = p.grants.map((g, i) => grantHtml(g, summary.grants[i], v.grants[i], tokens)).join('');
	const problems = ok ? '' : `<ul class="psp-problems">${v.problems.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
	const ids = [
		idTile('Agent key', shortAddress(p.acting_key), links.acting_key),
		idTile('Paid from', shortAddress(p.account), links.account),
		p.erc8004 ? idTile('ERC-8004 identity', `#${p.erc8004.agent_id}${v.erc8004?.registered ? '' : ' (not found)'}`, links.erc8004) : '',
		p.basename ? idTile('Basename', p.basename + (v.basename?.points_at ? '' : ' (does not resolve)'), null) : '',
		p.builder_code ? idTile('Builder code', p.builder_code, null) : '',
	].join('');
	const checked = new Date(v.checked_at);
	return `<div class="psp psp-fade">
		<div class="psp-top">${badge}<span class="psp-net">${esc(chain.name)}${chain.testnet ? ' (testnet)' : ''}</span></div>
		${grants}
		${summary.revoke ? `<p class="psp-revoke">${esc(summary.revoke)}</p>` : ''}
		${problems}
		<div class="psp-ids">${ids}</div>
		<div class="psp-actions">
			<a class="psp-btn" href="${esc(links.account)}" target="_blank" rel="noopener noreferrer">Verify on Basescan</a>
			<a class="psp-btn ghost" href="/api/agents/${encodeURIComponent(agentId)}/passport" target="_blank" rel="noopener">Signed record (JSON)</a>
		</div>
		<p class="psp-foot">Signed by the three.ws attester ${esc(shortAddress(data.issuer))}. Limits re-read from ${esc(chain.name)} at block ${esc(v.checked_at_block)}${Number.isNaN(checked.getTime()) ? '' : `, ${esc(checked.toISOString().slice(0, 16).replace('T', ' '))} UTC`}.</p>
	</div>`;
}

function emptyHtml(isOwner, actingKey) {
	let owner = '';
	if (isOwner && !actingKey) {
		owner = `<p>This agent has no EVM wallet yet. A passport describes that wallet's key, so the agent needs one first.</p>
		   <a class="psp-btn" href="${GUIDE}">How passports work</a>`;
	} else if (isOwner) {
		owner = `<p>Give this agent's key (${esc(shortAddress(actingKey))}) a spend permission from your Coinbase Smart Wallet, then register it with the passport API so anyone can check the limit on chain.</p>
		   <a class="psp-btn" href="${GUIDE}">How to add a passport</a>`;
	}
	return `<div class="psp psp-fade"><div class="psp-empty">
		<p>No passport yet. This agent has not published onchain spending limits, so nothing here says what its key may spend.</p>
		${owner}
	</div></div>`;
}

export function mountPassportCard({ mount, agentId, isOwner = false, onState = () => {} }) {
	ensureStyles();
	let ctrl = null;
	let destroyed = false;

	function message(text, state, retry) {
		mount.innerHTML = `<div class="psp psp-fade"><div class="psp-empty"><p class="${state === 'error' ? 'psp-err' : ''}">${esc(text)}</p>
			${retry ? '<button type="button" class="psp-btn" data-psp-retry>Try again</button>' : ''}</div></div>`;
		mount.querySelector('[data-psp-retry]')?.addEventListener('click', load);
		onState(state);
	}

	async function load() {
		ctrl?.abort();
		ctrl = new AbortController();
		mount.innerHTML = skeleton();
		onState('loading');
		try {
			const r = await fetch(`/api/agents/${encodeURIComponent(agentId)}/passport`, { credentials: 'include', signal: ctrl.signal });
			if (destroyed) return;
			if (r.status === 404) return message("This agent's passport is private.", 'private', false);
			if (r.status === 503) return message('Passports are not switched on for this server yet.', 'off', false);
			if (!r.ok) throw new Error(`HTTP ${r.status}`);
			const data = await r.json();
			if (destroyed) return;
			if (!data.passport) {
				mount.innerHTML = emptyHtml(isOwner, data.acting_key);
				return onState('empty', data);
			}
			mount.innerHTML = render(data, agentId);
			onState('passport', data);
		} catch (err) {
			if (destroyed || err?.name === 'AbortError') return;
			message("Couldn't check the passport. The chain or the passport service did not answer.", 'error', true);
		}
	}

	load();
	return {
		refresh: load,
		destroy() {
			destroyed = true;
			ctrl?.abort();
			mount.innerHTML = '';
		},
	};
}
