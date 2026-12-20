// "Fund this agent monthly" card: a QR code that opens the Base app with a
// monthly USDC allowance for this agent already filled in.
// ===========================================================================
// On mount the card asks GET /api/agents/:id/allowance-link whether this agent
// can take an allowance at all (it needs a Base wallet to be the spender) and
// reports 'unavailable' when it cannot, so the host can hide it.
// The person enters an amount and their Base account address; the card asks
// POST /api/agents/:id/allowance-link for the Prolink and its QR code, shows the
// plain terms, then polls GET status_url, which reads the grant's state from the
// SpendPermissionManager on chain (pending, signed, active with what is left,
// revoked, expired). The card never computes or invents a status.
//
// Single source of truth for the agent page and the <agent-3d allowance="..">
// embed: import mountAllowanceCard and call it with a mount element. Styles are
// injected into the mount's root node, so it renders inside a shadow root too.
// Returns { destroy() }.
//
// Doc: docs/agent-allowance.md.

const STYLE_ID = 'tws-allowance-card-styles';
const POLL_MS = 6_000;
const POLL_FOR_MS = 15 * 60_000;
const TERMINAL = new Set(['active', 'revoked', 'expired']);
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

const esc = (s) =>
	String(s ?? '').replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
	);

const usd = (units) => {
	const v = Number(units) / 1e6;
	return Number.isFinite(v) ? `$${v.toFixed(2).replace(/\.00$/, '')}` : '';
};

