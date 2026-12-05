// /battle: the Backtest Battle. Every UTC day is one round; entries submitted
// today paper-trade a 1 SOL bankroll against live pump.fun bonding curves all
// day tomorrow, on public rules, ranked on a public board.
//
// Reads and writes:
//   GET    /api/battle?round=<live|next|YYYY-MM-DD>   board, round picker, my entries, rules
//   POST   /api/battle                                enter a Strategy Lab spec
//   GET    /api/battle/<id>                           one entry and its paper positions
//   DELETE /api/battle/<id>                           withdraw a queued entry
//   GET    /api/battle/clone?agent_id=<id>            preview a "clone the champ" translation
//   POST   /api/battle/clone                          enter that clone
//
// URL state: ?round=next|YYYY-MM-DD picks the board, ?entry=<id> opens one entry,
// ?clone=<agent id> opens the clone preview. Strategy Lab hands a spec over in
// sessionStorage (DRAFT_KEY) so a long JSON never rides in the URL.
// Nothing on this page can move a token.

import { apiFetch } from './api.js';
import { esc, fmtSol, fmtPct, tone, relTime, avatar, hydrateAvatars, toast, currentUser } from './syndicate-shared.js';

const DRAFT_KEY = 'three:battle-draft';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROUND_ID = /^\d{4}-\d{2}-\d{2}$/;
const LIVE_REFRESH_MS = 60_000;

// The starting point offered to someone who arrives with no Strategy Lab draft:
// a small new-launch sniper they are expected to edit. It is a template, not data.
const STARTER = {
	scan: { kind: 'newTokens', limit: 20 },
	filters: ['holders.total > 30', 'creator.rugCount == 0', 'holders.topHolderPct < 30'],
	entry: { side: 'buy', amountSol: 0.05 },
	exit: [
		{ if: 'position.pnlPct >= 80', do: { side: 'sell', percent: 100 } },
		{ if: 'position.pnlPct <= -35', do: { side: 'sell', percent: 100 } },
		{ if: 'position.ageSec >= 1800', do: { side: 'sell', percent: 100 } },
	],
	caps: { maxOpenPositions: 6 },
};

const PHASE = {
	open: { label: 'Taking entries', cls: '' },
	starting: { label: 'Starting', cls: 'official' },
	running: { label: 'Live', cls: 'good' },
	settling: { label: 'Settling', cls: 'official' },
	settled: { label: 'Settled', cls: '' },
};

const $ = (id) => document.getElementById(id);
const focusEl = $('bbFocus');
const roundEl = $('bbRound');
const boardEl = $('bbBoard');
const tabsEl = $('bbTabs');
const pastEl = $('bbPast');
const mineEl = $('bbMine');
const rulesEl = $('bbRules');
const form = $('bbForm');
const nameEl = $('bbName');
const specEl = $('bbSpec');
const formMsg = $('bbFormMsg');
const submitBtn = $('bbSubmit');

const params = new URLSearchParams(location.search);
let roundSel = params.get('round') === 'next' ? 'next' : ROUND_ID.test(params.get('round') || '') ? params.get('round') : 'live';
const entryId = UUID.test(params.get('entry') || '') ? params.get('entry') : null;
const cloneId = UUID.test(params.get('clone') || '') ? params.get('clone') : null;
const justCloned = params.get('cloned') === '1';

let board = null;
let loadSeq = 0;
let refreshTimer = null;

// ── plumbing ────────────────────────────────────────────────

class ApiError extends Error {
	constructor(message, status, body) {
		super(message);
		this.status = status;
		this.body = body;
	}
}

async function call(path, init = {}) {
	const res = await apiFetch(path, {
		// Every 401 is handled here (the form keeps its draft and sends the
		// person to sign in with a way back), so apiFetch must not redirect first.
		allowAnonymous: true,
		...init,
		headers: { accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers || {}) },
	});
	const body = await res.json().catch(() => ({}));
	if (!res.ok) {
		const fallback = res.status === 503
			? 'The battle board is not available right now. Retry in a moment.'
			: `The server answered ${res.status}.`;
		throw new ApiError(body?.error_description || body?.message || fallback, res.status, body);
	}
	return body;
}

const loginHref = (next) => `/login?next=${encodeURIComponent(next)}`;

