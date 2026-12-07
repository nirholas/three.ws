// Forge "See it in your space": bridge the result to phone AR.
//
// Every route goes through /ar/view (src/ar-view.js), the one page that works
// on the phones people have: a tap-to-launch button for Android (Chrome
// blocks an intent:// reached any other way), an on-device, floor-grounded
// USDZ for iPhone Quick Look, and designed notices for in-app browsers.
//   - on a desktop, the panel shows a QR code of that page; scan it and the
//     phone opens the model cold, one tap from AR.
//   - on a phone, the panel links straight to it.
// The page's own viewer is never asked to launch AR: it shows the meshopt
// display copy, which Google's Scene Viewer cannot decode.
//
// The model URL is picked by resolveArSource (src/ar-links.js): the
// Download link first, then the viewer's source, skipping in-memory blob:
// copies a phone could never fetch and swapping a .web.glb for its full .glb.

import { Modal } from './shared/modal.js';
import { renderQRToSVG } from './erc8004/qr.js';
import { beaconShareEvent } from './shared/share-beacon.js';
import { SITE_ORIGIN, arNotice, arViewUrl, detectArDevice, resolveArSource } from './ar-links.js';

const STYLE_ID = 'tws-forge-ar-styles';

function esc(s) {
	return String(s ?? '').replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
	);
}

// A phone has to reach the link, so a local dev origin hands off to the live
// site; any other https origin (production, staging) links to itself.
function linkOrigin() {
	if (typeof location === 'undefined') return SITE_ORIGIN;
	const local = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname);
	return location.protocol === 'https:' && !local ? location.origin : SITE_ORIGIN;
}

function isTouch() {
	return typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
}

function ensureStyles() {
	if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
	const el = document.createElement('style');
	el.id = STYLE_ID;
	el.textContent = CSS;
	(document.head || document.documentElement).appendChild(el);
}

function qrMarkup(url) {
	try {
		const svg = renderQRToSVG(url, {
			scale: 6,
			margin: 2,
			dark: '#0b0b0b',
			light: '#ffffff',
		});
		return `<div class="tws-ar-qr" role="img" aria-label="QR code that opens this model in AR on your phone">${svg}</div>`;
	} catch {
		// Payload too large for the encoder: degrade to link-only, never a broken QR.
		return '';
	}
}

const cubeIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2 3 7v10l9 5 9-5V7l-9-5Z"/><path d="m3 7 9 5 9-5"/><path d="M12 12v10"/></svg>`;

function studioLink(glbUrl, title) {
	const u = `/ar/studio?src=${encodeURIComponent(glbUrl)}`;
	return title ? `${u}&title=${encodeURIComponent(title.slice(0, 80))}` : u;
}

function noticeHtml(notice) {
	if (!notice) return '';
	return `<div class="tws-ar-notice" data-kind="${esc(notice.kind)}" role="status">
		<p class="tws-ar-notice-title">${esc(notice.title)}</p>
		<p class="tws-ar-notice-body">${esc(notice.body)}</p>
	</div>`;
}

function localOnlyHtml() {
	return `
		<div class="tws-ar">
			${noticeHtml({
				kind: 'local',
				title: 'Save this version to view it in AR',
				body: 'Your edits live only in this browser tab, so a phone cannot open them yet. Download the GLB, or open the model from its share link, then try again.',
			})}
		</div>
	`;
}

function bodyHtml({ glbUrl, title, touch, device, editedLocally }) {
	const qrUrl = arViewUrl(glbUrl, { origin: linkOrigin() });
	const link = esc(arViewUrl(glbUrl, { title, origin: linkOrigin() }));
	const nameHtml = title ? `<p class="tws-ar-name">${esc(title)}</p>` : '';
	const studio = `<a class="tws-ar-link" href="${esc(studioLink(glbUrl, title))}">Arrange several models together in the AR Studio ↗</a>`;
	const edited = editedLocally
		? `<p class="tws-ar-hint tws-ar-hint--warn">AR opens the saved model. Edits you made in this tab are not included until you save them.</p>`
		: '';
	const inApp = device.inApp ? noticeHtml(arNotice(device)) : '';

	if (touch && device.os !== 'desktop') {
		const qr = qrMarkup(qrUrl);
		const qrSecondary = qr
			? `<details class="tws-ar-more">
					<summary>Show a code to scan from another phone</summary>
					${qr}
				</details>`
			: '';
		return `
			<div class="tws-ar">
				${nameHtml}
				${inApp}
				<p class="tws-ar-hint">Place this model in your room: point your camera at the floor and drop it in.</p>
				${edited}
				<a class="tws-ar-cta" href="${link}">${cubeIcon}<span>View in your space</span></a>
				${studio}
				${qrSecondary}
			</div>
		`;
	}

	// Desktop: the QR code is the bridge to the phone.
	return `
		<div class="tws-ar">
			${nameHtml}
			${qrMarkup(qrUrl)}
			<p class="tws-ar-hint">Scan with your phone camera. It opens this model ready to place in your room, on iPhone and Android.</p>
			${edited}
			<a class="tws-ar-cta" href="${link}" target="_blank" rel="noopener">${cubeIcon}<span>Open the AR page</span></a>
			${studio}
		</div>
	`;
}