const CSS = `
.alw { display: flex; flex-direction: column; gap: var(--space-md, 1rem); font-family: var(--font-body, Inter, sans-serif); color: var(--ink, #e8e8e8); min-width: 0; }
.alw p { margin: 0; font-size: var(--text-sm, .78rem); color: var(--ink-dim, #999); line-height: 1.5; }
.alw-form { display: grid; grid-template-columns: minmax(90px, 120px) 1fr; gap: 10px; align-items: end; }
@media (max-width: 480px) { .alw-form { grid-template-columns: 1fr; } }
.alw-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.alw-field label { font-size: var(--text-2xs, .6875rem); text-transform: uppercase; letter-spacing: .06em; color: var(--ink-faint, #888); }
.alw-field input { font: inherit; font-size: var(--text-sm, .8125rem); color: var(--ink-bright, #fff); background: var(--surface-1, rgba(255,255,255,.04)); border: 1px solid var(--stroke, rgba(255,255,255,.12)); border-radius: var(--radius-md, 10px); padding: 9px 10px; min-width: 0; transition: border-color var(--duration-fast, .14s) var(--ease-standard, ease); }
.alw-field input:hover { border-color: var(--stroke-strong, rgba(255,255,255,.25)); }
.alw-field input:focus-visible { outline: var(--focus-ring-width, 2px) solid var(--focus-ring-color, #a78bfa); outline-offset: var(--focus-ring-offset, 2px); }
.alw-field input[aria-invalid="true"] { border-color: var(--danger, #f87171); }
.alw-money { position: relative; }
.alw-money::before { content: '$'; position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--ink-faint, #888); font-size: var(--text-sm, .8125rem); pointer-events: none; }
.alw-money input { padding-left: 20px; width: 100%; box-sizing: border-box; }
.alw-hint { font-size: var(--text-xs, .72rem); color: var(--ink-faint, #888); }
.alw-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.alw-btn { font: inherit; font-size: var(--text-sm, .8125rem); font-weight: 600; border-radius: var(--radius-pill, 999px); padding: 8px 16px; cursor: pointer; border: 1px solid transparent; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; transition: transform var(--duration-fast, .14s) var(--ease-standard, ease), background var(--duration-fast, .14s) var(--ease-standard, ease), border-color var(--duration-fast, .14s) var(--ease-standard, ease); }
.alw-btn.primary { background: var(--accent, #8b5cf6); color: var(--on-accent, #fff); }
.alw-btn.primary:hover { background: var(--accent-hover, #7c3aed); transform: translateY(-1px); }
.alw-btn.ghost { background: transparent; color: var(--ink, #e8e8e8); border-color: var(--stroke, rgba(255,255,255,.15)); }
.alw-btn.ghost:hover { border-color: var(--stroke-strong, rgba(255,255,255,.3)); transform: translateY(-1px); }
.alw-btn:active { transform: translateY(0); }
.alw-btn:focus-visible { outline: var(--focus-ring-width, 2px) solid var(--focus-ring-color, #a78bfa); outline-offset: var(--focus-ring-offset, 2px); }
.alw-btn[disabled] { opacity: .55; cursor: progress; transform: none; }
.alw-qrrow { display: flex; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.alw-qr { width: 196px; height: 196px; flex: none; background: #fff; border-radius: var(--radius-md, 10px); padding: 8px; box-sizing: border-box; animation: alw-in var(--duration-base, .22s) var(--ease-standard, ease); }
.alw-qr svg { width: 100%; height: 100%; display: block; }
.alw-qrinfo { display: flex; flex-direction: column; gap: 10px; flex: 1 1 200px; min-width: 0; }
.alw-terms { font-size: var(--text-md, .875rem) !important; color: var(--ink-bright, #fff) !important; font-weight: 600; }
.alw-net { align-self: flex-start; font-size: var(--text-2xs, .6875rem); font-weight: 600; color: var(--warning, #fbbf24); border: 1px solid color-mix(in srgb, var(--warning, #fbbf24) 40%, transparent); border-radius: var(--radius-pill, 999px); padding: 2px 9px; }
.alw-status { display: flex; align-items: center; gap: 8px; font-size: var(--text-sm, .8125rem); }
.alw-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ink-faint, #888); flex: none; }
.alw-status[data-state="pending"] .alw-dot { animation: alw-pulse 1.6s ease-in-out infinite; }
.alw-status[data-state="signed"] .alw-dot, .alw-status[data-state="active"] .alw-dot { background: var(--success, #34d399); }
.alw-status[data-state="revoked"] .alw-dot, .alw-status[data-state="expired"] .alw-dot { background: var(--danger, #f87171); }
.alw-sk { width: 196px; height: 196px; border-radius: var(--radius-md, 10px); background: linear-gradient(100deg, var(--skeleton-base, rgba(255,255,255,.04)) 30%, var(--skeleton-sheen, rgba(255,255,255,.09)) 50%, var(--skeleton-base, rgba(255,255,255,.04)) 70%); background-size: 200% 100%; animation: alw-shimmer 1.4s linear infinite; }
.alw-sk.alw-sk-line { width: 100%; height: 112px; }
.alw-err { color: var(--danger, #f87171) !important; }
.alw-small { font-size: var(--text-xs, .72rem) !important; }
.alw a.alw-link { color: var(--accent, #c4b5fd); }
.alw a.alw-link:hover { text-decoration: underline; }
.alw a.alw-link:focus-visible { outline: var(--focus-ring-width, 2px) solid var(--focus-ring-color, #a78bfa); outline-offset: 2px; border-radius: 3px; }
@keyframes alw-shimmer { to { background-position: -200% 0; } }
@keyframes alw-pulse { 50% { opacity: .35; } }
@keyframes alw-in { from { opacity: 0; transform: scale(.97); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .alw-sk, .alw-status .alw-dot, .alw-qr { animation: none !important; } }
`;

function ensureStyles(mount) {
	const root = mount.getRootNode?.() || document;
	const target = root instanceof ShadowRoot ? root : document.head;
	if (root.getElementById?.(STYLE_ID)) return;
	const style = document.createElement('style');
	style.id = STYLE_ID;
	style.textContent = CSS;
	target.appendChild(style);
}

function statusLine(s) {
	switch (s?.state) {
		case 'active':
			return `Active. ${usd(s.remaining_units)} of ${usd(s.allowance_units)} left this month.`;
		case 'signed':
			return 'Approved in your wallet. It goes on chain the first time the agent draws from it.';
		case 'revoked':
			return 'Cancelled. The agent can no longer draw from this allowance.';
		case 'expired':
			return 'This allowance has ended. Make a new code to keep funding the agent.';
		default:
			return 'Waiting for you to approve it in the Base app.';
	}
}

/**
 * @param {object} opts
 * @param {HTMLElement} opts.mount
 * @param {string} opts.agentId
 * @param {string} [opts.agentName]
 * @param {string} [opts.origin] API origin ('' = same origin)
 * @param {number} [opts.defaultMonthly] starting amount in USD
 * @param {(state: string) => void} [opts.onState] 'checking' | 'form' | 'loading' | 'ready' | 'error' | 'unavailable'
 */
