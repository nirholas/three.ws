// "Refill automatically" on /credits: credits that top themselves up under a
// Coinbase mandate (docs/coinbase-business.md, "Automatic refills"; API
// /api/credits/autorefill). The person sets when a refill happens, how much it
// adds and a monthly limit, approves those limits once on Coinbase, and can
// turn it off at any time. The card exists only when /api/credits reports the
// option as configured.

import { consumeCsrfToken } from './api.js';

const API = '/api/credits/autorefill';

const CSS = `
#autorefill-card .ar-lead { margin: 0.35rem 0 0; color: var(--ink-dim, #9aa3b2); font-size: 0.9rem; line-height: 1.5; }
#autorefill-card .ar-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.8rem; }
#autorefill-card .ar-grid .field { margin-top: 1rem; }
#autorefill-card .ar-money { display: flex; align-items: center; background: var(--surface-2, #1c1f27); border: 1px solid var(--stroke, #262a33); border-radius: 10px; padding: 0 0.7rem; }
#autorefill-card .ar-money:focus-within { border-color: var(--accent, #6c8cff); }
#autorefill-card .ar-money span { color: var(--ink-dim, #9aa3b2); font-weight: 600; }
#autorefill-card .ar-money input { flex: 1; min-width: 0; background: transparent; border: 0; color: var(--ink, #e8ebf2); font: inherit; font-size: 1.05rem; padding: 0.6rem 0.35rem; font-variant-numeric: tabular-nums; outline: none; }
#autorefill-card .ar-actions { display: flex; gap: 0.6rem; flex-wrap: wrap; }
#autorefill-card .ar-actions .btn { width: auto; flex: 1 1 12rem; }
#autorefill-card .ar-actions a.btn { display: inline-flex; justify-content: center; align-items: center; text-decoration: none; box-sizing: border-box; }
#autorefill-card .ar-state { display: inline-flex; align-items: center; gap: 0.45rem; margin-top: 0.7rem; padding: 0.3rem 0.7rem; border-radius: 999px; font-size: 0.82rem; font-weight: 600; background: var(--surface-2, #1c1f27); border: 1px solid var(--stroke, #262a33); }
#autorefill-card .ar-state::before { content: ''; width: 0.5rem; height: 0.5rem; border-radius: 50%; background: currentColor; }
#autorefill-card .ar-state.on { color: var(--success, #6ee7a8); }
#autorefill-card .ar-state.wait { color: var(--ink-dim, #9aa3b2); }
#autorefill-card .ar-state.off { color: var(--danger, #ff8a8a); }
#autorefill-card .ar-history { width: 100%; border-collapse: collapse; margin-top: 1rem; font-size: 0.86rem; }
#autorefill-card .ar-history th { text-align: left; font-weight: 600; color: var(--ink-dim, #9aa3b2); padding: 0.4rem 0.3rem; border-bottom: 1px solid var(--stroke, #262a33); }
#autorefill-card .ar-history td { padding: 0.45rem 0.3rem; border-bottom: 1px solid var(--stroke, #262a33); font-variant-numeric: tabular-nums; }
#autorefill-card .ar-history td:nth-child(2), #autorefill-card .ar-history th:nth-child(2) { text-align: right; }
@media (max-width: 720px) { #autorefill-card .ar-grid { grid-template-columns: 1fr; } }
`;

const STATUS_LABEL = {
	pending: 'In progress',
	authorized: 'In progress',
	captured: 'In progress',
	credited: 'Added',
	declined: 'Declined',
	failed: 'Needs a check',
};

const usd = (n) => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function el(tag, props = {}, ...children) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(props)) {
		if (v == null || v === false) continue;
		if (k === 'class') node.className = v;
		else if (k === 'text') node.textContent = v;
		else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
		else node.setAttribute(k, v === true ? '' : String(v));
	}
	for (const c of children.flat()) if (c != null && c !== false) node.append(c);
	return node;
}

