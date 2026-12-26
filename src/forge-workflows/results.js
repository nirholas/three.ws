// Forge Workflows: what a node shows after it runs.
//
// One persistent host element per node and surface (the canvas card or the
// phone layout). A host is only rebuilt when what it shows actually changed, so
// a 3D preview keeps its camera while other steps report progress.

import { h, icon, ICONS } from './ui.js';
import { retryLabel } from './errors.js';

const blobUrls = new Map();

/** A stable object URL for a local model (made on the user's GPU). */
export function blobUrl(blob) {
	let url = blobUrls.get(blob);
	if (!url) {
		url = URL.createObjectURL(blob);
		blobUrls.set(blob, url);
	}
	return url;
}

const exportUrls = new Set();

// What a card action (Save on a rendered video) has done so far, kept by the
// action itself so the canvas card and the phone layout show the same state
// and a repaint never forgets a save that already happened.
const actionStates = new WeakMap();

/** Free every object URL the page made. Called when cached results are dropped. */
export function releaseObjectUrls() {
	for (const url of blobUrls.values()) URL.revokeObjectURL(url);
	blobUrls.clear();
	for (const url of exportUrls) URL.revokeObjectURL(url);
	exportUrls.clear();
}

export function meshSrc(mesh) {
	if (!mesh) return null;
	if (mesh.url) return mesh.url;
	if (mesh.blob) return blobUrl(mesh.blob);
	return null;
}

/**
 * @param {object} opts
 * @param {(nodeId:string) => object|undefined} opts.getNode
 * @param {(nodeId:string) => Array} opts.stepsFor
 * @param {(nodeId:string, iter:number|null) => void} opts.onRetry
 * @param {(nodeId:string) => void} [opts.onFocus]  bring a node into view (the step a skip waited on)
 */
