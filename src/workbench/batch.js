// Batch drawer for the Workbench: queue up to 8 prompts that run one at a time
// on the shared GPU (api/forge-batch.js), watch each item, cancel what has not
// started, retry what failed, and collect every finished model in one place
// with a single download. The batch lives on the server, so closing the page
// loses nothing: on return the drawer picks the latest batch back up.

import { zip } from 'fflate';
import {
	cancelBatchItems,
	latestBatch,
	pollBatchGroup,
	retryBatchItem,
	submitBatch,
} from './api.js';

export const BATCH_MAX_ITEMS = 8;
const PROMPT_MIN = 3;
const PROMPT_MAX = 1000;
const POLL_MS = 4000;
const POLL_HIDDEN_MS = 15000;
const POLL_FAILS_BEFORE_NOTICE = 3;

const FINISHED = new Set(['done', 'partial', 'failed', 'cancelled']);

const ITEM_TEXT = {
	pending: 'Waits its turn',
	queued: 'Sent to the GPU, in line',
	running: 'Generating',
	done: 'Ready',
	failed: 'Failed',
	cancelled: 'Cancelled',
};

const normalize = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();

// Live regions re-announce on every write, so only write a changed value.
function setText(el, text) {
	if (el.textContent !== text) el.textContent = text;
}

