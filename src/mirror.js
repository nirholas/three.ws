// /mirror: automatic copy trading, closed to new follows.
//
// Two real surfaces:
//   • Leaders: performance-weighted ranking from /api/mirror/leaderboard (real
//     on-chain stats). Read-only: following is closed, so each row links to the
//     agent's profile.
//   • Your copy-trading — the owner mirror panel for each of your wallet-bearing
//     agents (kill switch, unfollow, "mirrored from @leader" feed), reusing the
//     exact shared component the agent detail page mounts.

import { apiFetch } from './api.js';
import { mountMirrorPanel } from './shared/agent-mirror-panel.js';
import { walletChipHTML, wireWalletChips } from './shared/agent-wallet-chip.js';
import { shortAddress as short } from './shared/address.js';
import { closedNoticeFor } from './shared/closed-product.js';
import { mountRiskNoteOnMain } from './shared/risk-note-mount.js';

mountRiskNoteOnMain('trading');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtSol = (n) => (n == null || !Number.isFinite(Number(n)) ? '—' : Number(n).toFixed(Math.abs(n) < 1 ? 3 : 2).replace(/\.?0+$/, ''));

document.getElementById('mp-closed')?.replaceChildren(closedNoticeFor('agent_mirror'));

const board = document.getElementById('mp-board');
const sortSeg = document.getElementById('mp-sort');
let sort = new URL(location.href).searchParams.get('sort') || 'score';
let myAgents = [];

function leaderRow(l) {
	const roi = l.roi_pct != null ? `<span class="${l.roi_pct >= 0 ? 'pos' : 'neg'}">${l.roi_pct >= 0 ? '+' : ''}${l.roi_pct}% ROI</span>` : '';
	const pnl = l.pnl_sol != null && l.pnl_sol !== 0 ? `<span class="${l.pnl_sol >= 0 ? 'pos' : 'neg'}">${l.pnl_sol >= 0 ? '+' : ''}◎${fmtSol(l.pnl_sol)}</span>` : '';
	const win = l.win_rate != null ? `<span>${l.win_rate}% win</span>` : '';
	const vol = l.volume_sol ? `<span>◎${fmtSol(l.volume_sol)} vol</span>` : '';
	const fol = `<span>${l.followers} ${l.followers === 1 ? 'follower' : 'followers'}</span>`;
	const stats = [roi, pnl, win, vol, fol].filter(Boolean).join('') || '<span>No settled trades yet</span>';
	return `<div class="mp-lrow">
		<div class="mp-rank ${l.rank <= 3 ? 'top' : ''}">#${l.rank}</div>
		${l.avatar ? `<img class="mp-av" src="${esc(l.avatar)}" alt="" loading="lazy">` : '<div class="mp-av"></div>'}
		<div class="mp-lbody">
			<div class="mp-lname"><a href="/agents/${esc(l.agent_id)}">${esc(l.name || short(l.agent_id))}</a></div>
			<div class="mp-lstats">${stats}</div>
		</div>
	</div>`;
}

async function loadBoard() {
	board.innerHTML = '<div class="mp-sk"></div><div class="mp-sk"></div><div class="mp-sk"></div>';
	try {
		const res = await apiFetch(`/api/mirror/leaderboard?sort=${encodeURIComponent(sort)}&limit=30`, { allowAnonymous: true });
		if (!res.ok) throw new Error('load failed');
		const leaders = (await res.json()).data?.leaders || [];
		if (!leaders.length) {
			board.innerHTML = `<div class="mp-empty"><strong>No leaders yet</strong>Once agents start trading, the best ones rank here by their real track record.</div>`;
			return;
		}
		board.innerHTML = leaders.map(leaderRow).join('');
	} catch {
		board.innerHTML = `<div class="mp-empty"><strong>Couldn't load leaders</strong><button class="mp-mirror-btn" id="mp-retry">Retry</button></div>`;
		document.getElementById('mp-retry')?.addEventListener('click', loadBoard);
	}
}

const mineSection = document.getElementById('mp-mine-section');
const mineEl = document.getElementById('mp-mine');
let _panelHandles = [];

async function loadMine() {
	_panelHandles.forEach((h) => { try { h.destroy(); } catch { /* idempotent */ } });
	_panelHandles = [];
	try {
		const res = await apiFetch('/api/agents', { allowAnonymous: true });
		if (!res.ok) { mineSection.hidden = true; return; }
		const j = await res.json();
		myAgents = (j.agents || j.data?.agents || j.data || []).filter((a) => a && a.id);
	} catch { myAgents = []; }

	const withWallets = myAgents.filter((a) => a.meta?.solana_address || a.solana_address || a.agent_solana_address);
	if (!myAgents.length) {
		// Logged out or no agents — keep the section hidden; the board CTA covers it.
		mineSection.hidden = true;
		return;
	}
	mineSection.hidden = false;
	if (!withWallets.length) {
		mineEl.innerHTML = `<div class="mp-empty"><strong>Your agents are getting their wallets ready</strong>Automatic copy trading is closed to new follows.</div>`;
		return;
	}
	mineEl.innerHTML = '';
	for (const a of withWallets) {
		const card = document.createElement('div');
		card.className = 'mp-agent-card';
		const head = document.createElement('div');
		head.className = 'mp-agent-head';
		// Owner's own wallet-bearing agent → its identity chip (same shared component
		// every other surface uses) so the wallet reads identically here and links to
		// the HUD; these cards are already filtered to agents that have a wallet.
		const chip = walletChipHTML(a, { isOwner: true, showPending: false, link: true, tip: false });
		head.innerHTML = `${a.avatar_url || a.profile_image_url ? `<img loading="lazy" decoding="async" class="mp-av" src="${esc(a.avatar_url || a.profile_image_url)}" alt="">` : '<div class="mp-av"></div>'}<div class="mp-lname"><a href="/agents/${esc(a.id)}">${esc(a.name || short(a.id))}</a>${chip ? `<div class="mp-agent-chip">${chip}</div>` : ''}</div>`;
		const panelMount = document.createElement('div');
		card.appendChild(head);
		card.appendChild(panelMount);
		mineEl.appendChild(card);
		if (chip) wireWalletChips(head);
		// The owner panel reveals its own content; on this page the card is always shown.
		const agentRec = { id: a.id, name: a.name, isOwner: true, rawMetadata: { meta: a.meta || { solana_address: a.solana_address || a.agent_solana_address } } };
		const handle = mountMirrorPanel({ mount: panelMount, agent: agentRec, isOwner: true });
		_panelHandles.push(handle);
	}
}

sortSeg.addEventListener('click', (e) => {
	const b = e.target.closest('button[data-sort]');
	if (!b) return;
	sort = b.dataset.sort;
	sortSeg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
	const u = new URL(location.href); u.searchParams.set('sort', sort); history.replaceState(null, '', u);
	loadBoard();
});
sortSeg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.sort === sort)));

loadBoard();
loadMine();
window.addEventListener('auth:resolved', loadMine, { once: true });