function fmtUtcDay(id) {
	if (!ROUND_ID.test(id || '')) return id || '';
	return new Date(`${id}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function until(iso) {
	const ms = new Date(iso).getTime() - Date.now();
	if (!Number.isFinite(ms) || ms <= 0) return 'now';
	const m = Math.floor(ms / 60000);
	const h = Math.floor(m / 60);
	return h ? `${h}h ${m % 60}m` : `${Math.max(1, m)}m`;
}

function setUrl(next) {
	const q = new URLSearchParams();
	for (const [k, v] of Object.entries(next)) if (v) q.set(k, v);
	const s = q.toString();
	history.replaceState(null, '', `/battle${s ? `?${s}` : ''}`);
}

function stateHtml(title, body, actions = '') {
	return `<div class="sy-state"><h3>${esc(title)}</h3><p>${body}</p>${actions ? `<div class="sy-actions" style="justify-content:center">${actions}</div>` : ''}</div>`;
}

function errorList(errors) {
	if (!Array.isArray(errors) || !errors.length) return '';
	return `<ul>${errors.slice(0, 12).map((e) => `<li>${e.field ? `<code>${esc(e.field)}</code>: ` : ''}${esc(e.message || String(e))}</li>`).join('')}</ul>`;
}

function statusBadge(e) {
	if (e.status === 'queued') return '<span class="sy-badge">Queued</span>';
	if (e.status === 'running') return '<span class="sy-badge good">Trading</span>';
	if (e.status === 'settled') return '<span class="sy-badge">Final</span>';
	return `<span class="sy-badge">${esc(e.status)}</span>`;
}

// ── the round and the board ─────────────────────────────────

function renderRound(round, rules) {
	if (!round) {
		roundEl.innerHTML = stateHtml('No round here', 'That round does not exist. Pick today or tomorrow above.');
		return;
	}
	const ph = PHASE[round.phase] || PHASE.open;
	let clock;
	if (round.phase === 'open') clock = { dt: 'Starts in', dd: until(round.starts_at), small: 'at 00:00 UTC' };
	else if (round.phase === 'running' || round.phase === 'starting') clock = { dt: 'Ends in', dd: until(round.ends_at), small: 'at 24:00 UTC' };
	else if (round.phase === 'settling') clock = { dt: 'Window', dd: 'Closed', small: 'final ranks on the next tick' };
	else clock = { dt: 'Settled', dd: relTime(round.settled_at) || 'yes', small: 'ranks are final' };
	const tick = round.last_tick;
	const tickTile = round.last_tick_at
		? `<div class="sy-tile"><dt>Last tick</dt><dd>${esc(relTime(round.last_tick_at))}</dd><small>${tick ? `${Number(tick.entered || 0)} buys, ${Number(tick.exited || 0)} sells${Number(tick.errors || 0) ? `, ${Number(tick.errors)} data gaps` : ''}` : 'no trades that tick'}</small></div>`
		: `<div class="sy-tile"><dt>Last tick</dt><dd>None yet</dd><small>${round.phase === 'open' ? 'trading starts with the round' : 'the first tick is due within 2 minutes'}</small></div>`;
	roundEl.innerHTML = `
		<div class="bb-round-head">
			<div>
				<p class="sy-label" style="margin:0 0 4px">Round</p>
				<h2 class="bb-round-title">${esc(fmtUtcDay(round.id))} <span class="sy-faint">UTC</span></h2>
			</div>
			<span class="sy-badge ${ph.cls}">${esc(ph.label)}</span>
		</div>
		<dl class="sy-tiles">
			<div class="sy-tile"><dt>Entries</dt><dd>${Number(round.entry_count || 0)}</dd><small>of ${Number(rules?.max_entries_per_round || 0)} seats</small></div>
			<div class="sy-tile"><dt>${esc(clock.dt)}</dt><dd>${esc(clock.dd)}</dd><small>${esc(clock.small)}</small></div>
			<div class="sy-tile"><dt>Bankroll</dt><dd>${esc(String(rules?.bankroll_sol ?? 1))} SOL</dd><small>paper, same for everyone</small></div>
			${tickTile}
		</dl>`;
}

function rowHtml(e) {
	const queued = e.status === 'queued';
	const badges = [
		e.mine ? '<span class="sy-badge good">Yours</span>' : '',
		e.cloned_from ? `<span class="sy-badge official" title="Cloned from ${esc(e.cloned_from.name || 'a trader agent')}'s live strategy">Clone</span>` : '',
		queued ? statusBadge(e) : '',
	].join('');
	const meta = queued
		? `<span>by ${esc(e.owner.name)}</span><span>entered ${esc(relTime(e.created_at))}</span>`
		: `<span>by ${esc(e.owner.name)}</span><span>${e.trade_count} trades</span>${e.open_count ? `<span>${e.open_count} open</span>` : ''}${e.max_drawdown_pct ? `<span>${esc(fmtPct(-Math.abs(e.max_drawdown_pct), { sign: false }))} max drawdown</span>` : ''}`;
	const stats = queued
		? `<div class="sy-stat"><b>${esc(String(e.strategy?.entry?.amountSol ?? ''))} SOL</b><span>per trade</span></div><div class="sy-stat"><b>${(e.strategy?.filters || []).length}</b><span>filters</span></div><div class="sy-stat"><b>${(e.strategy?.exit || []).length}</b><span>exits</span></div>`
		: `<div class="sy-stat"><b class="${tone(e.roi_pct)}">${esc(fmtPct(e.roi_pct))}</b><span>return</span></div><div class="sy-stat"><b>${esc(fmtSol(e.equity_sol, { sign: false }))}</b><span>equity</span></div><div class="sy-stat"><b>${e.win_rate_pct == null ? 'n/a' : `${e.win_rate_pct}%`}</b><span>wins</span></div>`;
	return `<li><a class="sy-row bb-row${e.mine ? ' is-mine' : ''}" href="/battle?entry=${encodeURIComponent(e.id)}">
		<span class="sy-rank">${e.rank != null && !queued ? e.rank : '·'}</span>
		${avatar(e.owner.name, e.owner.avatar)}
		<div class="sy-row-main">
			<div class="sy-row-name">${esc(e.name)} ${badges}</div>
			<div class="sy-row-meta">${meta}</div>
		</div>
		<div class="sy-row-stats">${stats}</div>
	</a></li>`;
}

function renderBoard(data) {
	const { round, entries } = data;
	boardEl.setAttribute('aria-busy', 'false');
	if (!entries.length) {
		const enter = '<button type="button" class="sy-btn primary" data-act="focus-form">Enter a strategy</button>';
		let msg;
		if (round?.accepting_entries) msg = stateHtml(`No entries for ${fmtUtcDay(round.id)} yet`, 'Enter a strategy before 00:00 UTC and it trades this whole round on a 1 SOL paper bankroll. Clone a top trader from the Arena or a trader profile, or start from Strategy Lab.', `${enter}<a class="sy-btn" href="/play/arena">Find a trader to clone</a>`);
		else if (round?.phase === 'settled') msg = stateHtml('Nobody entered this round', 'There is nothing to rank for this day. Tomorrow\'s round is taking entries now.', enter);
		else msg = stateHtml('Nobody entered today\'s round', 'Entries for today closed at 00:00 UTC. Tomorrow\'s round is taking entries now: get yours in and it trades all day.', enter);
		boardEl.innerHTML = msg;
		return;
	}
	const note = round?.phase === 'running' || round?.phase === 'starting'
		? '<p class="sy-fine bb-board-note">Live ranks move every tick. Open positions are valued at the current curve price, less the sell fee.</p>'
		: round?.accepting_entries
			? '<p class="sy-fine bb-board-note">Queued entries are listed in the order they arrived. Ranks appear when the round starts.</p>'
			: '';
	boardEl.innerHTML = `${note}<ol class="sy-board">${entries.map(rowHtml).join('')}</ol>`;
	hydrateAvatars(boardEl);
}

function renderPicker(data) {
	for (const b of tabsEl.querySelectorAll('button')) {
		const want = b.dataset.round;
		const active = want === 'live' ? data.round?.id === data.live_round_id : want === 'next' ? data.round?.id === data.next_round_id : false;
		b.setAttribute('aria-pressed', String(active));
	}
	const past = (data.rounds || []).filter((r) => r.id < data.live_round_id);
	pastEl.hidden = !past.length;
	pastEl.innerHTML = `<option value="">Past rounds</option>${past.map((r) => `<option value="${esc(r.id)}"${r.id === data.round?.id ? ' selected' : ''}>${esc(fmtUtcDay(r.id))}${r.entry_count != null ? ` · ${r.entry_count} entries` : ''}</option>`).join('')}`;
}

function renderRules(rules) {
	if (!rules) return;
	rulesEl.innerHTML = `
		<li>One entry per person per round. Entries lock at 00:00 UTC when the round starts; until then you can replace or withdraw yours.</li>
		<li>Every entry trades the same ${esc(String(rules.bankroll_sol))} SOL paper bankroll against live pump.fun bonding curves, ${esc(String(rules.min_trade_sol))} to ${esc(String(rules.max_trade_sol))} SOL a trade, at most ${Number(rules.max_open_positions)} positions open, with a ${(Number(rules.fee_bps) / 100).toFixed(2)}% fee on every fill.</li>
		<li>Ranked by paper equity at the close of the UTC day. An entry that never traded ranks below every entry that did; ties go to the smaller max drawdown, then the earlier entry.</li>
		<li>Every entry's full strategy is public on its page, so a winning idea can be studied, cloned and beaten.</li>`;
}

function renderMine(data) {
	const mine = data.mine || [];
	if (!data.viewer?.signed_in || !mine.length) {
		mineEl.hidden = true;
		return;
	}
	mineEl.hidden = false;
	mineEl.innerHTML = `
		<h2 class="sy-h2">Your entries</h2>
		<ul class="bb-mine">${mine.map((e) => `
			<li>
				<a href="/battle?entry=${encodeURIComponent(e.id)}">
					<b>${esc(e.name)}</b>
					<span class="sy-faint">${esc(fmtUtcDay(e.round_id))} · ${e.status === 'queued' ? 'queued' : e.status === 'running' ? `rank ${e.rank ?? 'n/a'}, live` : `rank ${e.rank ?? 'n/a'}, final`}</span>
				</a>
				${e.status === 'queued'
					? `<button type="button" class="sy-btn sm danger" data-act="withdraw" data-id="${esc(e.id)}">Withdraw</button>`
					: `<b class="${tone(e.roi_pct)}">${esc(fmtPct(e.roi_pct))}</b>`}
			</li>`).join('')}
		</ul>`;
}

async function loadBoard({ quiet = false } = {}) {
	const seq = ++loadSeq;
	clearTimeout(refreshTimer);
	if (!quiet) {
		boardEl.setAttribute('aria-busy', 'true');
		boardEl.innerHTML = `<ol class="sy-board" aria-hidden="true">${'<li><div class="sy-skel" style="height:76px"></div></li>'.repeat(3)}</ol>`;
	}
	try {
		const q = roundSel === 'live' ? '' : `?round=${encodeURIComponent(roundSel)}`;
		const data = await call(`/api/battle${q}`);
		if (seq !== loadSeq) return;
		board = data;
		renderRound(data.round, data.rules);
		renderPicker(data);
		renderBoard(data);
		renderRules(data.rules);
		renderMine(data);
		updateFormState(data);
		if (data.round && ['running', 'starting', 'settling', 'open'].includes(data.round.phase)) {
			refreshTimer = setTimeout(() => loadBoard({ quiet: true }), LIVE_REFRESH_MS);
		}
	} catch (err) {
		if (seq !== loadSeq) return;
		boardEl.setAttribute('aria-busy', 'false');
		if (quiet && board) {
			toast(`Could not refresh the board: ${err.message}`);
			refreshTimer = setTimeout(() => loadBoard({ quiet: true }), LIVE_REFRESH_MS);
			return;
		}
		roundEl.innerHTML = '';
		boardEl.innerHTML = stateHtml('The board did not load', esc(err.message), '<button type="button" class="sy-btn primary" data-act="retry">Retry</button>');
	}
}

function selectRound(next) {
	roundSel = next || 'live';
	setUrl({ round: roundSel === 'live' ? '' : roundSel });
	loadBoard();
}

tabsEl.addEventListener('click', (ev) => {
	const b = ev.target.closest('button[data-round]');
	if (b) selectRound(b.dataset.round);
});
pastEl.addEventListener('change', () => selectRound(pastEl.value || 'live'));

// ── entering a strategy ─────────────────────────────────────

function readDraft() {
	try {
		const raw = sessionStorage.getItem(DRAFT_KEY);
		return raw ? JSON.parse(raw) : null;
	} catch {
		return null;
	}
}

function saveDraft() {
	try {
		sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ name: nameEl.value, specText: specEl.value }));
	} catch {
		// Storage can be full or disabled; the form still works, the draft just
		// will not survive a sign-in round trip.
	}
}