/**
 * @param {{ glbUrl?: string, candidates?: string[], title?: string }} opts
 *   candidates are tried in order (see resolveArSource); glbUrl is a single
 *   candidate for callers that already hold a public URL.
 */
export function showARPanel({ glbUrl, candidates, title } = {}, triggerEl = null) {
	ensureStyles();
	const list = candidates?.length ? candidates : [glbUrl];
	const picked = resolveArSource(list, typeof location !== 'undefined' ? location.origin : SITE_ORIGIN);
	if (!picked.url && picked.reason !== 'local') return null;
	const device = detectArDevice({
		userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
		maxTouchPoints: typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0,
	});
	const editedLocally = picked.url && /^(blob|data):/i.test(String(list[0] || ''));
	const body = picked.url
		? bodyHtml({ glbUrl: picked.url, title: (title || '').trim(), touch: isTouch(), device, editedLocally })
		: localOnlyHtml();

	return new Modal({
		title: 'See it in your space',
		body,
		dismissible: true,
	}).open(triggerEl);
}

// Wire the result-bar button. GLB URL is read from the Download link at click
// time, so this never depends on Forge's internal state.
function wire() {
	const btn = document.getElementById('forge-ar-btn');
	if (!btn || btn.dataset.arWired) return;
	btn.dataset.arWired = '1';
	btn.addEventListener('click', () => {
		const candidates = [
			document.getElementById('download')?.getAttribute('href'),
			document.getElementById('viewer')?.getAttribute('src'),
		].filter(Boolean);
		const title = document.getElementById('result-label')?.textContent || '';
		if (!candidates.length) return;
		// Share funnel: the AR button was pressed (aggregate count, no identifiers).
		beaconShareEvent('ar', 'action');
		showARPanel({ candidates, title }, btn);
	});
}

if (typeof document !== 'undefined') {
	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', wire, { once: true });
	} else {
		wire();
	}
}

const CSS = `
.tws-ar { display: flex; flex-direction: column; align-items: center; gap: 14px; padding: 4px 0 2px; text-align: center; }
.tws-ar-name {
	margin: 0; max-width: 32ch;
	font: 600 14px/1.4 var(--font-body, system-ui, sans-serif);
	color: var(--ink, #ececf4);
}
.tws-ar-qr {
	width: 208px; height: 208px; padding: 12px;
	background: #fff; border-radius: 16px;
	box-shadow: 0 16px 40px -16px rgba(0,0,0,0.7);
	display: grid; place-items: center;
}
.tws-ar-qr svg { width: 100%; height: 100%; display: block; border-radius: 4px; }
.tws-ar-hint {
	margin: 0; max-width: 34ch;
	font-size: 13px; line-height: 1.5; color: var(--ink-dim, #9a9aa8);
}
.tws-ar-cta {
	display: inline-flex; align-items: center; justify-content: center; gap: 9px;
	width: 100%; box-sizing: border-box; cursor: pointer; text-decoration: none;
	padding: 13px 18px; border: 0; border-radius: 12px;
	font: 600 14.5px/1 var(--font-body, system-ui, sans-serif);
	color: #07140e; background: var(--success, #6ee7b7);
	box-shadow: 0 10px 28px -10px rgba(110,231,183,0.55);
	transition: filter 0.14s ease, transform 0.1s ease;
}
.tws-ar-cta:hover { filter: brightness(1.06); }
.tws-ar-cta:active { transform: translateY(1px); }
.tws-ar-cta:focus-visible { outline: 2px solid var(--ink, #fff); outline-offset: 2px; }
.tws-ar-cta svg { width: 18px; height: 18px; }
.tws-ar-link {
	font-size: 13px; color: var(--accent, #6ee7b7); text-decoration: none;
}
.tws-ar-link:hover { text-decoration: underline; }
.tws-ar-link:focus-visible { outline: 2px solid var(--ink, #fff); outline-offset: 2px; border-radius: 4px; }
.tws-ar-hint--warn { color: var(--warning, #fbbf24); }
.tws-ar-notice {
	width: 100%; box-sizing: border-box; text-align: left; padding: 12px 14px; border-radius: 12px;
	background: rgba(251, 191, 36, 0.08); border: 1px solid rgba(251, 191, 36, 0.3);
}
.tws-ar-notice-title { margin: 0 0 4px; font: 600 13.5px/1.35 var(--font-body, system-ui, sans-serif); color: var(--ink, #ececf4); }
.tws-ar-notice-body { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--ink-dim, #9a9aa8); }
.tws-ar-more summary:focus-visible { outline: 2px solid var(--ink, #fff); outline-offset: 2px; border-radius: 4px; }
.tws-ar-more { width: 100%; margin-top: 2px; }
.tws-ar-more summary {
	cursor: pointer; list-style: none; font-size: 12.5px;
	color: var(--ink-dim, #9a9aa8); padding: 6px 0;
}
.tws-ar-more summary::-webkit-details-marker { display: none; }
.tws-ar-more summary:hover { color: var(--ink, #ececf4); }
.tws-ar-more[open] summary { margin-bottom: 10px; }
.tws-ar-more .tws-ar-qr { width: 168px; height: 168px; margin: 0 auto; }
`;
