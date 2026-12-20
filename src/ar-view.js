// /ar/view: the one "place this GLB in your room" page every AR hand-off lands
// on: /api/ar (QR codes, the export_ar MCP tool, AR Forge), the Forge result
// panel, Object Library and the AR Studio single-model hand-off.
//
// What it does per device (rules and numbers live in src/ar-links.js):
//   - iPhone / iPad: bakes a USDZ on the device (three.js USDZExporter via
//     src/usdz-pipeline.js), grounded so the model stands on the floor, and
//     hands it to Quick Look as `ios-src`. <model-viewer> is given our USDZ
//     rather than left to improvise one, so placement and scale are ours.
//     A rigged GLB that carries its own animation (a captured move from
//     /video-to-motion) is baked with that motion, so it moves in the room.
//   - Android: launches from a tap (Chrome blocks an intent:// reached by a
//     redirect), WebXR first, then Scene Viewer through the Google app.
//   - Desktop: shows a QR code of this page so the phone opens it cold.
//   - In-app browsers, old iPhones, phones without ARCore and over-limit
//     files each get a designed notice with the next step.
//
// Bundled by Vite (it imports three via usdz-pipeline), so never copy this
// logic into an unbundled static file or a server-rendered HTML string.

import { glbBlobToUsdzBlob } from './usdz-pipeline.js';
import { glbBlobToAnimatedUsdzBlob, MOTION_AR_OPTIONS } from './usdz-animated.js';
import { renderQRToSVG } from './erc8004/qr.js';
import {
	detectArDevice,
	resolveArSource,
	arWeight,
	arNotice,
	arLaunch,
	arPlacementScale,
	formatDimensions,
	formatMegabytes,
	safeNavUrl,
} from './ar-links.js';
import { createLogger } from './shared/log.js';

const log = createLogger('ar-view');

const $ = (id) => document.getElementById(id);

const params = new URLSearchParams(location.search);
const title = (params.get('title') || '').trim().slice(0, 120);
const irlUrl = safeNavUrl(params.get('irl'), { origin: location.origin, fallback: '', allowHttps: true });
const backUrl = safeNavUrl(params.get('back'), { origin: location.origin, fallback: '/ar' });
const device = detectArDevice({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints });

const state = {
	src: null,
	bytes: null,
	weight: 'unknown',
	scale: 1,
	usdzUrl: null,
	// The model is on screen. <model-viewer> can fire one more progress event
	// after load, which must not bring the download bar back.
	loaded: false,
	ready: false,
};

const ICON = {
	copy: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
	download: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>',
	retry: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>',
};

function esc(s) {
	return String(s ?? '').replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
	);
}

// The address a phone should open: this page, with the model already
// normalised to the public full GLB.
function pageUrl() {
	const u = new URL(location.href);
	if (state.src) u.searchParams.set('src', state.src);
	u.hash = '';
	return u.toString();
}

function setStatus(msg, { busy = true, error = false } = {}) {
	const el = $('ar-status');
	if (!msg) {
		el.hidden = true;
		return;
	}
	$('ar-status-text').textContent = msg;
	el.classList.toggle('is-error', error);
	el.classList.toggle('is-busy', busy);
	el.hidden = false;
}

function setProgress(fraction) {
	const bar = $('ar-progress');
	if (fraction == null) {
		bar.hidden = true;
		return;
	}
	const pct = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
	bar.hidden = false;
	bar.setAttribute('aria-valuenow', String(pct));
	$('ar-progress-fill').style.transform = `scaleX(${pct / 100})`;
}

function setLaunch({ label, disabled, busy = false }) {
	const btn = $('ar-launch-btn');
	$('ar-launch-label').textContent = label;
	btn.disabled = disabled;
	if (busy) btn.setAttribute('aria-busy', 'true');
	else btn.removeAttribute('aria-busy');
}

async function copyLink(button) {
	const url = pageUrl();
	let copied = false;
	try {
		await navigator.clipboard.writeText(url);
		copied = true;
	} catch (err) {
		log.warn('clipboard write refused:', err?.message);
	}
	const field = $('ar-link-field');
	if (field) {
		field.hidden = false;
		field.value = url;
		if (!copied) {
			field.focus();
			field.select();
		}
	}
	if (button) {
		const label = button.querySelector('span') || button;
		const original = label.dataset.label || label.textContent;
		label.dataset.label = original;
		label.textContent = copied ? 'Link copied' : 'Select the link above and copy it';
		button.classList.toggle('is-done', copied);
	}
	return copied;
}

function actionMarkup(kind) {
	if (kind === 'copy') {
		return `<button type="button" class="ar-action" data-action="copy">${ICON.copy}<span>Copy link</span></button>`;
	}
	if (kind === 'download') {
		const size = state.bytes ? ` (${formatMegabytes(state.bytes)})` : '';
		return `<a class="ar-action" href="${esc(state.src)}" download data-action="download">${ICON.download}<span>Download GLB${esc(size)}</span></a>`;
	}
	if (kind === 'retry') {
		return `<button type="button" class="ar-action" data-action="retry">${ICON.retry}<span>Try again</span></button>`;
	}
	return '';
}

