/**
 * Agent Wallet hub: Key protection tab (owner-only).
 *
 * Shows where each key this agent signs with is held, and lets the owner move
 * them behind the platform's hardware security module (Google Cloud KMS). Until
 * then each key is encrypted with the service's own key; once sealed, a stolen
 * database or a leaked server environment no longer opens it, and every
 * signature needs an access-checked, audit-logged call to the HSM.
 *
 * The tradeoff is stated before the owner commits: a sealed agent cannot sign
 * while Cloud KMS is unreachable, and sealing cannot be undone from here.
 * Reads and writes the real owner-gated endpoint
 * (/api/agents/:id/solana/key-protection, CSRF on POST).
 */

import { registerWalletTab } from '../registry.js';
import { consumeCsrfToken } from '../../api.js';

const STYLE_ID = 'awh-keyseal-style';
const STYLE = `
.awh-ks { display:flex; flex-direction:column; gap:var(--space-3,12px); }
.awh-ks h2 { margin:0 0 6px; font-size:var(--text-md,.8125rem); color:var(--ink-bright,#fff); font-family:var(--font-display,system-ui); font-weight:600; }
.awh-ks-head { display:flex; gap:10px; align-items:flex-start; }
.awh-ks-icon { display:inline-grid; place-items:center; width:30px; height:30px; border-radius:var(--radius-md,10px); background:color-mix(in srgb,var(--wallet-accent,#8b5cf6) 16%,transparent); border:1px solid color-mix(in srgb,var(--wallet-accent,#8b5cf6) 36%,transparent); color:var(--wallet-accent-ink,#c4b5fd); flex:none; }
.awh-ks-icon svg { width:16px; height:16px; }
.awh-ks-lead { color:var(--ink-dim,#888); font-size:var(--text-sm,.764rem); line-height:1.55; margin:0; max-width:62ch; }
.awh-ks-keys { list-style:none; margin:4px 0 0; padding:0; display:flex; flex-direction:column; gap:6px; }
.awh-ks-key { display:flex; align-items:center; gap:10px; padding:9px 11px; border:1px solid var(--stroke,rgba(255,255,255,.08)); border-radius:var(--radius-md,10px); background:var(--surface-1,rgba(255,255,255,.03)); transition:border-color var(--duration-fast,140ms); }
.awh-ks-key:hover { border-color:var(--stroke-strong,rgba(255,255,255,.14)); }
.awh-ks-key-name { flex:1; min-width:0; font-size:var(--text-sm,.764rem); color:var(--ink-bright,#fff); }
.awh-ks-key-sub { display:block; font-size:var(--text-2xs,.6875rem); color:var(--ink-dim,#888); margin-top:1px; }
.awh-ks-pill { font-size:var(--text-2xs,.6875rem); font-weight:600; padding:2px 8px; border-radius:var(--radius-pill,999px); border:1px solid transparent; white-space:nowrap; flex:none; }
.awh-ks-pill.hsm { color:var(--success,#4ade80); background:color-mix(in srgb,var(--success,#4ade80) 12%,transparent); border-color:color-mix(in srgb,var(--success,#4ade80) 30%,transparent); }
.awh-ks-pill.server { color:var(--ink,#c8c8c8); background:var(--surface-2,rgba(255,255,255,.05)); border-color:var(--stroke,rgba(255,255,255,.1)); }
.awh-ks-terms { margin:0; padding:10px 12px 10px 28px; border:1px solid color-mix(in srgb,var(--warn,#fbbf24) 35%,transparent); background:color-mix(in srgb,var(--warn,#fbbf24) 7%,transparent); border-radius:var(--radius-md,10px); font-size:var(--text-sm,.764rem); line-height:1.55; color:var(--ink,#d8d8d8); }
.awh-ks-terms li + li { margin-top:4px; }
.awh-ks-confirm { display:flex; align-items:flex-start; gap:8px; font-size:var(--text-sm,.764rem); color:var(--ink,#c8c8c8); cursor:pointer; padding:6px 2px; border-radius:var(--radius-sm,6px); }
.awh-ks-confirm input { margin-top:3px; accent-color:var(--wallet-accent,#8b5cf6); }
.awh-ks-confirm input:focus-visible { outline:var(--focus-ring-width,2px) solid var(--focus-ring-color,#fff); outline-offset:2px; }
.awh-ks-actions { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.awh-ks-status { font-size:var(--text-sm,.764rem); color:var(--ink-dim,#888); }
.awh-ks-status[data-tone="error"] { color:var(--danger,#f87171); }
.awh-ks-done { display:flex; gap:10px; align-items:flex-start; padding:10px 12px; border:1px solid color-mix(in srgb,var(--success,#4ade80) 30%,transparent); background:color-mix(in srgb,var(--success,#4ade80) 7%,transparent); border-radius:var(--radius-md,10px); font-size:var(--text-sm,.764rem); line-height:1.55; color:var(--ink,#d8d8d8); }
.awh-ks-skel { height:46px; border-radius:var(--radius-md,10px); background:linear-gradient(90deg,var(--surface-1,rgba(255,255,255,.03)) 25%,var(--surface-2,rgba(255,255,255,.05)) 37%,var(--surface-1,rgba(255,255,255,.03)) 63%); background-size:400% 100%; animation:awh-ks-shimmer 1.4s ease infinite; }
.awh-ks-skel.tall { height:72px; }
@keyframes awh-ks-shimmer { 0%{background-position:100% 0} 100%{background-position:-100% 0} }
@media (prefers-reduced-motion: reduce) { .awh-ks-skel { animation:none; } }
`;

