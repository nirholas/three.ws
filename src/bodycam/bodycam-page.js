// src/bodycam/bodycam-page.js: the /bodycam page.
//
// Two jobs: start the tab recorder from the hero button, and verify footage.
// Verification runs entirely in the browser: the video is sliced by the
// manifest's chunk sizes, every chunk rehashed, the chain rebuilt, and the
// server receipts for the recording matched against the recomputed heads
// (bodycam-core.js verifyRecording + matchReceipts). Only the recording id goes
// to three.ws, to fetch its receipts.

import {
	MANIFEST_FORMAT,
	formatElapsed,
	formatHudTimestamp,
	matchReceipts,
	verifyRecording,
} from './bodycam-core.js';
import { isSupported, toggle as toggleTabRecorder } from './site-bodycam.js';

const drop = document.getElementById('bc-drop');
const input = document.getElementById('bc-files');
const picked = document.getElementById('bc-picked');
const result = document.getElementById('bc-result');
const recordBtn = document.getElementById('bc-record-tab');
const recordHint = document.getElementById('bc-record-hint');

// ── Record this tab ─────────────────────────────────────────────────────────
if (recordBtn) {
	if (!isSupported()) {
		recordBtn.disabled = true;
		recordBtn.title = 'This browser cannot record a tab';
		if (recordHint) {
			recordHint.textContent =
				'This browser cannot record a tab. Open three.ws in desktop Chrome, Edge or Firefox to record pages; the world bodycam works anywhere WebGL and video recording do.';
		}
	}
	// Route through the shared instance (see site-bodycam.js) so this button and
	// the header's drive the same recording.
	recordBtn.addEventListener('click', () => (window.twsSiteBodycam?.toggle ?? toggleTabRecorder)());
	window.addEventListener('tws:bodycam', (e) => {
		const on = !!e.detail?.recording;
		recordBtn.textContent = on ? 'Stop recording' : 'Record this tab';
		recordBtn.classList.toggle('is-recording', on);
	});
}

// ── Verify ──────────────────────────────────────────────────────────────────
let videoFile = null;
let manifestFile = null;

function el(tag, cls, text) {
	const n = document.createElement(tag);
	if (cls) n.className = cls;
	if (text != null) n.textContent = text;
	return n;
}

function renderPicked() {
	picked.replaceChildren();
	const row = (label, file) => {
		const li = el('li', file ? 'is-set' : '');
		li.append(el('span', 'bc-picked-k', label), el('span', 'bc-picked-v', file ? file.name : 'missing'));
		return li;
	};
	if (videoFile || manifestFile) picked.append(row('Video', videoFile), row('Manifest', manifestFile));
}

function takeFiles(list) {
	for (const f of list) {
		const isJson = f.type === 'application/json' || /\.json$/i.test(f.name);
		const isVideo = f.type.startsWith('video/') || /\.(mp4|webm)$/i.test(f.name);
		if (isJson) manifestFile = f;
		else if (isVideo) videoFile = f;
	}
	renderPicked();
	if (videoFile && manifestFile) run();
	else if (list.length) {
		showState('waiting', videoFile ? 'Now add the manifest' : 'Now add the video', [
			videoFile
				? 'The manifest is the .manifest.json file saved next to the video, with the same name.'
				: 'Drop the .mp4 or .webm file the bodycam saved.',
		]);
	}
}

function showState(kind, title, lines = [], extra = null) {
	result.hidden = false;
	result.dataset.state = kind;
	result.replaceChildren();
	const head = el('div', 'bc-result-head');
	const badge = el('span', 'bc-result-badge', kind === 'ok' ? 'VERIFIED' : kind === 'fail' ? 'NOT VERIFIED' : kind === 'busy' ? 'CHECKING' : 'WAITING');
	head.append(badge, el('h3', 'bc-result-title', title));
	result.append(head);
	for (const l of lines) result.append(el('p', 'bc-result-line', l));
	if (extra) result.append(extra);
}

async function fetchReceipts(recordingId) {
	try {
		const res = await fetch(`/api/bodycam/anchor?recording=${encodeURIComponent(recordingId)}`, {
			credentials: 'omit',
		});
		if (!res.ok) return { error: `three.ws answered ${res.status}` };
		const data = await res.json();
		return { receipts: Array.isArray(data.receipts) ? data.receipts : [] };
	} catch (err) {
		return { error: err?.message || 'network error' };
	}
}