const NOTICE_ACTIONS = {
	'in-app': ['copy'],
	desktop: ['download'],
	'old-ios': ['copy'],
	'no-ar': ['copy', 'download'],
	heavy: [],
	failed: ['retry', 'download'],
};

function qrMarkup() {
	try {
		const svg = renderQRToSVG(pageUrl(), { scale: 6, margin: 2, dark: '#0b0b0b', light: '#ffffff' });
		return `<div class="ar-qr" role="img" aria-label="QR code that opens this model on your phone">${svg}</div>`;
	} catch (err) {
		// Too long for the encoder: the copy-link action below still works.
		log.warn('QR encode failed:', err?.message);
		return '';
	}
}

function renderNotice(notice) {
	const box = $('ar-notice');
	if (!notice) {
		box.hidden = true;
		box.innerHTML = '';
		return;
	}
	const actions = (NOTICE_ACTIONS[notice.kind] || []).map(actionMarkup).join('');
	const needsField = (NOTICE_ACTIONS[notice.kind] || []).includes('copy');
	box.dataset.kind = notice.kind;
	box.innerHTML = `
		${notice.kind === 'desktop' ? qrMarkup() : ''}
		<div class="ar-notice-text">
			<h2 class="ar-notice-title">${esc(notice.title)}</h2>
			<p class="ar-notice-body">${esc(notice.body)}</p>
			${needsField ? `<input id="ar-link-field" class="ar-link-field" type="text" readonly aria-label="Link to this AR view" value="${esc(pageUrl())}" ${notice.kind === 'in-app' ? '' : 'hidden'} />` : ''}
			${actions ? `<div class="ar-notice-actions">${actions}</div>` : ''}
		</div>`;
	box.hidden = false;
}

function showError({ title: heading, body, actions = [] }) {
	const panel = $('ar-error');
	$('ar-error-title').textContent = heading;
	$('ar-error-body').textContent = body;
	$('ar-error-actions').innerHTML = actions.map(actionMarkup).join('');
	panel.hidden = false;
	$('ar-main').hidden = true;
	$('ar-viewer').classList.add('is-failed');
}

function onAction(e) {
	const el = e.target.closest('[data-action]');
	if (!el) return;
	const action = el.dataset.action;
	if (action === 'copy') copyLink(el);
	else if (action === 'retry') location.reload();
}

async function readSize(url) {
	try {
		const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
		if (!res.ok) return null;
		const n = Number(res.headers.get('content-length'));
		return Number.isFinite(n) && n > 0 ? n : null;
	} catch (err) {
		log.warn('size probe failed:', err?.message);
		return null;
	}
}

// The authored size, corrected when it is clearly in the wrong unit, shown
// before the user commits to opening the camera.
function applyPlacement(viewer) {
	const dims = viewer.getDimensions?.();
	if (!dims || !(dims.x > 0 || dims.y > 0 || dims.z > 0)) return;
	state.scale = arPlacementScale(dims);
	if (state.scale !== 1) viewer.setAttribute('scale', `${state.scale} ${state.scale} ${state.scale}`);
	const sizeEl = $('ar-size');
	sizeEl.textContent = `Appears about ${formatDimensions(dims, state.scale)}, standing on the floor. Pinch to resize.`;
	sizeEl.hidden = false;
}

/**
 * An animated USDZ when the GLB is a rigged model with its own clip, else null
 * so the caller bakes the grounded static file. Only at natural size: the
 * animated bake has no rescale, and a captured person never needs one.
 */
async function bakeMotion(glb) {
	if (state.scale !== 1) return null;
	try {
		return await glbBlobToAnimatedUsdzBlob(glb, MOTION_AR_OPTIONS);
	} catch (err) {
		// No rig or no clip is the normal case for a static model.
		log.info('No animated USDZ, baking a still one:', err?.message);
		return null;
	}
}

async function bakeUsdz(url) {
	setLaunch({ label: 'Getting it ready for your iPhone…', disabled: true, busy: true });
	setStatus('Preparing the AR file on this device…');
	try {
		const res = await fetch(url);
		if (!res.ok) throw new Error(`the model download answered ${res.status}`);
		const glb = await res.blob();
		const usdz = (await bakeMotion(glb)) || (await glbBlobToUsdzBlob(glb, { ground: true, scale: state.scale }));
		if (state.usdzUrl) URL.revokeObjectURL(state.usdzUrl);
		state.usdzUrl = URL.createObjectURL(usdz);
		$('ar-viewer').setAttribute('ios-src', state.usdzUrl);
		setStatus(null);
	} catch (err) {
		// <model-viewer> can still open Quick Look from the GLB on its own, so
		// the button stays live; the user is told placement may differ.
		log.warn('USDZ generation failed:', err?.message);
		setStatus('Could not prepare the AR file here, so it may appear off the floor. You can still try.', {
			busy: false,
			error: true,
		});
	}
}