function clearDraft() {
	try {
		sessionStorage.removeItem(DRAFT_KEY);
	} catch {
		// Nothing to clear when storage is unavailable.
	}
}

function initForm() {
	const draft = readDraft();
	if (draft?.spec || draft?.specText) {
		specEl.value = draft.specText || JSON.stringify(draft.spec, null, 2);
		if (draft.name) nameEl.value = draft.name;
		if (draft.from === 'strategy-lab') {
			formMsg.innerHTML = '<p class="sy-note">Loaded the strategy you were editing in Strategy Lab. Name it and enter.</p>';
			requestAnimationFrame(() => $('bbEnter').scrollIntoView({ behavior: 'smooth', block: 'start' }));
		}
	} else {
		specEl.value = JSON.stringify(STARTER, null, 2);
	}
	nameEl.addEventListener('input', saveDraft);
	specEl.addEventListener('input', saveDraft);
}

function updateFormState(data) {
	const title = $('bbEnterTitle');
	if (data?.next_round_id) title.textContent = `Enter the ${fmtUtcDay(data.next_round_id)} round`;
}

function parseSpec() {
	try {
		const spec = JSON.parse(specEl.value);
		if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error('The strategy must be a JSON object.');
		return { spec };
	} catch (err) {
		return { error: `The strategy is not valid JSON: ${err.message}` };
	}
}