async function run() {
	let manifest;
	try {
		manifest = JSON.parse(await manifestFile.text());
	} catch {
		showState('fail', 'That manifest is not valid JSON', [
			'Pick the .manifest.json file the bodycam saved with this video, unedited.',
		]);
		return;
	}
	if (manifest?.format !== MANIFEST_FORMAT) {
		showState('fail', 'That is not a three.ws bodycam manifest', [
			`Expected format "${MANIFEST_FORMAT}". Pick the .manifest.json saved next to the video.`,
		]);
		return;
	}
	showState('busy', 'Rehashing every chunk…', [`${manifest.chunks?.length ?? 0} chunks, ${(videoFile.size / 1_048_576).toFixed(1)} MB`]);

	let check;
	try {
		check = await verifyRecording(videoFile, manifest);
	} catch (err) {
		showState('fail', 'Could not check this file', [
			err?.message || String(err),
			'Verification needs a secure (https) page and a browser with Web Crypto.',
		]);
		return;
	}
	if (!check.ok) {
		showState('fail', 'This footage does not match its manifest', [
			check.reason,
			'Either the video was edited, re-encoded or trimmed after recording, or this manifest belongs to a different video.',
		]);
		return;
	}

	const { receipts, error: receiptErr } = await fetchReceipts(manifest.header.recordingId);
	const matched = receiptErr ? [] : matchReceipts(check.prefixHeads, receipts, manifest.durationMs);
	const finalReceipt = matched.find((r) => r.coversAll);
	const h = manifest.header;

	const facts = el('dl', 'bc-facts');
	const add = (k, v, mono = false) => {
		facts.append(el('dt', null, k), el('dd', mono ? 'bc-mono' : null, v));
	};
	add('Unit', h.unit);
	add('Recorded', `${h.source === 'world' ? 'In the world' : 'On the web'} · ${h.location}`);
	add('Started', formatHudTimestamp(h.startedAt));
	add('Length', formatElapsed(manifest.durationMs));
	add('Audio', h.audio ? 'Recorded' : 'Off');
	add('Chain head', check.head, true);

	const receiptsBox = el('div', 'bc-receipts');
	receiptsBox.append(el('h4', null, 'Server receipts'));
	if (receiptErr) {
		receiptsBox.append(
			el('p', 'bc-result-line', `Could not reach three.ws to read receipts (${receiptErr}). The file still matches its manifest; retry to check when it was recorded.`),
		);
		const retry = el('button', 'bc-btn bc-btn-small', 'Retry receipts');
		retry.type = 'button';
		retry.addEventListener('click', run);
		receiptsBox.append(retry);
	} else if (!matched.length) {
		receiptsBox.append(
			el('p', 'bc-result-line', 'No receipt matches this footage. It was recorded offline, or the anchor service was unreachable, so only the file and manifest vouch for it: they prove the file was not changed relative to the manifest, not when it was recorded.'),
		);
	} else {
		const ul = el('ul', 'bc-receipt-list');
		for (const r of matched) {
			const li = el('li');
			li.append(
				el('span', 'bc-mono', formatHudTimestamp(r.receivedAt)),
				el('span', null, r.coversAll ? 'the whole recording' : `first ${formatElapsed(r.coveredMs)}`),
			);
			ul.append(li);
		}
		receiptsBox.append(ul);
	}

	const lines = [
		'Every byte of this video is exactly what the bodycam recorded.',
		finalReceipt
			? `three.ws received this exact recording at ${formatHudTimestamp(finalReceipt.receivedAt)}, so it existed, unaltered, no later than that.`
			: matched.length
				? `three.ws holds receipts for the first ${formatElapsed(matched[matched.length - 1].coveredMs)} of it.`
				: '',
	].filter(Boolean);
	const extra = el('div');
	extra.append(facts, receiptsBox);
	showState('ok', 'Footage verified', lines, extra);
}

drop.addEventListener('click', () => input.click());
drop.addEventListener('keydown', (e) => {
	if (e.key === 'Enter' || e.key === ' ') {
		e.preventDefault();
		input.click();
	}
});
input.addEventListener('change', () => {
	takeFiles([...input.files]);
	input.value = '';
});
for (const ev of ['dragenter', 'dragover']) {
	drop.addEventListener(ev, (e) => {
		e.preventDefault();
		drop.classList.add('is-over');
	});
}
for (const ev of ['dragleave', 'drop']) {
	drop.addEventListener(ev, () => drop.classList.remove('is-over'));
}
drop.addEventListener('drop', (e) => {
	e.preventDefault();
	takeFiles([...(e.dataTransfer?.files || [])]);
});