async function onLoaded(viewer, sizePromise) {
	state.loaded = true;
	setProgress(null);
	applyPlacement(viewer);
	state.bytes = await sizePromise;
	state.weight = arWeight(state.bytes);
	if (device.os === 'ios' && !device.inApp && viewer.canActivateAR) await bakeUsdz(state.src);
	state.ready = true;
	setLaunch({ label: arLaunch(device, viewer).label, disabled: false });
	renderNotice(arNotice(device, { canActivateAR: viewer.canActivateAR, weight: state.weight }));
}

function onArStatus(e) {
	if (e.detail?.status !== 'failed') return;
	const tooBig = state.weight === 'over' || state.weight === 'heavy';
	renderNotice({
		kind: 'failed',
		title: "AR didn't start",
		body: tooBig
			? `This model is ${formatMegabytes(state.bytes)}, which is more than the phone's AR viewer will load. Download the GLB and open it in another 3D app, or try a smaller version.`
			: 'The AR viewer closed before the model appeared. Check your connection and try again. If it keeps happening, update Chrome and Google Play Services for AR.',
	});
}

function wireLaunch(viewer) {
	$('ar-launch-btn').addEventListener('click', (e) => {
		if (!state.ready) return;
		if (arLaunch(device, viewer).action === 'ar') {
			viewer.activateAR();
			return;
		}
		copyLink(e.currentTarget);
	});
}

async function shareModel() {
	const url = pageUrl();
	const shareTitle = title ? `${title} in AR · three.ws` : '3D model in AR · three.ws';
	if (navigator.share) {
		try {
			await navigator.share({ title: shareTitle, url });
			return;
		} catch (err) {
			if (err?.name === 'AbortError') return;
		}
	}
	await copyLink($('ar-share-btn'));
}

function init() {
	document.addEventListener('click', onAction);
	$('ar-back-link').href = backUrl;
	$('ar-share-btn').addEventListener('click', shareModel);

	const resolved = resolveArSource([params.get('src')], location.origin);
	if (!resolved.url) {
		showError({
			title: "Can't open this in AR",
			body:
				resolved.reason === 'local'
					? 'This link points at a copy of the model that only exists in the browser that made it. Open the model from its share or download link instead.'
					: 'The link needs an https address of a .glb model. Ask whoever shared it for a fresh link, or make your own model.',
		});
		return;
	}
	state.src = resolved.url;

	if (!customElements.get('model-viewer')) {
		showError({
			title: "The 3D viewer didn't load",
			body:
				device.os === 'ios' && device.iosMajor != null && device.iosMajor < 12
					? 'This iPhone is too old for the viewer and for AR (iOS 12 or newer is needed). Open the link on a newer device, or download the model.'
					: 'Part of the page did not arrive, usually because the connection dropped. Try again on a steadier connection.',
			actions: ['retry', 'download'],
		});
		return;
	}

	// The heading ships "Loading…" with a data-i18n key; once the page writes
	// the model's name here the i18n runtime must leave it alone.
	const heading = $('ar-title');
	heading.setAttribute('data-i18n-owned', '1');
	heading.textContent = title || '3D model';
	document.title = title ? `${title} in AR · three.ws` : 'View in AR · three.ws';
	if (irlUrl) {
		const live = $('ar-live-link');
		live.href = irlUrl;
		live.hidden = false;
	}

	const viewer = $('ar-viewer');
	const sizePromise = readSize(state.src);
	viewer.addEventListener('progress', (e) => {
		const p = e.detail?.totalProgress;
		if (typeof p !== 'number' || state.loaded) return;
		setProgress(p);
		setLaunch({ label: `Loading model ${Math.round(p * 100)}%`, disabled: true, busy: true });
	});
	viewer.addEventListener('load', () => onLoaded(viewer, sizePromise), { once: true });
	viewer.addEventListener('error', () => {
		showError({
			title: "This model couldn't be shown",
			body: 'The file did not download or is not a model this viewer can read. Check your connection and try again, or download it to open elsewhere.',
			actions: ['retry', 'download'],
		});
	}, { once: true });
	viewer.addEventListener('ar-status', onArStatus);
	wireLaunch(viewer);

	// Notices that do not depend on the model show straight away, so a desktop
	// visitor sees the QR code while the model is still loading.
	if (device.os === 'desktop' || device.inApp) renderNotice(arNotice(device));

	setLaunch({ label: 'Loading model…', disabled: true, busy: true });
	viewer.setAttribute('alt', title || '3D model');
	viewer.setAttribute('src', state.src);

	window.addEventListener('pagehide', () => {
		if (state.usdzUrl) URL.revokeObjectURL(state.usdzUrl);
	});
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
else init();