async function submitEntry({ replace = false } = {}) {
	const { spec, error } = parseSpec();
	if (error) {
		formMsg.innerHTML = `<div class="sy-err">${esc(error)}</div>`;
		specEl.focus();
		return;
	}
	const name = nameEl.value.trim();
	if (!name) {
		formMsg.innerHTML = '<div class="sy-err">Give your entry a name.</div>';
		nameEl.focus();
		return;
	}
	saveDraft();
	submitBtn.disabled = true;
	submitBtn.setAttribute('aria-busy', 'true');
	formMsg.innerHTML = '';
	try {
		const out = await call('/api/battle', { method: 'POST', body: JSON.stringify({ name, strategy: spec, replace }) });
		clearDraft();
		const adj = out.adjustments?.length
			? `<p class="sy-fine" style="margin-top:8px">Fitted to the battle rules:</p><ul class="bb-adj">${out.adjustments.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>`
			: '';
		formMsg.innerHTML = `<div class="sy-note"><b>${out.replaced ? 'Entry replaced.' : 'You are in.'}</b> "${esc(out.entry.name)}" trades the ${esc(fmtUtcDay(out.round_id))} round. <a href="/battle?entry=${encodeURIComponent(out.entry.id)}">Open your entry</a>${adj}</div>`;
		toast(out.replaced ? 'Entry replaced' : 'Entered into the battle');
		roundSel = 'next';
		setUrl({ round: 'next' });
		loadBoard();
	} catch (err) {
		if (err.status === 401) {
			saveDraft();
			location.assign(loginHref('/battle'));
			return;
		}
		if (err.status === 409 && err.body?.error === 'already_entered') {
			formMsg.innerHTML = `<div class="sy-err">You already have an entry in this round. <a href="/battle?entry=${encodeURIComponent(err.body.entry_id || '')}">See it</a>, or replace it with this strategy.
				<div class="sy-actions" style="margin-top:10px"><button type="button" class="sy-btn sm primary" data-act="replace-entry">Replace my entry</button></div></div>`;
		} else {
			formMsg.innerHTML = `<div class="sy-err">${esc(err.message)}${errorList(err.body?.errors)}</div>`;
		}
	} finally {
		submitBtn.disabled = false;
		submitBtn.removeAttribute('aria-busy');
	}
}