export function createResults({ getNode, stepsFor, onRetry, onFocus, types }) {
	const hosts = { canvas: new Map(), linear: new Map() };
	const page = new Map();
	const shown = new Map();

	function hostFor(nodeId, surface = 'canvas') {
		let el = hosts[surface].get(nodeId);
		if (!el) {
			el = h('div', { class: 'fw-result', dataset: { node: nodeId } });
			hosts[surface].set(nodeId, el);
		}
		return el;
	}

	function viewKey(nodeId, steps, idx) {
		const s = steps[idx];
		if (!s) return 'none';
		const r = s.result || {};
		return [steps.length, idx, s.status, meshSrc(r.mesh) || '', r.download?.href || '', s.error?.message || '', s.reason ? `${s.reason.nodeId}#${s.reason.iter ?? ''}:${s.reason.status}` : '', (r.links || []).map((l) => l.href).join(','), r.stats || '', r.note || '', r.video?.url || '', (r.actions || []).map((a) => actionStates.get(a)?.status || 'idle').join(','), s.reused ? 1 : 0].join('|');
	}

	function pickIndex(nodeId, steps) {
		if (!steps.length) return 0;
		const want = page.get(nodeId);
		if (want != null && want < steps.length) return want;
		// Default to the item that needs attention, else the latest finished one.
		const failed = steps.findIndex((s) => s.status === 'failed');
		if (failed >= 0) return failed;
		for (let i = steps.length - 1; i >= 0; i--) if (steps[i].status === 'done') return i;
		return 0;
	}

	function paint(nodeId, surface = 'canvas') {
		const host = hostFor(nodeId, surface);
		const node = getNode(nodeId);
		if (!node) return;
		const steps = stepsFor(nodeId);
		const idx = pickIndex(nodeId, steps);
		const key = `${surface}:${viewKey(nodeId, steps, idx)}`;
		if (shown.get(host) === key) return;
		shown.set(host, key);
		host.textContent = '';
		const step = steps[idx];
		if (!step || !(['done', 'failed'].includes(step.status) || (step.status === 'skipped' && step.reason))) {
			host.hidden = true;
			return;
		}
		host.hidden = false;
		if (steps.length > 1) host.append(pager(nodeId, steps, idx, surface));
		if (step.status === 'failed') host.append(errorBlock(nodeId, step));
		else if (step.status === 'skipped') host.append(skippedBlock(step.reason));
		else host.append(...doneBlock(node, step));
	}

	function pager(nodeId, steps, idx, surface) {
		const go = (d) => {
			page.set(nodeId, (idx + d + steps.length) % steps.length);
			paint(nodeId, surface);
		};
		const dot = (s) => (s.status === 'done' ? 'is-done' : s.status === 'failed' ? 'is-failed' : '');
		return h(
			'div',
			{ class: 'fw-pager' },
			h('button', { type: 'button', class: 'fw-icon-btn is-sm', 'aria-label': 'Previous item', on: { click: () => go(-1) } }, '‹'),
			h('span', { class: 'fw-pager-label' }, `Item ${idx + 1} of ${steps.length}`),
			h('span', { class: 'fw-pager-dots', 'aria-hidden': 'true' }, steps.slice(0, 12).map((s, i) => h('span', { class: `fw-pager-dot ${dot(s)} ${i === idx ? 'is-current' : ''}` }))),
			h('button', { type: 'button', class: 'fw-icon-btn is-sm', 'aria-label': 'Next item', on: { click: () => go(1) } }, '›'),
		);
	}

	function errorBlock(nodeId, step) {
		const err = step.error || {};
		return h(
			'div',
			{ class: 'fw-error', role: 'alert' },
			h('div', { class: 'fw-error-msg' }, icon(ICONS.alert, 14), h('span', {}, err.message || 'This step failed.')),
			h(
				'div',
				{ class: 'fw-error-actions' },
				(err.actions || []).map((a) => h('a', { class: `fw-btn is-sm ${a.primary ? 'is-primary' : 'is-ghost'}`, href: a.href, target: /^https?:/.test(a.href) ? '_blank' : null, rel: /^https?:/.test(a.href) ? 'noopener' : null }, a.label)),
				h('button', { type: 'button', class: 'fw-btn is-sm', on: { click: () => onRetry(nodeId, step.iter) } }, icon(ICONS.retry, 13), retryLabel(err.retryAfter)),
			),
		);
	}

	// A skipped step says which step stopped it, and takes the user there: that
	// step's Retry is the one that unblocks this one.
	function skippedBlock(reason) {
		const src = getNode(reason.nodeId);
		return h(
			'div',
			{ class: 'fw-skipped' },
			h('p', { class: 'fw-skipped-msg' }, skipReasonText(reason, src, types)),
			src && onFocus ? h('button', { type: 'button', class: 'fw-btn is-sm is-ghost', on: { click: () => onFocus(reason.nodeId) } }, `Show ${types[src.type]?.label || 'that step'}`) : null,
		);
	}

	function doneBlock(node, step) {
		const r = step.result || {};
		const out = [];
		const def = types[node.type];
		if (node.type === 'preview' && r.mesh) {
			const viewer = h('model-viewer', {
				class: 'fw-viewer',
				src: meshSrc(r.mesh),
				poster: r.mesh.previewImageUrl || null,
				'camera-controls': true,
				'auto-rotate': true,
				'shadow-intensity': '1',
				exposure: '1',
				'interaction-prompt': 'none',
				'touch-action': 'pan-y',
				alt: `3D preview from ${def?.label || 'the workflow'}`,
			});
			out.push(viewer);
		} else if (r.video?.url) {
			const video = h('video', {
				class: 'fw-video',
				src: r.video.url,
				poster: r.video.poster || null,
				controls: true,
				loop: true,
				playsinline: true,
				preload: 'metadata',
				'aria-label': `Video from ${def?.label || 'the workflow'}`,
			});
			// Muted by property: autoplay is only allowed muted, and the content
			// attribute alone does not mute an element made after page load.
			video.muted = true;
			video.autoplay = true;
			out.push(video);
		} else if (r.image?.url) {
			const alt = node.type === 'image' ? r.image.name || 'Uploaded photo' : `Image made by ${def?.label || 'this step'}`;
			out.push(h('a', { class: 'fw-thumb-link', href: r.image.url, target: '_blank', rel: 'noopener', title: 'Open full size' }, h('img', { class: 'fw-thumb', src: r.image.url, alt, loading: 'lazy' })));
		} else if (r.mesh?.previewImageUrl && node.type === 'generate') {
			out.push(h('img', { class: 'fw-thumb', src: r.mesh.previewImageUrl, alt: 'Reference image the model was built from', loading: 'lazy' }));
		}
		const meta = [];
		if (step.reused) meta.push('Reused from the last run');
		else if (r.cached) meta.push('Served from cache');
		if (r.stats) meta.push(r.stats);
		if (r.saved) meta.push('Saved');
		if (meta.length) out.push(h('div', { class: 'fw-result-meta' }, icon(ICONS.check, 12), meta.join(' · ')));
		if (r.note) out.push(h('div', { class: 'fw-result-note' }, r.note));
		const links = [...(r.links || [])];
		if (r.download) {
			if (r.download.objectUrl) exportUrls.add(r.download.objectUrl);
			links.unshift({ label: `Download ${r.download.filename}`, href: r.download.href, download: r.download.filename });
		}
		if (links.length) out.push(linkRow(links));
		for (const action of r.actions || []) out.push(actionBlock(action));
		return out;
	}

	function linkRow(links) {
		return h(
			'div',
			{ class: 'fw-result-links' },
			links.map((l) =>
				h(
					'a',
					{
						class: 'fw-btn is-sm is-ghost',
						href: l.href,
						download: l.download === true ? '' : l.download || null,
						target: !l.download && /^https?:/.test(l.href) ? '_blank' : null,
						rel: /^https?:/.test(l.href) ? 'noopener' : null,
					},
					l.download ? icon(ICONS.download, 13) : icon(ICONS.link, 13),
					l.label,
				),
			),
		);
	}

	// A one-shot card action (Save a rendered video): a button while idle, its
	// real busy state while it runs, the links it produced once done, and the
	// reason plus the same button to try again when it fails.
	function actionBlock(action) {
		const box = h('div', { class: 'fw-result-action' });
		const draw = () => {
			const st = actionStates.get(action) || { status: 'idle' };
			box.textContent = '';
			if (st.status === 'done') {
				box.append(h('div', { class: 'fw-result-meta' }, icon(ICONS.check, 12), 'Saved'));
				if (st.links.length) box.append(linkRow(st.links));
				return;
			}
			const busy = st.status === 'busy';
			box.append(
				h(
					'button',
					{ type: 'button', class: 'fw-btn is-sm', disabled: busy, 'aria-busy': busy ? 'true' : null, on: { click: go } },
					icon(ICONS.upload, 13),
					busy ? `${action.busyLabel || 'Working'}...` : action.label,
				),
			);
			if (st.status === 'failed') {
				box.append(
					h(
						'div',
						{ class: 'fw-error', role: 'alert' },
						h('div', { class: 'fw-error-msg' }, icon(ICONS.alert, 14), h('span', {}, st.message)),
						st.actions.length ? h('div', { class: 'fw-error-actions' }, st.actions.map((a) => h('a', { class: 'fw-btn is-sm is-ghost', href: a.href }, a.label))) : null,
					),
				);
			}
		};
		async function go() {
			if (actionStates.get(action)?.status === 'busy') return;
			actionStates.set(action, { status: 'busy' });
			draw();
			try {
				const res = await action.run({});
				actionStates.set(action, { status: 'done', links: Array.isArray(res?.links) ? res.links : [] });
			} catch (err) {
				actionStates.set(action, { status: 'failed', message: err?.message || 'That did not work. Try again.', actions: Array.isArray(err?.actions) ? err.actions : [] });
			}
			draw();
		}
		draw();
		return box;
	}

	function paintAll(nodeIds, surface) {
		for (const id of nodeIds) paint(id, surface);
	}

	/** Forget hosts for nodes that no longer exist. */
	function prune(liveIds) {
		for (const map of Object.values(hosts)) {
			for (const [id, el] of map) {
				if (liveIds.has(id)) continue;
				el.remove();
				map.delete(id);
				page.delete(id);
			}
		}
	}

	function resetPages() {
		page.clear();
	}

	return { hostFor, paint, paintAll, prune, resetPages };
}

/** "Skipped: Generate 3D failed (item 2)." for a skipped step's reason. */
export function skipReasonText(reason, srcNode, types) {
	const label = (srcNode && types[srcNode.type]?.label) || 'an earlier step';
	const what = { failed: 'failed', cancelled: 'was cancelled', pending: 'did not run' }[reason?.status] || 'did not finish';
	const item = reason?.iter != null ? ` (item ${reason.iter + 1})` : '';
	return `Skipped: ${label}${item} ${what}. Retry it and this step runs next.`;
}
