// src/bodycam/bodycam-ui.js: the on-screen half of the bodycam, shared by the
// walk world and the site-wide recorder: the REC pill (elapsed, time left, a
// stop button) and the evidence sheet a finished recording opens in (preview,
// chain head, server receipts, video + manifest downloads, a link to verify).

import { formatElapsed, formatHudTimestamp } from './bodycam-core.js';

let stylesInjected = false;

function el(tag, cls, text) {
	const n = document.createElement(tag);
	if (cls) n.className = cls;
	if (text != null) n.textContent = text;
	return n;
}

export function downloadBlob(blob, filename) {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * The live REC pill. `onStop` runs when the person presses stop.
 * @returns {{ update(state:{elapsedMs:number, remainingMs:number}):void, setNote(text:string):void, destroy():void }}
 */
export function mountRecPill({ onStop, label = 'Bodycam', shortcut = '' }) {
	injectStyles();
	const pill = el('div', 'tws-bc-pill');
	pill.setAttribute('role', 'status');
	pill.setAttribute('aria-live', 'off');
	const dot = el('span', 'tws-bc-dot');
	dot.setAttribute('aria-hidden', 'true');
	const text = el('span', 'tws-bc-pill-text');
	const name = el('strong', null, `REC · ${label}`);
	const time = el('span', 'tws-bc-pill-time', '00:00:00');
	const note = el('span', 'tws-bc-pill-note');
	text.append(name, time, note);
	const stop = el('button', 'tws-bc-stop', 'Stop');
	stop.type = 'button';
	stop.setAttribute('aria-label', `Stop ${label.toLowerCase()} recording${shortcut ? ` (${shortcut})` : ''}`);
	stop.addEventListener('click', (e) => {
		e.stopPropagation();
		onStop();
	});
	pill.append(dot, text, stop);
	document.body.appendChild(pill);
	requestAnimationFrame(() => pill.classList.add('is-in'));
	return {
		update({ elapsedMs, remainingMs }) {
			time.textContent = formatElapsed(elapsedMs);
			time.title = `${formatElapsed(remainingMs)} left`;
		},
		setNote(t) {
			note.textContent = t ? ` · ${t}` : '';
		},
		destroy() {
			pill.remove();
		},
	};
}

/** The busy state between pressing stop and the sealed manifest. */
export function showSealing() {
	injectStyles();
	const n = el('div', 'tws-bc-sealing', 'Sealing footage…');
	n.setAttribute('role', 'status');
	document.body.appendChild(n);
	return () => n.remove();
}

/** Evidence sheet for a finished recording (BodycamResult from bodycam-recorder). */
export function openEvidenceSheet(result) {
	injectStyles();
	const { blob, manifest, filename, manifestFilename } = result;
	const url = URL.createObjectURL(blob);
	document.body.classList.add('tws-modal-open');

	const overlay = el('div', 'tws-bc-overlay');
	overlay.setAttribute('role', 'dialog');
	overlay.setAttribute('aria-modal', 'true');
	overlay.setAttribute('aria-labelledby', 'tws-bc-title');
	const card = el('div', 'tws-bc-card');

	const close = el('button', 'tws-bc-close');
	close.type = 'button';
	close.setAttribute('aria-label', 'Close');
	close.innerHTML = '&times;';

	const title = el('h2', 'tws-bc-title', 'Bodycam footage sealed');
	title.id = 'tws-bc-title';

	const video = document.createElement('video');
	video.className = 'tws-bc-preview';
	video.src = url;
	video.controls = true;
	video.playsInline = true;
	video.setAttribute('playsinline', '');

	const facts = el('dl', 'tws-bc-facts');
	const h = manifest.header;
	const addFact = (k, v, mono = false) => {
		facts.append(el('dt', null, k));
		const dd = el('dd', mono ? 'tws-bc-mono' : null, v);
		facts.append(dd);
		return dd;
	};
	addFact('Unit', h.unit);
	addFact('Started', formatHudTimestamp(h.startedAt));
	addFact('Length', formatElapsed(manifest.durationMs));
	addFact('Size', `${(manifest.bytes / 1_048_576).toFixed(1)} MB · ${manifest.chunks.length} sealed chunks`);
	addFact('Audio', h.audio ? 'Recorded' : 'Off (no microphone)');
	const headDd = addFact('Chain head', manifest.chainHead, true);
	headDd.title = 'SHA-256 over every byte of the video, in order';
	const lastAnchor = manifest.anchors[manifest.anchors.length - 1];
	addFact(
		'Server receipt',
		lastAnchor
			? `${manifest.anchors.length} receipt${manifest.anchors.length === 1 ? '' : 's'}, last at ${formatHudTimestamp(lastAnchor.receivedAt)}${lastAnchor.final ? ' (final)' : ''}`
			: 'None: three.ws was unreachable while recording, so only the file and manifest vouch for it',
	);

	const msg = el(
		'p',
		'tws-bc-msg',
		'Keep the video and its manifest together. Anyone can drop both on three.ws/bodycam to check that not a single byte was changed.',
	);

	const actions = el('div', 'tws-bc-actions');
	const btn = (label, variant, onClick) => {
		const b = el('button', `tws-bc-btn tws-bc-btn--${variant}`, label);
		b.type = 'button';
		b.addEventListener('click', onClick);
		return b;
	};
	const manifestBlob = new Blob([JSON.stringify(manifest, null, '\t')], { type: 'application/json' });
	actions.append(
		btn('Download video + manifest', 'primary', () => {
			downloadBlob(blob, filename);
			setTimeout(() => downloadBlob(manifestBlob, manifestFilename), 400);
		}),
		btn('Manifest only', 'ghost', () => downloadBlob(manifestBlob, manifestFilename)),
	);
	const verify = el('a', 'tws-bc-link', 'How verification works →');
	verify.href = '/bodycam#verify';
	verify.target = '_blank';
	verify.rel = 'noopener';

	card.append(close, title, video, facts, msg, actions, verify);
	overlay.append(card);
	document.body.appendChild(overlay);
	requestAnimationFrame(() => overlay.classList.add('is-open'));
	const prevFocus = document.activeElement;
	actions.firstChild.focus();

	function dismiss() {
		document.removeEventListener('keydown', onKey, true);
		overlay.remove();
		document.body.classList.remove('tws-modal-open');
		URL.revokeObjectURL(url);
		if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
	}
	function onKey(e) {
		if (e.key === 'Escape') {
			e.stopPropagation();
			dismiss();
		} else if (e.key === 'Tab') {
			const f = [...card.querySelectorAll('button, a[href], video')];
			const first = f[0];
			const last = f[f.length - 1];
			if (e.shiftKey && document.activeElement === first) {
				e.preventDefault();
				last.focus();
			} else if (!e.shiftKey && document.activeElement === last) {
				e.preventDefault();
				first.focus();
			}
		}
		// Keep the world's own key bindings from firing behind the sheet.
		e.stopPropagation();
	}
	document.addEventListener('keydown', onKey, true);
	close.addEventListener('click', dismiss);
	overlay.addEventListener('pointerdown', (e) => {
		if (e.target === overlay) dismiss();
	});
	return dismiss;
}

/** A small transient toast for errors and notices (no host status line needed). */
export function bodycamToast(text, { error = false } = {}) {
	injectStyles();
	const t = el('div', `tws-bc-toast${error ? ' is-error' : ''}`, text);
	t.setAttribute('role', error ? 'alert' : 'status');
	document.body.appendChild(t);
	requestAnimationFrame(() => t.classList.add('is-in'));
	setTimeout(() => {
		t.classList.remove('is-in');
		setTimeout(() => t.remove(), 250);
	}, 3600);
}

function injectStyles() {
	if (stylesInjected) return;
	stylesInjected = true;
	const s = document.createElement('style');
	s.dataset.twsBodycam = '';
	s.textContent = `
@keyframes tws-bc-blink { 0%,100% { opacity:1 } 50% { opacity:.25 } }
.tws-bc-pill {
	position:fixed; z-index:10001; top:calc(env(safe-area-inset-top,0px) + 14px); left:50%;
	transform:translate(-50%,-8px); opacity:0; transition:opacity .18s ease, transform .18s ease;
	display:flex; align-items:center; gap:10px; padding:6px 6px 6px 14px;
	background:rgba(12,12,14,.88); color:#fff; border:1px solid rgba(255,77,77,.55); border-radius:999px;
	font:600 13px/1 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
	box-shadow:0 8px 30px rgba(0,0,0,.45); backdrop-filter:blur(8px); -webkit-backdrop-filter:blur(8px);
}
.tws-bc-pill.is-in { opacity:1; transform:translate(-50%,0); }
.tws-bc-dot { width:10px; height:10px; border-radius:50%; background:#ff4d4d; box-shadow:0 0 10px #ff4d4d; animation:tws-bc-blink 1s infinite; }
.tws-bc-pill-text { display:flex; gap:8px; align-items:baseline; white-space:nowrap; }
.tws-bc-pill-text strong { letter-spacing:.04em; }
.tws-bc-pill-time { font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace; color:#ffd2d2; }
.tws-bc-pill-note { color:rgba(255,255,255,.6); font-weight:500; }
.tws-bc-stop {
	margin-left:4px; padding:7px 14px; border-radius:999px; border:1px solid rgba(255,255,255,.18);
	background:#ff4d4d; color:#fff; font-family: inherit; font-weight: 700; font-size: 12px; line-height: 1; letter-spacing:.03em; cursor:pointer;
	transition:background .15s ease, transform .1s ease;
}
.tws-bc-stop:hover { background:#ff6464; }
.tws-bc-stop:active { transform:translateY(1px); }
.tws-bc-stop:focus-visible { outline:2px solid #fff; outline-offset:2px; }
.tws-bc-sealing, .tws-bc-toast {
	position:fixed; z-index:10002; left:50%; bottom:calc(env(safe-area-inset-bottom,0px) + 28px); transform:translateX(-50%);
	padding:10px 16px; border-radius:12px; background:rgba(12,12,14,.92); color:#fff;
	border:1px solid rgba(255,255,255,.14); font:500 13px/1.35 ui-sans-serif,system-ui,sans-serif;
	box-shadow:0 8px 30px rgba(0,0,0,.45); max-width:min(92vw,520px); text-align:center;
}
.tws-bc-toast { opacity:0; transition:opacity .2s ease; }
.tws-bc-toast.is-in { opacity:1; }
.tws-bc-toast.is-error { border-color:rgba(255,77,77,.6); }
.tws-bc-overlay {
	position:fixed; inset:0; z-index:10003; display:flex; align-items:center; justify-content:center; padding:20px;
	background:rgba(0,0,0,.74); backdrop-filter:blur(8px); -webkit-backdrop-filter:blur(8px); opacity:0; transition:opacity .2s ease;
}
.tws-bc-overlay.is-open { opacity:1; }
.tws-bc-card {
	position:relative; width:min(560px,96vw); max-height:94vh; overflow:auto; padding:22px;
	background:#131316; color:#fff; border:1px solid rgba(255,255,255,.1); border-radius:18px;
	font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif; box-shadow:0 24px 80px rgba(0,0,0,.55);
}
.tws-bc-close {
	position:absolute; top:12px; right:14px; width:32px; height:32px; font-size:22px; line-height:1; cursor:pointer;
	color:rgba(255,255,255,.65); background:rgba(255,255,255,.06); border:1px solid rgba(255,255,255,.1); border-radius:8px;
	transition:color .15s ease, background .15s ease;
}
.tws-bc-close:hover { color:#fff; background:rgba(255,255,255,.12); }
.tws-bc-close:focus-visible { outline:2px solid #ff4d4d; outline-offset:2px; }
.tws-bc-title { margin:0 0 14px; font-size:18px; font-weight:650; letter-spacing:-.01em; padding-right:40px; }
.tws-bc-preview { display:block; width:100%; max-height:42vh; background:#000; border-radius:12px; border:1px solid rgba(255,255,255,.08); }
.tws-bc-facts { display:grid; grid-template-columns:max-content 1fr; gap:6px 14px; margin:16px 0 0; font-size:13px; }
.tws-bc-facts dt { color:rgba(255,255,255,.5); }
.tws-bc-facts dd { margin:0; color:rgba(255,255,255,.92); overflow-wrap:anywhere; }
.tws-bc-mono { font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace; font-size:12px; }
.tws-bc-msg { margin:16px 0; font-size:13px; line-height:1.5; color:rgba(255,255,255,.62); }
.tws-bc-actions { display:flex; flex-wrap:wrap; gap:10px; }
.tws-bc-btn {
	flex:1 1 auto; min-width:150px; padding:11px 14px; border-radius:11px; border:1px solid transparent; cursor:pointer;
	font-family: inherit; font-weight: 600; font-size: 14px; line-height: 1; transition:background .15s ease, transform .1s ease;
}
.tws-bc-btn:active { transform:translateY(1px); }
.tws-bc-btn:focus-visible { outline:2px solid #fff; outline-offset:2px; }
.tws-bc-btn--primary { background:#ff4d4d; color:#fff; }
.tws-bc-btn--primary:hover { background:#ff6464; }
.tws-bc-btn--ghost { background:rgba(255,255,255,.08); color:#fff; border-color:rgba(255,255,255,.14); }
.tws-bc-btn--ghost:hover { background:rgba(255,255,255,.14); }
.tws-bc-link { display:inline-block; margin-top:14px; font-size:13px; color:#ff9a9a; text-decoration:none; }
.tws-bc-link:hover { text-decoration:underline; }
.tws-bc-link:focus-visible { outline:2px solid #ff4d4d; outline-offset:2px; border-radius:4px; }
@media (prefers-reduced-motion: reduce) {
	.tws-bc-pill, .tws-bc-overlay, .tws-bc-toast { transition:none; }
	.tws-bc-dot { animation:none; }
}
`;
	document.head.appendChild(s);
}
