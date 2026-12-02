// Wheel of Fortune, the in-world spinner UI for /play (Task 19/W09).
//
// Opened when the player reaches Fortune's Folly, the Mainland casino wheel
// (multiplayer/src/wheel-station.js renders the landmark + prompt; this module
// is lazy-imported on first interaction). The SERVER owns every outcome: this
// module renders the 20-segment wheel, requests a spin, and animates the wheel
// to land on exactly the segment the server rolled, it never decides a prize.
//
// Spins are free: one per account every 12h, with a live countdown. Paid spins
// are closed (paid_spins in api/_lib/closed-products.js, docs/closed-products.md):
// paying for a spin of a prize wheel is a game of chance. The modal shows the
// closed notice where the paid button used to be, and the world server refuses
// any paid request from an older client with reason product_closed.
//
// Loaded as its own lazy chunk (dynamic import on first wheel interaction) so it
// never weighs down the main /play bundle.

import './spin-wheel.css';
import { openModal, prefersReducedMotion } from './a11y.js';
import { t } from './i18n-play.js';
import { closedNoticeFor } from '../shared/closed-product.js';

const SEG_COLORS = {
	gold: { fill: '#f5c542', edge: '#caa033', text: '#3a2c00' },
	wood: { fill: '#8a5a32', edge: '#6e4626', text: '#fbe9d4' },
	stone: { fill: '#8b94a4', edge: '#6c7585', text: '#0d1420' },
	coal: { fill: '#39404e', edge: '#262b35', text: '#dfe6f2' },
};
// Alternating tint so adjacent same-kind wedges stay distinct on the wheel.
const ALT = 'rgba(0,0,0,0.10)';

function el(tag, props = {}, kids = []) {
	const n = document.createElement(tag);
	for (const [k, v] of Object.entries(props)) {
		if (k === 'class') n.className = v;
		else if (k === 'text') n.textContent = v;
		else if (k === 'html') n.innerHTML = v;
		else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
		else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
	}
	for (const kid of [].concat(kids)) if (kid != null && kid !== false) n.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
	return n;
}

const kindOf = (seg) => (seg.kind === 'gold' ? 'gold' : seg.item || 'stone');

/**
 * Open the Wheel of Fortune. Idempotent, a second call focuses the existing
 * modal. Returns a controller with `.close()`.
 * @param {{ net: object, onClose?: () => void }} opts
 */
export function openSpinWheel(opts) {
	if (_open) { _open.focus(); return _open; }
	_open = new SpinWheel(opts);
	return _open;
}
let _open = null;

class SpinWheel {
	constructor({ net, onClose }) {
		this.net = net;
		this.onClose = onClose;
		this.segments = null;
		this.info = null;
		this.phase = 'loading'; // loading | ready | spinning | result | error
		this.busy = false;
		this.rotation = 0; // current wheel rotation (radians)
		this._raf = null;
		this._countdownTimer = null;

		this._build();
		// The UI owns its own server subscriptions so the scene just opens/closes it.
		this._offs = [
			net.on('spinInfo', (m) => this._onInfo(m)),
			net.on('spinResult', (m) => this._onResult(m)),
			net.on('spinDenied', (m) => this._onDenied(m)),
		];
		net.spinInfo();
		this._drawWheel();
		// The documented `error` phase was previously unreachable: if `spinInfo`
		// never arrives (WS down, dropped packet) the modal sat on "Loading the
		// wheel…" forever with both buttons dead. Arm a timeout that turns that
		// dead end into a real, retryable error state.
		this._loadTimer = setTimeout(() => {
			if (this.phase === 'loading') this._loadFailed();
		}, 12_000);
	}

	// Loading never resolved, show an actionable error with a retry that re-asks
	// the server, instead of an indefinite spinner.
	_loadFailed() {
		this.phase = 'error';
		this._statusNode(el('span', {}, [
			"Couldn't reach the wheel. ",
			el('button', { class: 'kg-spin-retry', type: 'button', onclick: () => this._retryLoad() }, 'Try again'),
		]), 'err');
	}

	_retryLoad() {
		if (this._closed) return;
		this.phase = 'loading';
		this._status('Loading the wheel…', '');
		if (this._loadTimer) clearTimeout(this._loadTimer);
		this._loadTimer = setTimeout(() => { if (this.phase === 'loading') this._loadFailed(); }, 12_000);
		try { this.net.spinInfo(); } catch { this._loadFailed(); }
	}