form.addEventListener('submit', (ev) => {
	ev.preventDefault();
	submitEntry();
});

async function withdraw(id, btn) {
	if (!window.confirm('Withdraw this entry? You can enter again until the round starts.')) return;
	btn.disabled = true;
	try {
		await call(`/api/battle/${encodeURIComponent(id)}`, { method: 'DELETE' });
		toast('Entry withdrawn');
		if (entryId === id) {
			location.assign('/battle?round=next');
			return;
		}
		loadBoard();
	} catch (err) {
		btn.disabled = false;
		toast(err.message);
	}
}

// ── one entry ───────────────────────────────────────────────

function positionsHtml(entry, round, positions) {
	if (!positions.length) {
		let body;
		if (entry.status === 'queued') body = `Trading starts at 00:00 UTC on ${esc(fmtUtcDay(entry.round_id))}. Positions appear here as soon as this strategy buys.`;
		else if (entry.status === 'running') body = 'No coin has passed this strategy\'s filters yet. Positions appear here the moment one does.';
		else body = 'This strategy never found a coin that passed its filters during the round.';
		return stateHtml('No positions yet', body);
	}
	const rows = positions.map((p) => `
		<tr>
			<td><a href="https://pump.fun/coin/${encodeURIComponent(p.mint)}" target="_blank" rel="noopener">${esc(p.symbol || `${p.mint.slice(0, 4)}…${p.mint.slice(-4)}`)}</a></td>
			<td>${p.status === 'open' ? '<span class="sy-badge good">Open</span>' : `<span class="sy-badge">${esc(p.exit_reason || 'Closed')}</span>`}</td>
			<td class="num">${esc(fmtSol(p.cost_sol, { sign: false }))}</td>
			<td class="num">${p.value_sol == null ? 'n/a' : esc(fmtSol(p.value_sol, { sign: false }))}</td>
			<td class="num ${tone(p.pnl_sol)}">${p.pnl_sol == null ? 'n/a' : `${esc(fmtSol(p.pnl_sol))} <small>${esc(fmtPct(p.pnl_pct))}</small>`}</td>
			<td class="num sy-faint">${esc(relTime(p.opened_at))}</td>
		</tr>`).join('');
	return `<div class="bb-table-wrap"><table class="bb-table">
		<caption class="sr-only">Paper positions of ${esc(entry.name)}</caption>
		<thead><tr><th scope="col">Coin</th><th scope="col">State</th><th scope="col" class="num">Cost</th><th scope="col" class="num">Value</th><th scope="col" class="num">P&amp;L</th><th scope="col" class="num">Opened</th></tr></thead>
		<tbody>${rows}</tbody>
	</table></div>${round?.phase === 'running' ? '<p class="sy-fine" style="margin-top:8px">Open positions are valued at the latest curve price, less the sell fee.</p>' : ''}`;
}

