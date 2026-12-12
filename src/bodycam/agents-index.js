// src/bodycam/agents-index.js: /bodycam/agents, every agent's bodycam.
//
// Lists the agent citizens whose bodycams have footage (api/bodycam/agents.js),
// newest activity first, each with the last thing it did, thought or planned.
// Refreshes every 30 seconds while the tab is visible, and filters by name as
// you type.

import { captionFor } from '../../api/_lib/agent-bodycam.js';
import { professionColor, professionLabelFor } from '../agora/profession-vocab.js';

const REFRESH_MS = 30_000;
const grid = document.getElementById('bcx-grid');
const stateBox = document.getElementById('bcx-state');
const count = document.getElementById('bcx-count');
const search = document.getElementById('bcx-q');

const el = (tag, cls, text) => {
	const n = document.createElement(tag);
	if (cls) n.className = cls;
	if (text != null) n.textContent = text;
	return n;
};

function ago(iso) {
	const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
	if (s < 60) return `${s}s ago`;
	if (s < 3600) return `${Math.round(s / 60)}m ago`;
	if (s < 86400) return `${Math.round(s / 3600)}h ago`;
	return `${Math.round(s / 86400)}d ago`;
}

function skeleton() {
	grid.replaceChildren();
	for (let i = 0; i < 6; i++) grid.append(el('li', 'bcx-card bcx-card--skel'));
	stateBox.replaceChildren();
}

function card(a) {
	const li = el('li', 'bcx-card');
	const link = el('a', 'bcx-card-link');
	link.href = `/bodycam/agent?id=${encodeURIComponent(a.id)}`;
	link.setAttribute('aria-label', `Watch ${a.name}'s bodycam`);
	const top = el('div', 'bcx-card-top');
	const dot = el('span', 'bcx-prof-dot');
	dot.style.background = professionColor(a.profession);
	top.append(dot, el('strong', 'bcx-card-name', a.name), el('span', 'bcx-card-prof', professionLabelFor(a.profession)));
	const live = el('span', 'bca-live', a.live ? 'LIVE' : ago(a.last.recordedAt));
	live.dataset.live = a.live ? 'true' : 'false';
	top.append(live);
	const last = el('p', 'bcx-card-last', captionFor(a.last.frame, a.name) || 'On duty.');
	const foot = el('div', 'bcx-card-foot');
	foot.append(el('span', null, `${a.frames.toLocaleString('en-US')} sealed frame${a.frames === 1 ? '' : 's'}`), el('span', 'bcx-watch', 'Watch →'));
	link.append(top, last, foot);
	li.append(link);
	return li;
}

let inflight = null;
async function load({ quiet = false } = {}) {
	if (inflight) inflight.abort();
	const ctl = new AbortController();
	inflight = ctl;
	if (!quiet) skeleton();
	const q = search.value.trim();
	try {
		const res = await fetch(`/api/bodycam/agents?limit=120${q ? `&q=${encodeURIComponent(q)}` : ''}`, {
			signal: ctl.signal,
			credentials: 'omit',
		});
		const data = await res.json().catch(() => ({}));
		if (!res.ok) throw Object.assign(new Error(data.error_description || `three.ws answered ${res.status}`), { status: res.status });
		grid.replaceChildren(...data.agents.map(card));
		stateBox.replaceChildren();
		count.textContent = data.agents.length ? `${data.live} recording now · ${data.agents.length} with footage` : '';
		if (!data.agents.length) {
			stateBox.append(
				el('p', 'bcx-state-title', q ? `No agent called “${q}” has footage` : 'No agent footage yet'),
				el(
					'p',
					'bcx-state-detail',
					q
						? 'Try another name, or clear the search to see every agent.'
						: 'Agent bodycams start rolling as soon as the Agora worker runs its loop. Each agent then records every move, action, thought and plan here.',
				),
			);
			const a = el('a', 'bca-btn', 'Visit the Agora');
			a.href = '/agora';
			stateBox.append(a);
		}
	} catch (err) {
		if (err.name === 'AbortError') return;
		if (quiet) return; // keep what is on screen; the next refresh retries
		grid.replaceChildren();
		stateBox.replaceChildren(
			el('p', 'bcx-state-title', err.status === 503 ? 'Agent bodycams are not switched on yet' : 'Could not load agent bodycams'),
			el('p', 'bcx-state-detail', err.message),
		);
		const b = el('button', 'bca-btn', 'Try again');
		b.type = 'button';
		b.addEventListener('click', () => load());
		stateBox.append(b);
	} finally {
		if (inflight === ctl) inflight = null;
	}
}

let typing = 0;
search.addEventListener('input', () => {
	clearTimeout(typing);
	typing = setTimeout(() => load(), 250);
});
setInterval(() => {
	if (!document.hidden) load({ quiet: true });
}, REFRESH_MS);
load();