async function call(method, body) {
	const headers = { accept: 'application/json' };
	if (body !== undefined) headers['content-type'] = 'application/json';
	if (method !== 'GET') {
		const token = await consumeCsrfToken();
		if (token) headers['x-csrf-token'] = token;
	}
	let res;
	try {
		res = await fetch(API, { method, credentials: 'include', headers, body: body === undefined ? undefined : JSON.stringify(body) });
	} catch {
		throw new Error('We could not reach three.ws. Check your connection, then try again.');
	}
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		throw new Error(
			data.error_description ||
				(res.status === 429 ? 'Too many changes in a short time. Wait a minute, then try again.' : 'Automatic refills are not responding. Try again in a moment.'),
		);
	}
	return data;
}

/**
 * @param {{ host: HTMLElement, options: { min_refill_usd: number, max_refill_usd: number, max_threshold_usd: number, max_monthly_usd: number, sandbox: boolean }, onChange?: () => void }} o
 */
export function mountAutorefillCard({ host, options, onChange }) {
	if (!document.getElementById('autorefill-css')) document.head.append(el('style', { id: 'autorefill-css', text: CSS }));
	host.hidden = false;
	const state = { data: null, busy: false, message: null };
	const title = el('h2', { text: options.sandbox ? 'Refill automatically (test)' : 'Refill automatically' });

	function setMessage(text, kind = 'work') {
		state.message = text ? { text, kind } : null;
		render();
	}

	async function run(fn) {
		state.busy = true;
		setMessage(null);
		try {
			state.data = await fn();
			onChange?.();
			return true;
		} catch (err) {
			state.busy = false;
			setMessage(err?.message, 'err');
			return false;
		} finally {
			state.busy = false;
			render();
		}
	}

	function moneyField(id, label, value, { min, max }) {
		return el(
			'div',
			{ class: 'field' },
			el('label', { for: id, text: label }),
			el('div', { class: 'ar-money' }, el('span', { text: '$' }), el('input', { id, type: 'number', inputmode: 'decimal', min, max, step: 'any', value })),
		);
	}

	function form(current) {
		const ids = { threshold: 'ar-threshold', refill: 'ar-refill', cap: 'ar-cap' };
		const grid = el(
			'div',
			{ class: 'ar-grid' },
			moneyField(ids.threshold, 'When my balance is under', current?.threshold_usd ?? 5, { min: 0, max: options.max_threshold_usd }),
			moneyField(ids.refill, 'Add', current?.refill_usd ?? 20, { min: options.min_refill_usd, max: options.max_refill_usd }),
			moneyField(ids.cap, 'At most per month', current?.monthly_cap_usd ?? 100, { min: options.min_refill_usd, max: options.max_monthly_usd }),
		);
		const read = () => ({
			threshold_usd: host.querySelector(`#${ids.threshold}`).value.trim(),
			refill_usd: host.querySelector(`#${ids.refill}`).value.trim(),
			monthly_cap_usd: host.querySelector(`#${ids.cap}`).value.trim(),
		});
		const submit = async () => {
			const ok = await run(() => call('POST', read()));
			const next = state.data?.autorefill;
			if (!ok || !next) return;
			if (next.status === 'pending_approval' && next.approval_url) {
				setMessage('Opening Coinbase to approve these limits...', 'work');
				window.location.assign(next.approval_url);
			} else {
				setMessage('Saved.', 'ok');
			}
		};
		const label = current && ['active', 'paused'].includes(current.status) ? 'Save changes' : 'Set up with Coinbase';
		return [grid, el('div', { class: 'ar-actions' }, el('button', { class: 'btn', type: 'button', disabled: state.busy, onclick: submit, text: state.busy ? 'Working...' : label }))];
	}

	function history(charges) {
		if (!charges?.length) return el('p', { class: 'muted', style: 'font-size:0.85rem;margin-top:1rem', text: 'No automatic refills yet. The first one happens the next time your balance drops under your limit.' });
		return el(
			'table',
			{ class: 'ar-history', 'aria-label': 'Automatic refills' },
			el('thead', {}, el('tr', {}, el('th', { text: 'When' }), el('th', { text: 'Amount' }), el('th', { text: 'Result' }))),
			el(
				'tbody',
				{},
				charges.map((c) =>
					el(
						'tr',
						{},
						el('td', { text: new Date(c.created_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }),
						el('td', { text: usd(c.amount_usd) }),
						el('td', { text: c.error ? `${STATUS_LABEL[c.status] || c.status}: ${c.error}` : STATUS_LABEL[c.status] || c.status }),
					),
				),
			),
		);
	}

	function render() {
		const a = state.data?.autorefill || null;
		const nodes = [title];
		const lead = (text) => el('p', { class: 'ar-lead', text });
		const off = !a || ['canceled', 'failed'].includes(a.status);
		if (!state.data) {
			nodes.push(el('div', { class: 'skel', style: 'height:7rem;margin-top:1rem', 'aria-hidden': 'true' }));
		} else if (off) {
			nodes.push(
				lead('Never run out in the middle of a conversation. When your balance drops under your limit, three.ws adds credits from your Coinbase account. You approve the limits once on Coinbase and can turn it off at any time.'),
				a?.status === 'failed' ? el('p', { class: 'status err', text: 'The last approval did not go through on Coinbase. Set it up again to try once more.' }) : null,
				...form(a),
			);
		} else if (a.status === 'pending_approval') {
			nodes.push(
				el('span', { class: 'ar-state wait', text: 'Waiting for your approval on Coinbase' }),
				lead(`Approve up to ${usd(a.refill_usd)} a refill and ${usd(a.monthly_cap_usd)} a month on Coinbase. Nothing is charged until your balance drops under ${usd(a.threshold_usd)}.`),
				el(
					'div',
					{ class: 'ar-actions' },
					a.approval_url ? el('a', { class: 'btn', href: a.approval_url, text: 'Approve on Coinbase' }) : null,
					el('button', { class: 'btn secondary', type: 'button', disabled: state.busy, onclick: () => run(() => call('DELETE')), text: 'Cancel' }),
				),
			);
		} else {
			const paused = a.status === 'paused';
			nodes.push(
				el('span', { class: `ar-state ${paused ? 'off' : 'on'}`, text: paused ? 'Paused' : 'On' }),
				lead(`When your balance drops under ${usd(a.threshold_usd)}, ${usd(a.refill_usd)} is added from Coinbase, up to ${usd(a.monthly_cap_usd)} a month.`),
				a.last_error ? el('p', { class: 'status err', role: 'alert', text: a.last_error }) : null,
				...(paused ? [] : form(a)),
				el(
					'div',
					{ class: 'ar-actions' },
					paused
						? el('button', { class: 'btn', type: 'button', disabled: state.busy, onclick: () => run(() => call('POST', { action: 'resume' })), text: 'Turn back on' })
						: null,
					el('button', { class: 'btn secondary', type: 'button', disabled: state.busy, onclick: () => run(() => call('DELETE')), text: 'Turn off' }),
				),
				history(a.charges),
			);
		}
		if (state.message) nodes.push(el('p', { class: `status ${state.message.kind}`, role: state.message.kind === 'err' ? 'alert' : 'status', text: state.message.text }));
		host.replaceChildren(...nodes.filter(Boolean));
	}

	async function load() {
		render();
		try {
			state.data = await call('GET');
			const back = new URL(window.location.href);
			if (back.searchParams.has('autorefill')) {
				back.searchParams.delete('autorefill');
				window.history.replaceState(null, '', back);
				const s = state.data.autorefill?.status;
				if (s === 'active') state.message = { text: 'Automatic refills are on.', kind: 'ok' };
				else if (s === 'pending_approval') state.message = { text: 'Coinbase has not confirmed your approval yet. This page updates when it does.', kind: 'work' };
			}
		} catch (err) {
			state.data = { autorefill: null };
			host.replaceChildren(
				title,
				el('p', { class: 'status err', role: 'alert', text: err?.message }),
				el('div', { class: 'ar-actions' }, el('button', { class: 'btn secondary', type: 'button', onclick: load, text: 'Try again' })),
			);
			return;
		}
		render();
	}

	load();
}