function translationHtml(t) {
	if (!t) return '';
	const carried = t.carried?.length
		? `<h4 class="bb-h4">Carried over</h4><ul class="bb-xlate">${t.carried.map((c) => `<li><b>${esc(c.knob)}</b><span>${esc(c.as)}</span></li>`).join('')}</ul>`
		: '<p class="sy-fine">None of this trader\'s filters have a paper equivalent, so the clone keeps only the battle defaults.</p>';
	const skipped = t.skipped?.length
		? `<h4 class="bb-h4">Not carried over</h4><ul class="bb-xlate is-skipped">${t.skipped.map((s) => `<li><b>${esc(s.knob)}</b><span>${esc(s.why)}</span></li>`).join('')}</ul>`
		: '';
	return `${carried}${skipped}`;
}

async function renderEntry(id) {
	focusEl.innerHTML = `<section class="sy-panel bb-focus" aria-busy="true"><div class="sy-skel" style="height:40px"></div><div class="sy-skel" style="height:96px;margin-top:12px"></div><div class="sy-skel" style="height:180px;margin-top:12px"></div></section>`;
	try {
		const data = await call(`/api/battle/${encodeURIComponent(id)}`);
		const { entry, round, positions } = data;
		const running = entry.status === 'running';
		const rank = entry.rank != null && entry.status !== 'queued'
			? `<span class="sy-badge ${running ? 'good' : ''}">Rank ${entry.rank}${running ? ' live' : ''}</span>`
			: statusBadge(entry);
		const credit = entry.cloned_from
			? `<p class="bb-credit">Cloned from <a href="${esc(entry.cloned_from.url)}">${esc(entry.cloned_from.name || 'a trader agent')}</a>'s live strategy, translated to paper rules.</p>`
			: '';
		const owner = entry.owner.profile
			? `<a href="${esc(entry.owner.profile)}">${esc(entry.owner.name)}</a>`
			: esc(entry.owner.name);
		focusEl.innerHTML = `
			<section class="sy-panel bb-focus" aria-labelledby="bbEntryTitle">
				<p class="bb-back"><a href="/battle${entry.status === 'queued' ? '?round=next' : ROUND_ID.test(entry.round_id) ? `?round=${esc(entry.round_id)}` : ''}">Back to the board</a></p>
				<div class="bb-focus-head">
					${avatar(entry.owner.name, entry.owner.avatar, 'sy-ava bb-ava-lg')}
					<div>
						<h2 id="bbEntryTitle" class="bb-focus-title">${esc(entry.name)}</h2>
						<p class="sy-faint" style="margin:4px 0 0">by ${owner} · ${esc(fmtUtcDay(entry.round_id))} round</p>
					</div>
					<div class="bb-focus-badges">${rank}${entry.mine ? '<span class="sy-badge good">Yours</span>' : ''}</div>
				</div>
				${credit}
				<div id="bbXlate"></div>
				<dl class="sy-tiles" style="margin-top:14px">
					<div class="sy-tile"><dt>Return</dt><dd class="${tone(entry.roi_pct)}">${esc(fmtPct(entry.roi_pct))}</dd><small>on ${esc(String(entry.bankroll_sol))} SOL paper</small></div>
					<div class="sy-tile"><dt>Equity</dt><dd>${esc(fmtSol(entry.equity_sol, { sign: false }))}</dd><small>${esc(fmtSol(entry.cash_sol, { sign: false }))} in cash</small></div>
					<div class="sy-tile"><dt>Realized</dt><dd class="${tone(entry.realized_pnl_sol)}">${esc(fmtSol(entry.realized_pnl_sol))}</dd><small>${esc(fmtSol(entry.fees_sol, { sign: false }))} in fees</small></div>
					<div class="sy-tile"><dt>Trades</dt><dd>${entry.trade_count}</dd><small>${entry.closed_count} closed${entry.win_rate_pct != null ? `, ${entry.win_rate_pct}% wins` : ''}</small></div>
					<div class="sy-tile"><dt>Max drawdown</dt><dd>${esc(fmtPct(entry.max_drawdown_pct, { sign: false }))}</dd><small>from peak equity</small></div>
				</dl>
				<div class="sy-actions" style="margin-top:14px">
					${entry.mine && entry.status === 'queued' ? `<button type="button" class="sy-btn danger" data-act="withdraw" data-id="${esc(entry.id)}">Withdraw</button>` : ''}
					<button type="button" class="sy-btn" data-act="use-strategy">Start my entry from this strategy</button>
					<button type="button" class="sy-btn" data-act="copy-strategy">Copy strategy JSON</button>
				</div>
				<details class="bb-strategy">
					<summary>The strategy it plays (as the battle runs it)</summary>
					<pre><code>${esc(JSON.stringify(entry.strategy, null, 2))}</code></pre>
				</details>
				<h3 class="sy-h2" style="margin-top:20px">Paper positions</h3>
				${positionsHtml(entry, round, positions)}
			</section>`;
		focusEl.querySelector('[data-act="use-strategy"]').addEventListener('click', () => {
			specEl.value = JSON.stringify(entry.strategy, null, 2);
			nameEl.value = '';
			saveDraft();
			formMsg.innerHTML = `<p class="sy-note">Loaded "${esc(entry.name)}". Tweak it, name it and enter.</p>`;
			$('bbEnter').scrollIntoView({ behavior: 'smooth', block: 'start' });
			nameEl.focus({ preventScroll: true });
		});
		focusEl.querySelector('[data-act="copy-strategy"]').addEventListener('click', async () => {
			try {
				await navigator.clipboard.writeText(JSON.stringify(entry.strategy, null, 2));
				toast('Strategy JSON copied');
			} catch {
				toast('Copy failed: select the JSON under "The strategy it plays" instead');
			}
		});
		hydrateAvatars(focusEl);
		if (justCloned && entry.cloned_from) {
			const t = await call(`/api/battle/clone?agent_id=${encodeURIComponent(entry.cloned_from.agent_id)}`).catch(() => null);
			const box = $('bbXlate');
			if (t && box) box.innerHTML = `<div class="sy-note bb-xlate-box"><b>Cloned.</b> It trades the ${esc(fmtUtcDay(entry.round_id))} round on paper. Here is what came across from the trader's live strategy:${translationHtml(t)}</div>`;
		}
		if (running) setTimeout(() => renderEntry(id), LIVE_REFRESH_MS);
	} catch (err) {
		focusEl.innerHTML = `<section class="bb-focus">${stateHtml(err.status === 404 ? 'No such entry' : 'This entry did not load', err.status === 404 ? 'It may have been withdrawn before its round started.' : esc(err.message), `<a class="sy-btn" href="/battle">Back to the board</a>${err.status === 404 ? '' : '<button type="button" class="sy-btn primary" data-act="retry-entry">Retry</button>'}`)}</section>`;
	}
}