const LOCK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

const KEY_NOTES = {
	solana: 'Signs every Solana payment, trade and withdrawal.',
	evm: 'Signs on EVM chains such as Base.',
	hyperliquid: 'Signs perpetuals orders on Hyperliquid.',
	session: 'The delegated key used for capped autonomous spending.',
};

function injectStyle() {
	if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
	const tag = document.createElement('style');
	tag.id = STYLE_ID;
	tag.textContent = STYLE;
	document.head.appendChild(tag);
}

async function call(url, { method = 'GET' } = {}) {
	try {
		const opts = { method, credentials: 'include', headers: {} };
		if (method !== 'GET') {
			opts.headers['content-type'] = 'application/json';
			opts.body = '{}';
			const token = await consumeCsrfToken();
			if (token) opts.headers['x-csrf-token'] = token;
		}
		const r = await fetch(url, opts);
		let j = null;
		try { j = await r.json(); } catch { j = null; }
		if (!r.ok) return { ok: false, status: r.status, code: j?.error || 'error', message: j?.error_description || `Request failed (${r.status}).` };
		return { ok: true, data: j?.data ?? j };
	} catch (err) {
		return { ok: false, status: 0, code: 'network_error', message: 'Could not reach three.ws. Check your connection.' };
	}
}

registerWalletTab({
	id: 'keyseal',
	label: 'Key protection',
	order: 58,
	ownerOnly: true,
	mount({ panel, ctx }) {
		injectStyle();
		const { escapeHtml, agentId, toast } = ctx;
		const url = `/api/agents/${encodeURIComponent(agentId)}/solana/key-protection`;
		let justSealed = null;

		function renderLoading() {
			panel.innerHTML = `
				<div class="awh-card" aria-busy="true" aria-label="Loading key protection">
					<div class="awh-ks"><div class="awh-ks-skel tall"></div><div class="awh-ks-skel"></div><div class="awh-ks-skel"></div></div>
				</div>`;
		}

		function renderError(err) {
			panel.innerHTML = `
				<div class="awh-card">
					<p class="awh-empty" role="alert">Couldn't load where this agent's keys are held. ${escapeHtml(err.message || '')}
					<button class="awh-btn" type="button" data-act="retry">Try again</button></p>
				</div>`;
			panel.querySelector('[data-act="retry"]').addEventListener('click', load);
		}

		function keyRows(keys) {
			return keys.map((k) => `
				<li class="awh-ks-key">
					<span class="awh-ks-key-name">${escapeHtml(k.label)}<span class="awh-ks-key-sub">${escapeHtml(KEY_NOTES[k.id] || '')}</span></span>
					<span class="awh-ks-pill ${k.protection === 'hsm' ? 'hsm' : 'server'}">${k.protection === 'hsm' ? 'Hardware key' : 'Server key'}</span>
				</li>`).join('');
		}

		function render(data) {
			const keys = data.keys || [];
			const pending = keys.filter((k) => k.protection !== 'hsm');
			let body;
			if (keys.length === 0) {
				body = `<p class="awh-empty">This agent has no wallet keys yet. Open the Balance tab to activate its wallet, then come back to seal the keys.</p>`;
			} else if (data.all_sealed) {
				body = `
					<ul class="awh-ks-keys">${keyRows(keys)}</ul>
					<div class="awh-ks-done" role="status">
						<span class="awh-ks-icon">${LOCK_SVG}</span>
						<span>${justSealed ? 'Sealed. ' : ''}Every key this agent signs with is held behind the hardware key. New keys it gets later, such as a vanity address or a session key, are sealed the same way.</span>
					</div>`;
			} else if (!data.available) {
				body = `
					<ul class="awh-ks-keys">${keyRows(keys)}</ul>
					<p class="awh-ks-lead">Each key is encrypted at rest with the service key today. Hardware key sealing is not switched on for this service yet; this tab will offer it as soon as it is.</p>`;
			} else {
				body = `
					<ul class="awh-ks-keys">${keyRows(keys)}</ul>
					<ul class="awh-ks-terms">
						<li>After sealing, a copy of the database or the server's settings is not enough to open these keys. Each signature makes a logged call to the hardware key.</li>
						<li>While Google Cloud KMS is unreachable this agent cannot sign: trades, payments and withdrawals wait until it is back. Funds stay safe in the wallet.</li>
						<li>Sealing cannot be undone from here. You can still export the Solana key from the Custody tab.</li>
					</ul>
					<label class="awh-ks-confirm"><input type="checkbox" data-f="agree" /> I understand this agent cannot sign while the hardware key service is down.</label>
					<div class="awh-ks-actions">
						<button class="awh-btn awh-btn--primary" type="button" data-act="seal" disabled>Seal ${pending.length === 1 ? 'this key' : `these ${pending.length} keys`} with the hardware key</button>
						<span class="awh-ks-status" data-f="status" aria-live="polite"></span>
					</div>`;
			}
			panel.innerHTML = `
				<div class="awh-card">
					<div class="awh-ks">
						<div class="awh-ks-head">
							<span class="awh-ks-icon">${LOCK_SVG}</span>
							<div>
								<h2>Key protection</h2>
								<p class="awh-ks-lead">Where the keys this agent signs with are held. Sealing moves them behind a hardware security module on Google Cloud, so a leaked database or server environment cannot open them.</p>
							</div>
						</div>
						${body}
					</div>
				</div>`;
			wire();
		}

		function wire() {
			const agree = panel.querySelector('[data-f="agree"]');
			const btn = panel.querySelector('[data-act="seal"]');
			const status = panel.querySelector('[data-f="status"]');
			if (!agree || !btn) return;
			agree.addEventListener('change', () => { btn.disabled = !agree.checked; });
			btn.addEventListener('click', async () => {
				btn.disabled = true;
				agree.disabled = true;
				status.removeAttribute('data-tone');
				status.textContent = 'Sealing. Each key is checked against its address first.';
				const res = await call(url, { method: 'POST' });
				if (!res.ok) {
					status.dataset.tone = 'error';
					status.textContent = res.code === 'key_service_unavailable'
						? 'The hardware key service did not answer. Nothing was changed; try again in a minute.'
						: /nothing was changed/i.test(res.message) ? res.message : `${res.message} Nothing was changed.`;
					agree.disabled = false;
					btn.disabled = !agree.checked;
					return;
				}
				justSealed = res.data.sealed;
				toast?.(`Sealed ${res.data.sealed.length} key${res.data.sealed.length === 1 ? '' : 's'} with the hardware key.`);
				render(res.data.protection);
			});
		}

		async function load() {
			renderLoading();
			const res = await call(url);
			if (!res.ok) return renderError(res);
			render(res.data);
		}

		load();
		return {};
	},
});