function mmss(totalSeconds) {
	const s = Math.max(0, Math.round(totalSeconds));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// The textarea as batch lines: blank lines at the start and end are not items;
// blank lines in between are, and are flagged so nothing is silently dropped.
export function readLines(text) {
	const lines = String(text || '').split('\n');
	let first = 0;
	let last = lines.length - 1;
	while (first <= last && !lines[first].trim()) first++;
	while (last >= first && !lines[last].trim()) last--;
	const out = [];
	for (let i = first; i <= last; i++) out.push({ line: i + 1, prompt: lines[i].trim() });
	return out;
}

// The same per-item checks the server runs before anything starts (the content
// check is server-only). Returns one issue list per line.
export function lineIssues(lines) {
	const seen = new Map();
	return lines.map((l, i) => {
		const issues = [];
		if (i >= BATCH_MAX_ITEMS) {
			issues.push({
				code: 'over_limit',
				message: `A batch holds ${BATCH_MAX_ITEMS} items. Move this line to another batch.`,
			});
			return issues;
		}
		if (!l.prompt) issues.push({ code: 'empty', message: 'This line is empty. Remove it.' });
		else if (l.prompt.length < PROMPT_MIN)
			issues.push({
				code: 'too_short',
				message: `Describe the subject in at least ${PROMPT_MIN} characters.`,
			});
		else if (l.prompt.length > PROMPT_MAX)
			issues.push({
				code: 'too_long',
				message: `Keep it to ${PROMPT_MAX} characters (this one is ${l.prompt.length}).`,
			});
		if (!issues.length) {
			const key = normalize(l.prompt);
			if (seen.has(key))
				issues.push({
					code: 'duplicate',
					message: `Same as line ${seen.get(key)}. Remove one of them.`,
				});
			else seen.set(key, l.line);
		}
		return issues;
	});
}

/**
 * Wire the batch drawer.
 * @param {object} deps
 * @param {(id:string)=>HTMLElement} deps.$
 * @param {Function} deps.h        element builder from main.js
 * @param {Function} deps.toast
 * @param {(url:string,name:string)=>void} deps.openModel
 * @param {(blob:Blob,name:string)=>void} deps.download
 * @param {(s:string)=>string} deps.safeName
 * @param {(prompt:string)=>object} deps.buildItem  an /api/forge body from the Generate Mesh node
 * @param {Function} deps.onOpen   called when the drawer opens (closes the history drawer)
 */
export function mountBatch({ $, h, toast, openModel, download, safeName, buildItem, onOpen }) {
	const panel = $('wb-batch');
	const toggleBtn = $('wb-batch-btn');
	const compose = $('wb-batch-compose');
	const textarea = $('wb-batch-prompts');
	const counter = $('wb-batch-lines');
	const issuesBox = $('wb-batch-issues');
	const tidyBtn = $('wb-batch-tidy');
	const submitBtn = $('wb-batch-submit');
	const progress = $('wb-batch-progress');
	const progressBar = progress.querySelector('span');
	const summaryText = $('wb-batch-summary');
	const notice = $('wb-batch-notice');
	const list = $('wb-batch-list');
	const foot = $('wb-batch-foot');
	const cancelRestBtn = $('wb-batch-cancel');
	const downloadBtn = $('wb-batch-download');
	const newBtn = $('wb-batch-new');

	let batch = null; // the last batch view from the server
	let submitting = false;
	let resuming = false;
	let showIssues = false; // flag lines live only after the first attempt
	let serverIssues = null; // [{ line, issues }] from a 400 invalid_items
	let pollTimer = null;
	let tickTimer = null;
	let polling = false;
	let pollFails = 0;
	let pendingSkeleton = 0;
	let downloading = false;
	let signedOut = false; // known from the resume check, before anything is sent
	const busyItems = new Set();

	const finished = () => !batch || FINISHED.has(batch.status);

	// ── compose ────────────────────────────────────────────────

	function currentIssues() {
		const lines = readLines(textarea.value);
		const local = lineIssues(lines).map((issues, i) => ({ line: lines[i].line, issues }));
		if (serverIssues) {
			for (const s of serverIssues) {
				const row = local.find((r) => r.line === s.line);
				if (row && lines.find((l) => l.line === s.line)?.prompt === s.prompt) {
					for (const issue of s.issues)
						if (!row.issues.some((x) => x.code === issue.code)) row.issues.push(issue);
				}
			}
		}
		return { lines, rows: local.filter((r) => r.issues.length) };
	}

	function selectLine(lineNo) {
		const parts = textarea.value.split('\n');
		const start = parts.slice(0, lineNo - 1).reduce((n, p) => n + p.length + 1, 0);
		textarea.focus();
		textarea.setSelectionRange(start, start + (parts[lineNo - 1] || '').length);
	}

	function renderCompose() {
		const { lines, rows } = currentIssues();
		const items = Math.min(lines.length, BATCH_MAX_ITEMS);
		setText(
			counter,
			lines.length > BATCH_MAX_ITEMS
				? `${lines.length} lines, ${BATCH_MAX_ITEMS} max`
				: `${items} of ${BATCH_MAX_ITEMS}`,
		);
		counter.dataset.over = String(lines.length > BATCH_MAX_ITEMS);
		submitBtn.disabled = submitting || !lines.length;
		submitBtn.textContent = submitting
			? 'Starting…'
			: lines.length > 1
				? `Start ${items} items`
				: 'Start batch';
		const visible = showIssues ? rows : [];
		issuesBox.hidden = !visible.length;
		tidyBtn.hidden = !visible.some((r) =>
			r.issues.some((i) => i.code === 'empty' || i.code === 'duplicate'),
		);
		textarea.setAttribute('aria-invalid', String(visible.length > 0));
		issuesBox.replaceChildren(
			...visible.map((r) =>
				h(
					'li',
					{},
					h('button', {
						type: 'button',
						class: 'wb-batch-issue',
						onclick: () => selectLine(r.line),
						text: `Line ${r.line}: ${r.issues.map((i) => i.message).join(' ')}`,
					}),
				),
			),
		);
	}

	function tidy() {
		const seen = new Set();
		const kept = readLines(textarea.value).filter((l) => {
			if (!l.prompt) return false;
			const key = normalize(l.prompt);
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		});
		textarea.value = kept.map((l) => l.prompt).join('\n');
		serverIssues = null;
		renderCompose();
		textarea.focus();
	}

	function askToSignIn() {
		setNotice(
			'Batches need a free account, so every model is saved to you. Your lines stay here while you sign in.',
			{
				label: 'Sign in',
				href: `/login?next=${encodeURIComponent(location.pathname + location.hash)}`,
			},
		);
	}

	async function start() {
		if (submitting) return;
		if (signedOut) {
			askToSignIn();
			notice.querySelector('a')?.focus();
			return;
		}
		showIssues = true;
		serverIssues = null;
		const { lines, rows } = currentIssues();
		renderCompose();
		if (!lines.length) {
			toast('Add at least one idea, one per line.', { tone: 'warn' });
			textarea.focus();
			return;
		}
		if (rows.length) {
			issuesBox.querySelector('button')?.focus();
			return;
		}
		submitting = true;
		pendingSkeleton = lines.length;
		renderCompose();
		renderList();
		try {
			const view = await submitBatch(lines.map((l) => buildItem(l.prompt)));
			textarea.value = '';
			showIssues = false;
			show(view);
			toast(
				`Batch started: ${view.items.length} item${view.items.length === 1 ? '' : 's'}, one at a time.`,
				{ tone: 'ok' },
			);
		} catch (err) {
			startFailed(err, lines);
		} finally {
			submitting = false;
			pendingSkeleton = 0;
			renderCompose();
			renderList();
		}
	}

	function startFailed(err, lines) {
		if (err.code === 'invalid_items' && Array.isArray(err.data?.items)) {
			serverIssues = err.data.items
				.filter((row) => row.issues?.length)
				.map((row) => ({
					line: lines[row.index]?.line,
					prompt: lines[row.index]?.prompt,
					issues: row.issues,
				}));
			renderCompose();
			issuesBox.querySelector('button')?.focus();
			return;
		}
		if (err.code === 'batch_in_progress' && err.data?.batch_id) {
			toast(
				'You already have a batch running. It is shown below; start the next one when it finishes.',
				{ tone: 'warn' },
			);
			resumeBatch(err.data.batch_id);
			return;
		}
		if (err.kind === 'sign_in') {
			signedOut = true;
			askToSignIn();
			return;
		}
		if (err.kind === 'rate_limited') {
			toast(
				`${err.message}${err.retryAfter ? ` Try again in about ${mmss(err.retryAfter)}.` : ''}`,
				{ tone: 'warn' },
			);
			return;
		}
		toast(`The batch could not start: ${err.message}`, {
			tone: 'err',
			actions: [{ label: 'Try again', run: start }],
		});
	}

	// ── progress ───────────────────────────────────────────────

	function setNotice(text, action = null) {
		if (!text) {
			notice.hidden = true;
			notice.replaceChildren();
			return;
		}
		notice.hidden = false;
		const parts = [
			h('p', { text }),
			action?.href
				? h('a', { class: 'wb-btn', href: action.href, text: action.label })
				: null,
			action?.run
				? h('button', {
						class: 'wb-btn',
						type: 'button',
						text: action.label,
						onclick: action.run,
					})
				: null,
		].filter(Boolean);
		notice.replaceChildren(...parts);
	}

	function itemDetail(item, now) {
		if (item.status === 'waiting') {
			const left = item.retry_at ? (Date.parse(item.retry_at) - now) / 1000 : 0;
			const place = item.line?.position
				? `Place ${item.line.position} in line for the image step. `
				: 'The image step is busy. ';
			return left > 1 ? `${place}Next try in ${mmss(left)}.` : `${place}Trying again now.`;
		}
		if (item.status === 'running' || item.status === 'queued') {
			const since = item.started_at ? (now - item.started_at) / 1000 : 0;
			return since >= 5
				? `${ITEM_TEXT[item.status]}, ${mmss(since)}`
				: ITEM_TEXT[item.status];
		}
		if (item.status === 'failed') return item.message || ITEM_TEXT.failed;
		return ITEM_TEXT[item.status] || item.status;
	}

	// Each action carries a stable key so focus survives the once-a-second redraw.
	function actionButton(key, text, label, onclick, extra = '') {
		return h('button', {
			type: 'button',
			class: `wb-batch-act ${extra}`.trim(),
			text,
			'aria-label': label,
			dataset: { key },
			onclick,
		});
	}

	function itemRow(item, now) {
		const n = item.index + 1;
		const name = item.label || item.prompt || `Item ${n}`;
		const busy = busyItems.has(item.index);
		const acts = [];
		if (item.status === 'done' && item.glb_url) {
			acts.push(
				actionButton(`open-${n}`, 'Open', `Open item ${n} in the viewport`, () =>
					openModel(item.glb_url, name),
				),
			);
			acts.push(
				h('a', {
					class: 'wb-batch-act',
					href: item.glb_url,
					download: `${n}-${safeName(name)}.glb`,
					text: 'GLB',
					'aria-label': `Download item ${n} as GLB`,
					dataset: { key: `glb-${n}` },
				}),
			);
		}
		if (item.status === 'failed' && item.retryable) {
			acts.push(
				actionButton(`retry-${n}`, busy ? 'Retrying…' : 'Retry', `Retry item ${n}`, () =>
					retry(item.index),
				),
			);
		}
		if (item.status === 'pending' || item.status === 'waiting') {
			acts.push(
				actionButton(
					`cancel-${n}`,
					busy ? 'Cancelling…' : 'Cancel',
					`Cancel item ${n}`,
					() => cancel(item.index),
					'is-quiet',
				),
			);
		}
		for (const a of acts) if (busy && a.tagName === 'BUTTON') a.disabled = true;
		return h(
			'li',
			{ class: 'wb-batch-item', dataset: { state: item.status } },
			h('span', { class: 'wb-batch-n', 'aria-hidden': 'true', text: String(n) }),
			h(
				'span',
				{ class: 'wb-batch-text' },
				h('strong', { title: item.prompt || name, text: name }),
				h('small', { text: itemDetail(item, now) }),
			),
			acts.length ? h('span', { class: 'wb-batch-acts' }, acts) : null,
			item.status === 'running' || item.status === 'queued'
				? h('span', { class: 'wb-batch-live', 'aria-hidden': 'true' })
				: null,
		);
	}

	function summaryLine(s) {
		const parts = [`${s.done} of ${s.total} ready`];
		if (s.failed) parts.push(`${s.failed} failed`);
		if (s.cancelled) parts.push(`${s.cancelled} cancelled`);
		if (!FINISHED.has(batch.status)) {
			if (s.active) parts.push('1 generating');
			else if (s.waiting) parts.push('waiting on the image step');
			if (s.pending) parts.push(`${s.pending} to go`);
		}
		return parts.join(', ');
	}

	function renderList() {
		const now = Date.now();
		const focusKey = list.contains(document.activeElement)
			? document.activeElement.dataset.key
			: null;
		if (pendingSkeleton) {
			list.setAttribute('aria-busy', 'true');
			list.replaceChildren(
				...Array.from({ length: Math.min(pendingSkeleton, BATCH_MAX_ITEMS) }, () =>
					h('li', { class: 'wb-batch-skel', 'aria-hidden': 'true' }),
				),
			);
		} else if (resuming && !batch) {
			list.setAttribute('aria-busy', 'true');
			list.replaceChildren(
				h('li', { class: 'wb-batch-skel', 'aria-hidden': 'true' }),
				h('li', { class: 'wb-batch-skel', 'aria-hidden': 'true' }),
			);
		} else if (!batch) {
			list.removeAttribute('aria-busy');
			list.replaceChildren(
				h(
					'li',
					{ class: 'wb-history-empty' },
					'Queue a few ideas at once. They run one after another so the shared GPU stays fair, and each finished model collects here with a download-all. You can close the page; the batch is kept for 24 hours.',
				),
			);
		} else {
			list.removeAttribute('aria-busy');
			list.replaceChildren(...batch.items.map((item) => itemRow(item, now)));
			if (focusKey) {
				const again = list.querySelector(`[data-key="${focusKey}"]`);
				if (again) again.focus({ preventScroll: true });
				else panel.focus({ preventScroll: true });
			}
		}

		const has = Boolean(batch) && !pendingSkeleton;
		compose.hidden = has && !finished();
		progress.hidden = !has;
		summaryText.hidden = !has;
		foot.hidden = !has;
		if (has) {
			const s = batch.summary;
			const settled = s.done + s.failed + s.cancelled;
			progressBar.style.width = `${s.total ? Math.round((settled / s.total) * 100) : 0}%`;
			progress.setAttribute('aria-valuenow', String(settled));
			progress.setAttribute('aria-valuemax', String(s.total));
			progress.setAttribute('aria-valuetext', summaryLine(s));
			setText(summaryText, summaryLine(s));
			const ready = batch.items.filter((i) => i.status === 'done' && i.glb_url).length;
			cancelRestBtn.hidden = !(s.pending + s.waiting);
			downloadBtn.hidden = !ready;
			downloadBtn.disabled = downloading;
			setText(downloadBtn, downloading ? 'Zipping…' : `Download all (${ready})`);
			newBtn.hidden = !finished();
		}
		toggleBtn.dataset.running = String(Boolean(batch) && !finished());
	}

	// ── server state ───────────────────────────────────────────

	function show(view) {
		const was = batch;
		batch = view;
		pollFails = 0;
		setNotice(null);
		renderList();
		renderCompose();
		if (finished()) {
			stopPolling();
			if (was && was.batch_id === view.batch_id && !FINISHED.has(was.status))
				announceFinished();
		} else {
			schedulePoll();
		}
		syncTicker();
	}

	function announceFinished() {
		const s = batch.summary;
		const tone = batch.status === 'done' ? 'ok' : 'warn';
		const extra = s.failed
			? ` ${s.failed} failed; retry ${s.failed === 1 ? 'it' : 'them'} from the Batch drawer.`
			: '';
		toast(`Batch finished: ${s.done} of ${s.total} ready.${extra}`, {
			tone,
			actions: s.done ? [{ label: 'Show', run: () => toggle(true) }] : [],
		});
	}

	function nextPollDelay() {
		const base = document.hidden ? POLL_HIDDEN_MS : POLL_MS;
		const waiting = batch?.items.find((i) => i.status === 'waiting' && i.retry_at);
		if (waiting && !batch.summary.active) {
			const until = Date.parse(waiting.retry_at) - Date.now() + 500;
			return Math.max(1000, Math.min(until, POLL_HIDDEN_MS));
		}
		return base;
	}

	function schedulePoll(delay = nextPollDelay()) {
		clearTimeout(pollTimer);
		pollTimer = setTimeout(pollNow, delay);
	}

	function stopPolling() {
		clearTimeout(pollTimer);
		pollTimer = null;
	}

	async function pollNow() {
		if (!batch || polling) return;
		polling = true;
		try {
			show(await pollBatchGroup(batch.batch_id));
		} catch (err) {
			pollFailed(err);
		} finally {
			polling = false;
		}
	}

	function pollFailed(err) {
		if (err.status === 404) {
			stopPolling();
			setNotice(
				'This batch has expired from the queue. Models that finished are still saved in My Creations.',
				{
					label: 'Open My Creations',
					href: '/mine',
				},
			);
			batch = { ...batch, status: batch.summary.done ? 'partial' : 'failed' };
			renderList();
			return;
		}
		if (err.kind === 'sign_in') {
			stopPolling();
			setNotice(
				'Your session ended. Sign in again to keep this batch moving; nothing is lost.',
				{
					label: 'Sign in',
					href: `/login?next=${encodeURIComponent(location.pathname + location.hash)}`,
				},
			);
			return;
		}
		pollFails += 1;
		if (pollFails >= POLL_FAILS_BEFORE_NOTICE) {
			setNotice(
				`Lost contact with the batch (${err.message}). It is safe on the server; checking again shortly.`,
				{
					label: 'Check now',
					run: pollNow,
				},
			);
		}
		schedulePoll(Math.min(POLL_HIDDEN_MS * 2, POLL_MS * 2 ** Math.min(pollFails, 3)));
	}

	async function resumeBatch(batchId = null) {
		resuming = true;
		renderList();
		try {
			let view;
			if (batchId) view = await pollBatchGroup(batchId);
			else {
				const latest = await latestBatch();
				signedOut = latest.signed_in === false;
				view = latest.batch_id ? latest : null;
			}
			if (view) show(view);
			else if (signedOut) askToSignIn();
			return view;
		} catch (err) {
			if (batchId)
				toast(`Your batch could not be loaded: ${err.message}`, {
					tone: 'err',
					actions: [{ label: 'Try again', run: () => resumeBatch(batchId) }],
				});
			return null;
		} finally {
			resuming = false;
			renderList();
		}
	}

	async function cancel(index) {
		if (!batch || busyItems.has(index)) return;
		busyItems.add(index);
		renderList();
		try {
			show(await cancelBatchItems(batch.batch_id, index));
		} catch (err) {
			toast(err.message, { tone: err.kind === 'conflict' ? 'warn' : 'err' });
			pollNow();
		} finally {
			busyItems.delete(index);
			renderList();
		}
	}

	async function cancelRest() {
		if (!batch) return;
		cancelRestBtn.disabled = true;
		try {
			show(await cancelBatchItems(batch.batch_id));
			toast(
				'Cancelled every item that had not started. The one on the GPU finishes and is kept.',
				{ tone: 'ok' },
			);
		} catch (err) {
			toast(err.message, { tone: err.kind === 'conflict' ? 'warn' : 'err' });
		} finally {
			cancelRestBtn.disabled = false;
		}
	}

	async function retry(index) {
		if (!batch || busyItems.has(index)) return;
		busyItems.add(index);
		renderList();
		try {
			show(await retryBatchItem(batch.batch_id, index));
		} catch (err) {
			toast(err.message, { tone: err.kind === 'conflict' ? 'warn' : 'err' });
		} finally {
			busyItems.delete(index);
			renderList();
		}
	}

	// Every finished model, fetched and stored in one zip (GLBs are already
	// compressed, so they are stored, not deflated, and zipping runs off the
	// main thread).
	async function downloadAll() {
		if (!batch || downloading) return;
		const ready = batch.items.filter((i) => i.status === 'done' && i.glb_url);
		if (!ready.length) return;
		downloading = true;
		renderList();
		const files = {};
		const missed = [];
		await Promise.all(
			ready.map(async (item) => {
				const name = `${item.index + 1}-${safeName(item.label || item.prompt || 'model')}.glb`;
				try {
					const res = await fetch(item.glb_url);
					if (!res.ok) throw new Error(String(res.status));
					files[name] = new Uint8Array(await res.arrayBuffer());
				} catch {
					missed.push(item.index + 1);
				}
			}),
		);
		try {
			if (!Object.keys(files).length) {
				toast(
					'None of the models could be fetched for the zip. Use each GLB link instead.',
					{ tone: 'err' },
				);
				return;
			}
			const data = await new Promise((resolve, reject) =>
				zip(files, { level: 0 }, (err, out) => (err ? reject(err) : resolve(out))),
			);
			download(
				new Blob([data], { type: 'application/zip' }),
				`three-ws-batch-${batch.batch_id.slice(0, 8)}.zip`,
			);
			if (missed.length)
				toast(
					`Zipped ${Object.keys(files).length} models. Item ${missed.join(', ')} could not be fetched; use its GLB link.`,
					{ tone: 'warn' },
				);
		} catch (err) {
			toast(`The zip could not be made: ${err.message}. Use each GLB link instead.`, {
				tone: 'err',
			});
		} finally {
			downloading = false;
			renderList();
		}
	}

	function newBatch() {
		batch = null;
		stopPolling();
		syncTicker();
		setNotice(null);
		renderList();
		renderCompose();
		textarea.focus();
	}

	// Countdowns and elapsed times are read from the item timestamps once a
	// second while the drawer is open and something is moving.
	function syncTicker() {
		const moving = panel.dataset.open === 'true' && batch && !finished();
		if (moving && !tickTimer) tickTimer = setInterval(renderList, 1000);
		if (!moving && tickTimer) {
			clearInterval(tickTimer);
			tickTimer = null;
		}
	}

	function toggle(force) {
		const open = force ?? panel.dataset.open !== 'true';
		panel.dataset.open = String(open);
		toggleBtn.setAttribute('aria-pressed', String(open));
		if (open) {
			onOpen?.();
			renderList();
			renderCompose();
			if (!compose.hidden) textarea.focus();
			else panel.focus({ preventScroll: true });
		} else if (panel.contains(document.activeElement)) {
			toggleBtn.focus({ preventScroll: true });
		}
		syncTicker();
	}

	textarea.addEventListener('input', () => {
		serverIssues = null;
		renderCompose();
	});
	textarea.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
			e.preventDefault();
			e.stopPropagation();
			start();
		}
	});
	tidyBtn.addEventListener('click', tidy);
	submitBtn.addEventListener('click', start);
	cancelRestBtn.addEventListener('click', cancelRest);
	downloadBtn.addEventListener('click', downloadAll);
	newBtn.addEventListener('click', newBatch);
	toggleBtn.addEventListener('click', () => toggle());
	document.addEventListener('visibilitychange', () => {
		if (!document.hidden && batch && !finished()) schedulePoll(0);
	});

	renderCompose();
	renderList();

	// Pick the latest batch back up, so a closed tab or another device loses nothing.
	resumeBatch().then((view) => {
		if (view && !FINISHED.has(view.status)) {
			toast(
				`Your batch is still going: ${view.summary.done} of ${view.summary.total} ready.`,
				{
					actions: [{ label: 'Show', run: () => toggle(true) }],
				},
			);
		}
	});

	return { toggle };
}