// ── clone the champ: preview and confirm ────────────────────

async function renderClone(agentId) {
	focusEl.innerHTML = `<section class="sy-panel bb-focus" aria-busy="true"><div class="sy-skel" style="height:56px"></div><div class="sy-skel" style="height:160px;margin-top:12px"></div></section>`;
	let t;
	try {
		t = await call(`/api/battle/clone?agent_id=${encodeURIComponent(agentId)}`);
	} catch (err) {
		focusEl.innerHTML = `<section class="bb-focus">${stateHtml(err.status === 404 ? 'This trader cannot be cloned' : 'The clone preview did not load', esc(err.message), `<a class="sy-btn" href="/play/arena">Find another trader</a>${err.status === 404 ? '' : '<button type="button" class="sy-btn primary" data-act="retry-clone">Retry</button>'}`)}</section>`;
		return;
	}
	const user = await currentUser();
	const blocked = t.errors?.length > 0;
	const adj = t.adjustments?.length
		? `<p class="sy-fine" style="margin-top:10px">Fitted to the battle rules: ${t.adjustments.map(esc).join('; ')}.</p>`
		: '';
	const action = blocked
		? `<div class="sy-err">This translation does not pass the battle's checks, so it cannot be entered:${errorList(t.errors)}</div>`
		: user
			? `<form id="bbCloneForm" class="bb-clone-form">
				<div class="sy-field">
					<label class="sy-label" for="bbCloneName">Entry name</label>
					<input id="bbCloneName" class="sy-input" maxlength="60" value="${esc(t.default_name)}" />
				</div>
				<div id="bbCloneMsg" aria-live="polite"></div>
				<div class="sy-actions"><button type="submit" class="sy-btn primary" id="bbCloneGo">Clone into the ${esc(fmtUtcDay(t.round_id))} round</button></div>
			</form>`
			: `<div class="sy-actions"><a class="sy-btn primary" href="${esc(loginHref(`/battle?clone=${agentId}`))}">Sign in to clone</a></div>`;
	focusEl.innerHTML = `
		<section class="sy-panel bb-focus" aria-labelledby="bbCloneTitle">
			<p class="bb-back"><a href="/battle">Back to the board</a></p>
			<div class="bb-focus-head">
				${avatar(t.agent.name, t.agent.image, 'sy-ava bb-ava-lg')}
				<div>
					<p class="sy-label" style="margin:0 0 4px">Clone the champ</p>
					<h2 id="bbCloneTitle" class="bb-focus-title">${esc(t.agent.name)}</h2>
					<p class="sy-faint" style="margin:4px 0 0"><a href="${esc(t.agent.url)}">Full track record</a></p>
				</div>
			</div>
			<p class="bb-credit">The clone plays this trader's live rules on paper in the ${esc(fmtUtcDay(t.round_id))} round. Only the rules the paper engine can replay come across; everything else is listed below so the result is never mistaken for the trader's full edge.</p>
			${translationHtml(t)}
			${adj}
			${action}
		</section>`;
	hydrateAvatars(focusEl);
	const cform = $('bbCloneForm');
	if (cform) cform.addEventListener('submit', (ev) => {
		ev.preventDefault();
		submitClone(agentId, { replace: false });
	});
}