export function mountAllowanceCard({
	mount,
	agentId,
	agentName = '',
	origin = '',
	defaultMonthly = 10,
	onState = () => {},
}) {
	ensureStyles(mount);
	const root = document.createElement('div');
	root.className = 'alw';
	mount.replaceChildren(root);
	let pollTimer = null;
	let pollUntil = 0;
	let destroyed = false;
	let inflight = null;
	const amountDefault = Math.min(1000, Math.max(1, Number(defaultMonthly) || 10));

	const stopPolling = () => {
		if (pollTimer) clearTimeout(pollTimer);
		pollTimer = null;
	};

	function renderForm(message = '', { amount = amountDefault, account = '' } = {}) {
		stopPolling();
		onState('form');
		const name = agentName ? esc(agentName) : 'this agent';
		root.innerHTML = `
			<p>Give ${name} a monthly USDC allowance from your Base account. You approve it once in the Base app, the agent can draw up to that much each month, and you can cancel any time in your wallet.</p>
			<form class="alw-form" novalidate>
				<div class="alw-field">
					<label for="alw-amount-${esc(agentId)}">Per month</label>
					<div class="alw-money"><input id="alw-amount-${esc(agentId)}" name="amount" type="number" inputmode="decimal" min="1" max="1000" step="0.01" value="${esc(amount)}" required></div>
				</div>
				<div class="alw-field">
					<label for="alw-account-${esc(agentId)}">Your Base account address</label>
					<input id="alw-account-${esc(agentId)}" name="account" type="text" inputmode="text" autocomplete="off" spellcheck="false" placeholder="0x..." value="${esc(account)}" required>
				</div>
			</form>
			<span class="alw-hint">The Base app shows your address under your profile. The code is made for that account only.</span>
			${message ? `<p class="alw-err" role="alert">${esc(message)}</p>` : ''}
			<div class="alw-actions"><button type="button" class="alw-btn primary" data-act="create">Make the QR code</button></div>`;
		const form = root.querySelector('form');
		const submit = () => {
			const amountInput = form.elements.amount;
			const accountInput = form.elements.account;
			const value = Number(amountInput.value);
			const addr = accountInput.value.trim();
			const amountOk = Number.isFinite(value) && value >= 1 && value <= 1000;
			const accountOk = ADDRESS_RE.test(addr);
			amountInput.setAttribute('aria-invalid', String(!amountOk));
			accountInput.setAttribute('aria-invalid', String(!accountOk));
			if (!amountOk)
				return renderForm('Choose an amount between $1 and $1000 a month.', {
					amount: amountInput.value,
					account: addr,
				});
			if (!accountOk)
				return renderForm(
					'Enter your Base account address: 0x followed by 40 letters and numbers.',
					{ amount: value, account: addr },
				);
			createLink(value, addr);
		};
		form.addEventListener('submit', (e) => {
			e.preventDefault();
			submit();
		});
		form.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				submit();
			}
		});
		root.querySelector('[data-act="create"]').addEventListener('click', submit);
	}

	async function createLink(monthly, account) {
		onState('loading');
		root.innerHTML = `<div class="alw-qrrow" aria-busy="true"><div class="alw-sk" role="img" aria-label="Making your QR code"></div><div class="alw-qrinfo"><p>Making your QR code...</p></div></div>`;
		inflight?.abort();
		inflight = new AbortController();
		let res;
		let body;
		try {
			res = await fetch(
				`${origin}/api/agents/${encodeURIComponent(agentId)}/allowance-link`,
				{
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ monthly_usd: monthly, account }),
					credentials: origin ? 'omit' : 'same-origin',
					signal: inflight.signal,
				},
			);
			body = await res.json().catch(() => ({}));
		} catch (err) {
			if (destroyed || err?.name === 'AbortError') return;
			onState('error');
			return renderForm('Could not reach three.ws. Check your connection and try again.', {
				amount: monthly,
				account,
			});
		}
		if (destroyed) return;
		if (res.status === 409 && body?.error === 'agent_has_no_evm_wallet')
			return renderUnavailable(body.message);
		if (!res.ok) {
			onState('error');
			const msg =
				res.status === 429
					? 'Too many codes in a short time. Wait a minute and try again.'
					: body?.message || 'Something went wrong making the code. Try again.';
			return renderForm(msg, { amount: monthly, account });
		}
		renderLink(body, { monthly, account });
	}

	function renderLink(link, { monthly, account }) {
		onState('ready');
		root.innerHTML = `
			<div class="alw-qrrow">
				<div class="alw-qr" role="img" aria-label="QR code that opens the Base app to approve the allowance">${link.qr_svg}</div>
				<div class="alw-qrinfo">
					${link.testnet ? '<span class="alw-net">Base Sepolia test network</span>' : ''}
					<p class="alw-terms">${esc(link.terms)}</p>
					<p>Scan with your phone camera to open the Base app, then approve. On your phone already? Open the link instead.</p>
					<div class="alw-actions">
						<a class="alw-btn primary" href="${esc(link.url)}" target="_blank" rel="noopener">Open in the Base app</a>
						<button type="button" class="alw-btn ghost" data-act="copy">Copy link</button>
						<button type="button" class="alw-btn ghost" data-act="back">Change</button>
					</div>
					<div class="alw-status" data-state="pending" role="status" aria-live="polite"><span class="alw-dot" aria-hidden="true"></span><span class="alw-status-text">${esc(statusLine({ state: 'pending' }))}</span></div>
				</div>
			</div>`;
		root.querySelector('[data-act="back"]').addEventListener('click', () =>
			renderForm('', { amount: monthly, account }),
		);
		const copyBtn = root.querySelector('[data-act="copy"]');
		copyBtn.addEventListener('click', async () => {
			try {
				await navigator.clipboard.writeText(link.url);
				copyBtn.textContent = 'Copied';
			} catch {
				copyBtn.textContent = 'Copy failed';
			}
			setTimeout(() => {
				if (copyBtn.isConnected) copyBtn.textContent = 'Copy link';
			}, 1600);
		});
		pollUntil = Date.now() + POLL_FOR_MS;
		poll(link.status_url);
	}

	async function poll(statusUrl) {
		if (destroyed) return;
		const el = root.querySelector('.alw-status');
		if (!el) return;
		let next = POLL_MS;
		try {
			const res = await fetch(`${origin}${statusUrl}`, {
				credentials: origin ? 'omit' : 'same-origin',
			});
			const s = await res.json().catch(() => ({}));
			if (destroyed || !el.isConnected) return;
			if (res.ok) {
				el.dataset.state = s.state;
				el.querySelector('.alw-status-text').textContent = statusLine(s);
				if (TERMINAL.has(s.state)) return;
			} else {
				el.querySelector('.alw-status-text').textContent =
					s?.message || 'Could not check the status right now. Retrying.';
				next = POLL_MS * 2;
			}
		} catch {
			if (destroyed || !el.isConnected) return;
			el.querySelector('.alw-status-text').textContent =
				'Offline. Retrying the status check.';
			next = POLL_MS * 2;
		}
		if (Date.now() > pollUntil) {
			el.querySelector('.alw-status-text').textContent +=
				' Stopped checking; reopen this card to check again.';
			return;
		}
		pollTimer = setTimeout(() => poll(statusUrl), next);
	}

	function renderUnavailable(message) {
		stopPolling();
		onState('unavailable');
		root.innerHTML = `<p>${esc(message || 'This agent has no Base wallet yet, so it cannot receive a monthly allowance.')}</p>`;
	}

	async function checkAvailable() {
		onState('checking');
		root.innerHTML = `<div class="alw-qrrow" aria-busy="true"><div class="alw-sk alw-sk-line" role="img" aria-label="Loading"></div></div>`;
		inflight = new AbortController();
		try {
			const res = await fetch(
				`${origin}/api/agents/${encodeURIComponent(agentId)}/allowance-link`,
				{
					credentials: origin ? 'omit' : 'same-origin',
					signal: inflight.signal,
				},
			);
			const body = await res.json().catch(() => ({}));
			if (destroyed) return;
			if (res.status === 404 || (res.ok && body?.available === false))
				return renderUnavailable(body?.message);
			if (!res.ok) {
				onState('error');
				return renderForm(
					res.status === 429
						? 'Too many requests in a short time. Wait a minute before making a code.'
						: '',
				);
			}
			renderForm();
		} catch (err) {
			if (destroyed || err?.name === 'AbortError') return;
			onState('error');
			renderForm(
				'Could not reach three.ws to check this agent. You can still try making a code.',
			);
		}
	}

	checkAvailable();
	return {
		destroy() {
			destroyed = true;
			stopPolling();
			inflight?.abort();
			root.remove();
		},
	};
}