	// ----------------------------------------------------------------- view
	_build() {
		this.overlay = el('div', { class: 'kg-spin-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('play.wheel_title', 'Wheel of Fortune'), 'data-i18n-attr': 'aria-label:play.wheel_title' });
		this.overlay.addEventListener('click', (e) => { if (e.target === this.overlay) this.close(); });

		this.canvas = el('canvas', { class: 'kg-spin-canvas', width: '640', height: '640' });
		this.pointer = el('div', { class: 'kg-spin-pointer', 'aria-hidden': 'true' });
		this.hub = el('div', { class: 'kg-spin-hub', 'aria-hidden': 'true', text: '★' });
		const wheelWrap = el('div', { class: 'kg-spin-wheelwrap' }, [this.canvas, this.pointer, this.hub]);

		this.resultLine = el('div', { class: 'kg-spin-result', 'aria-live': 'polite' });

		this.freeBtn = el('button', { class: 'kg-spin-btn kg-spin-free', type: 'button', 'data-i18n': 'play.wheel_free', onclick: () => this._free() }, 'Free spin');
		this.freeSub = el('div', { class: 'kg-spin-sub' });
		const freeBlock = el('div', { class: 'kg-spin-action' }, [this.freeBtn, this.freeSub]);

		// Paid spins are closed for everyone, so the notice shows on open instead of
		// a button that the server would only refuse.
		const closedBlock = el('div', { class: 'kg-spin-action kg-spin-closed' }, [closedNoticeFor('paid_spins')]);

		this.actions = el('div', { class: 'kg-spin-actions' }, [freeBlock, closedBlock]);

		this.status = el('div', { class: 'kg-spin-status' });
		this.gate = el('div', { class: 'kg-spin-gate', hidden: true });
		this.legend = el('div', { class: 'kg-spin-legend' });

		const close = el('button', { class: 'kg-spin-close', type: 'button', 'aria-label': t('play.close', 'Close'), 'data-i18n-attr': 'aria-label:play.close', onclick: () => this.close() }, '✕');
		const head = el('div', { class: 'kg-spin-head' }, [
			el('div', { class: 'kg-spin-title' }, [
				el('span', { text: 'Wheel of Fortune', 'data-i18n': 'play.wheel_title' }),
				el('span', { class: 'kg-spin-sub2', text: "Fortune's Folly · Mainland", 'data-i18n': 'play.wheel_sub' }),
			]),
			close,
		]);

		this.card = el('div', { class: 'kg-spin-card' }, [head, wheelWrap, this.resultLine, this.gate, this.actions, this.status, this.legend]);
		this.overlay.appendChild(this.card);
		document.body.appendChild(this.overlay);
		this._setBusy(true, 'Loading the wheel…');
		// The wheel is a modal: keep Tab inside it, hand Escape to the shared
		// overlay stack (so a wheel opened over another panel closes only itself),
		// and stop world hotkeys from driving the avatar behind the card.
		this.card.addEventListener('keydown', (e) => e.stopPropagation());
		this._releaseModal = openModal(this.card, { close: () => this.close(), initialFocus: close });
	}

	focus() { this.card?.classList.remove('kg-spin-flash'); requestAnimationFrame(() => this.card?.classList.add('kg-spin-flash')); }

	// ----------------------------------------------------------- server in
	_onInfo(m) {
		if (this._loadTimer) { clearTimeout(this._loadTimer); this._loadTimer = null; }
		this.info = m;
		this._infoAt = Date.now(); // anchor the local clock to the server's `now`
		this.segments = Array.isArray(m.segments) ? m.segments : [];
		this._renderLegend();
		this._drawWheel();
		if (this.phase === 'loading' || this.phase === 'error') { this.phase = 'ready'; this.busy = false; this._status('', ''); }
		this._sync();
		this._startCountdown();
	}

	_onResult(m) {
		// Land the wheel on the server's chosen segment, then reveal the prize.
		if (Number.isFinite(m.nextFreeSpinAt) && this.info) this.info.nextFreeSpinAt = m.nextFreeSpinAt;
		this._animateTo(m.index, () => this._reveal(m));
	}

	_onDenied(m) {
		if (m && Number.isFinite(m.nextFreeSpinAt) && this.info) this.info.nextFreeSpinAt = m.nextFreeSpinAt;
		if (m && Number.isFinite(m.avgLevel) && this.info) { this.info.avgLevel = m.avgLevel; this.info.eligible = m.avgLevel >= m.minLevel; }
		this.busy = false;
		this._stopSpin();
		this.phase = 'ready';
		this._status(this._denyText(m), 'err');
		this._sync();
	}

	_denyText(m) {
		// The gate is a server constant (spin-wheel.js MIN_AVG_LEVEL) that rides in on
		// every spinInfo/spinDenied. Never invent a number for it: a wrong minimum in
		// this copy sends players off to grind for a level they don't need.
		const min = m?.minLevel ?? this.info?.minLevel ?? null;
		switch (m?.reason) {
			case 'level': return min == null
				? `Your skills are still too low to spin. You're at ${m?.avgLevel ?? this.info?.avgLevel ?? 0}. Train them and come back.`
				: `You need an average skill level of ${min} to spin. You're at ${m?.avgLevel ?? this.info?.avgLevel ?? 0}. Train your skills and come back.`;
			case 'not_at_wheel': return 'Step up to the wheel to spin.';
			// The wheel can award wood, stone or coal, so it refuses to spin unless
			// there is room for all three. Otherwise a win lands as a few cash.
			case 'pack_full': return 'Your pack is too full for a prize. Sell or bank some of it at the general store, then spin.';
			case 'no_wheel': return 'There is no wheel in this realm.';
			case 'cooldown': return 'Your free spin isn’t ready yet.';
			// An older client asked for a paid spin. Paid spins are closed for good,
			// so there is nothing to retry: point at the free spin, which still works.
			case 'product_closed': return 'Paid spins are closed. Your free spin every 12 hours still works.';
			default: return 'The spin couldn’t be completed.';
		}
	}

	// --------------------------------------------------------------- spins
	_free() {
		if (this.busy || !this._levelOk()) return;
		const now = this.info?.now ?? Date.now();
		const next = this.info?.nextFreeSpinAt ?? 0;
		if (now < next) return; // not ready, button is disabled, but guard anyway
		this.busy = true;
		this.phase = 'spinning';
		this.resultLine.textContent = '';
		if (!this.net.spinFree()) {
			// The room socket is down: nothing went out, so nothing was spent.
			this.busy = false;
			this.phase = 'ready';
			this._status('Reconnecting to the world. Nothing was spent, try again in a moment.', 'err');
			this._sync();
			return;
		}
		this._status('Rolling…', '');
		this._sync();
		this._startSpin();
	}

	// --------------------------------------------------------------- result
	_reveal(m) {
		this.busy = false;
		this.phase = 'result';
		const seg = this.segments?.[m.index];
		const label = m.label || seg?.label || 'a prize';
		let line = `You won ${label}!`;
		// A prize that didn't fit was converted to cash server-side (grantSegment's
		// last-resort fallback). Say so: a silent conversion reads as a lost prize.
		if (m.lost > 0) {
			line += m.got > 0
				? ` Your pack only held ${m.got} of them, so the rest paid out as ${m.refunded} cash.`
				: ` Your pack was full, so it paid out as ${m.refunded} cash instead.`;
		}
		this.resultLine.textContent = line;
		this.resultLine.dataset.kind = seg ? kindOf(seg) : 'stone';
		this._status('Free spin used.', 'ok');
		this._startCountdown();
		this._sync();
	}

	// --------------------------------------------------------------- canvas
	_drawWheel() {
		const c = this.canvas;
		const ctx = c.getContext('2d');
		const W = c.width, R = W / 2, cx = R, cy = R, rad = R - 14;
		ctx.clearRect(0, 0, W, W);
		const segs = this.segments && this.segments.length ? this.segments : new Array(20).fill({ kind: 'item', item: 'stone', label: '' });
		const n = segs.length;
		const seg = (Math.PI * 2) / n;
		ctx.save();
		ctx.translate(cx, cy);
		ctx.rotate(this.rotation);
		for (let i = 0; i < n; i++) {
			const a0 = -Math.PI / 2 + (i - 0.5) * seg;
			const a1 = -Math.PI / 2 + (i + 0.5) * seg;
			const k = kindOf(segs[i]);
			const col = SEG_COLORS[k] || SEG_COLORS.stone;
			ctx.beginPath();
			ctx.moveTo(0, 0);
			ctx.arc(0, 0, rad, a0, a1);
			ctx.closePath();
			ctx.fillStyle = col.fill;
			ctx.fill();
			if (i % 2) { ctx.fillStyle = ALT; ctx.fill(); }
			ctx.lineWidth = 2; ctx.strokeStyle = col.edge; ctx.stroke();
			// Label: the amount, drawn along the wedge centre.
			const mid = -Math.PI / 2 + i * seg;
			ctx.save();
			ctx.rotate(mid);
			ctx.translate(rad * 0.66, 0);
			ctx.rotate(Math.PI / 2);
			ctx.fillStyle = col.text;
			ctx.font = '600 22px ui-sans-serif, system-ui, sans-serif';
			ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
			const amt = segs[i].kind === 'gold' ? String(segs[i].gold ?? '') : String(segs[i].qty ?? '');
			ctx.fillText(amt, 0, -8);
			ctx.font = '600 12px ui-sans-serif, system-ui, sans-serif';
			ctx.fillText((k === 'gold' ? 'GOLD' : k.toUpperCase()), 0, 12);
			ctx.restore();
		}
		ctx.restore();
		// Outer rim.
		ctx.beginPath(); ctx.arc(cx, cy, rad + 2, 0, Math.PI * 2);
		ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.stroke();
	}

	_startSpin() {
		this._stopSpin();
		// Reduced motion: no idle whirl while we wait. The status line and the
		// live result region already say a spin is in flight, so nothing is lost
		// except the part that makes people queasy.
		if (prefersReducedMotion()) return;
		this._spinVel = 0.45; // rad/frame while waiting for the server outcome
		const tick = () => {
			this.rotation = (this.rotation + this._spinVel) % (Math.PI * 2);
			this._drawWheel();
			this._raf = requestAnimationFrame(tick);
		};
		this._raf = requestAnimationFrame(tick);
	}

	_stopSpin() {
		if (this._raf) { cancelAnimationFrame(this._raf); this._raf = null; }
	}

	// Ease the wheel to a stop with segment `index` under the top pointer.
	_animateTo(index, done) {
		this._stopSpin();
		const n = this.segments?.length || 20;
		const seg = (Math.PI * 2) / n;
		const TAU = Math.PI * 2;
		const cur = ((this.rotation % TAU) + TAU) % TAU;
		// Target rotation (mod TAU) that puts segment `index` centre at the top.
		const targetMod = ((-index * seg) % TAU + TAU) % TAU;
		// Reduced motion: land on the server's segment immediately rather than
		// riding five full turns of flourish. The outcome is identical either way.
		if (prefersReducedMotion()) {
			this.rotation = targetMod;
			this._drawWheel();
			done && done();
			return;
		}
		const spins = 5; // full turns of flourish before landing
		const delta = spins * TAU + ((targetMod - cur + TAU) % TAU);
		const from = this.rotation;
		const dur = 4200;
		const t0 = performance.now();
		const ease = (t) => 1 - Math.pow(1 - t, 3); // cubic ease-out
		const step = (now) => {
			const t = Math.min(1, (now - t0) / dur);
			this.rotation = from + delta * ease(t);
			this._drawWheel();
			if (t < 1) { this._raf = requestAnimationFrame(step); }
			else { this._raf = null; this.rotation %= TAU; done && done(); }
		};
		this._raf = requestAnimationFrame(step);
	}

	// -------------------------------------------------------------- chrome
	_renderLegend() {
		if (!this.segments) return;
		const order = ['gold', 'wood', 'stone', 'coal'];
		const odds = {};
		for (const s of this.segments) {
			const k = kindOf(s);
			odds[k] = (odds[k] || 0) + (s.oddsPct || 0);
		}
		const labels = { gold: 'Gold', wood: 'Wood', stone: 'Stone', coal: 'Coal' };
		this.legend.replaceChildren(
			el('span', { class: 'kg-spin-legend-h', text: 'Odds' }),
			...order.filter((k) => odds[k] != null).map((k) =>
				el('span', { class: 'kg-spin-chip', 'data-kind': k }, [
					el('i', { class: 'kg-spin-dot', style: `background:${(SEG_COLORS[k] || SEG_COLORS.stone).fill}` }),
					`${labels[k]} ${Math.round(odds[k])}%`,
				])),
			// These chips group 20 equal wedges by prize kind. The per-wedge table is
			// published, read from the server's own paytable, so link straight to it
			// rather than making a player take the summary on trust.
			el('a', {
				class: 'kg-spin-paytable', href: '/play/economy#wheel', target: '_blank', rel: 'noopener',
				text: 'Full paytable ↗', title: 'Every wedge and its real odds, from the server’s own table',
			}),
		);
	}

	_startCountdown() {
		if (this._countdownTimer) clearInterval(this._countdownTimer);
		const update = () => this._syncFree();
		update();
		this._countdownTimer = setInterval(update, 1000);
	}

	_levelOk() { return !!this.info?.eligible; }

	_fmtCountdown(ms) {
		const s = Math.max(0, Math.ceil(ms / 1000));
		const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
		if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
		if (m > 0) return `${m}m ${String(sec).padStart(2, '0')}s`;
		return `${sec}s`;
	}

	// Free-spin button + countdown, recomputed every second against a local clock
	// anchored to the server's `now` so the countdown is accurate without polling.
	_syncFree() {
		if (!this.info) return;
		const drift = Date.now() - (this._infoAt || Date.now());
		const now = (this.info.now ?? Date.now()) + drift;
		const next = this.info.nextFreeSpinAt ?? 0;
		const ready = now >= next;
		if (this.busy || this.phase === 'spinning') {
			this.freeBtn.disabled = true;
			return;
		}
		if (!this._levelOk()) {
			this.freeBtn.disabled = true; this.freeBtn.textContent = 'Free spin';
			this.freeSub.textContent = '';
			return;
		}
		this.freeBtn.disabled = !ready || this.busy;
		this.freeBtn.textContent = ready ? 'Free spin' : `Free spin in ${this._fmtCountdown(next - now)}`;
		this.freeSub.textContent = ready ? 'Ready now · 1 per 12h' : `Next free spin in ${this._fmtCountdown(next - now)}`;
		this.freeSub.dataset.ready = ready ? '1' : '0';
	}

	// Reconcile the whole UI with the current phase + eligibility.
	_sync() {
		const lvlOk = this._levelOk();
		// The gate level is always the server's own MIN_AVG_LEVEL, carried on spinInfo.
		// The banner only renders once info has landed, so it never has to guess.
		const min = this.info?.minLevel;
		// Level gate banner, the designed "not eligible" state with a how-to.
		if (this.info && !lvlOk) {
			this.gate.hidden = false;
			this.gate.replaceChildren(
				el('div', { class: 'kg-spin-gate-h', text: 'Locked' }),
				el('div', { class: 'kg-spin-gate-b' }, [
					`Spinning needs an average skill level of ${min}. You're at ${this.info.avgLevel ?? 0}. `,
					'Chop, mine, fish, cook and fight to raise your skills, the wheel unlocks at level ' + min + '.',
				]),
			);
		} else {
			this.gate.hidden = true;
		}
		this._syncFree();
	}

	// Track the busy flag for real and reflect it on the spin button, which
	// disables through _sync. Optional text goes to the status line.
	_setBusy(on, text) {
		this.busy = !!on;
		if (text != null) this._status(text, '');
		this._sync();
	}
	_status(text, kind) {
		this.status.textContent = text || ''; this.status.dataset.kind = kind || '';
	}
	_statusNode(node, kind) {
		this.status.replaceChildren(node); this.status.dataset.kind = kind || '';
	}

	// ---------------------------------------------------------------- close
	close() {
		if (this._closed) return;
		this._teardown();
	}

	// Release timers, subscriptions and DOM.
	_teardown() {
		this._closed = true;
		this._stopSpin();
		if (this._countdownTimer) { clearInterval(this._countdownTimer); this._countdownTimer = null; }
		if (this._loadTimer) { clearTimeout(this._loadTimer); this._loadTimer = null; }
		for (const off of this._offs || []) { try { off(); } catch {} }
		this._offs = [];
		this._releaseModal?.();
		this.overlay?.remove();
		this.overlay = null;
		if (_open === this) _open = null;
		try { this.onClose?.(); } catch {}
	}
}