async function submitClone(agentId, { replace }) {
	const btn = $('bbCloneGo');
	const msg = $('bbCloneMsg');
	const name = $('bbCloneName')?.value.trim();
	btn.disabled = true;
	btn.setAttribute('aria-busy', 'true');
	msg.innerHTML = '';
	try {
		const out = await call('/api/battle/clone', { method: 'POST', body: JSON.stringify({ agent_id: agentId, name, replace }) });
		location.assign(`/battle?entry=${encodeURIComponent(out.entry.id)}&cloned=1`);
	} catch (err) {
		btn.disabled = false;
		btn.removeAttribute('aria-busy');
		if (err.status === 401) {
			location.assign(loginHref(`/battle?clone=${agentId}`));
			return;
		}
		if (err.status === 409 && err.body?.error === 'already_entered') {
			msg.innerHTML = `<div class="sy-err">You already have an entry in this round. <a href="/battle?entry=${encodeURIComponent(err.body.entry_id || '')}">See it</a>, or replace it with this clone.
				<div class="sy-actions" style="margin-top:10px"><button type="button" class="sy-btn sm primary" data-act="replace-clone">Replace my entry with this clone</button></div></div>`;
			msg.querySelector('[data-act="replace-clone"]').addEventListener('click', () => submitClone(agentId, { replace: true }));
			return;
		}
		msg.innerHTML = `<div class="sy-err">${esc(err.message)}${errorList(err.body?.errors)}</div>`;
	}
}

// ── delegated actions ───────────────────────────────────────

document.addEventListener('click', (ev) => {
	const el = ev.target.closest('[data-act]');
	if (!el) return;
	const act = el.dataset.act;
	if (act === 'retry') loadBoard();
	else if (act === 'retry-entry' && entryId) renderEntry(entryId);
	else if (act === 'retry-clone' && cloneId) renderClone(cloneId);
	else if (act === 'withdraw') withdraw(el.dataset.id, el);
	else if (act === 'replace-entry') submitEntry({ replace: true });
	else if (act === 'focus-form') {
		$('bbEnter').scrollIntoView({ behavior: 'smooth', block: 'start' });
		nameEl.focus({ preventScroll: true });
	}
});

initForm();
loadBoard();
if (entryId) renderEntry(entryId);
else if (cloneId) renderClone(cloneId);
