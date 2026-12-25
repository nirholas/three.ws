// /forge-local: photo in, GLB out, all on the visitor's device. The photo is cut
// out by the shared on-device photo check, then built by the worker in this
// directory. Nothing is downloaded until the visitor presses Build.

import { normalizeForgeImage } from '../shared/forge-image-normalize.js';
import { preparePhoto } from '../forge-photo-prep/client.js';
import { buildOnDevice, detectSupport } from './client.js';
import { MODEL_BYTES, removeSavedModel, savedModelBytes } from './model.js';
import { SUPPORT_COPY, downloadNotice, errorCopy, megabytes, progressView } from './copy.js';
import { HIGH_MEMORY_GB, QUALITY, availableQualities, resolveQuality, savedQuality, saveQuality } from './quality.js';

const $ = (id) => document.getElementById(id);
const main = $('main');
const drop = $('drop');
const file = $('file');
const preview = $('preview');

let state = 'checking';
let cutout = null;
let photoName = 'model';
let previewUrl = null;
let glbUrl = null;
let viewer = null;
let stopper = null;
let photoTurn = 0;
let quality = null;
let builtQuality = null;

function setState(next) {
	state = next;
	main.dataset.state = next;
	const building = next === 'building';
	const canPick = next === 'pick' || next === 'ready' || next === 'done';
	file.disabled = !canPick;
	drop.toggleAttribute('data-locked', !canPick);
	$('quality').disabled = building || next === 'unsupported';
	showBuildButton();
	$('stop').hidden = !building;
	$('change').hidden = !(next === 'ready' || next === 'done');
	$('consent').hidden = next !== 'ready';
	$('progress').hidden = !building;
	$('result-actions').hidden = next !== 'done';
	$('stage-empty').hidden = building || next === 'done';
}

// A finished model can be built again from the same photo at another level.
function showBuildButton() {
	const again = state === 'done' && quality !== builtQuality;
	$('build').disabled = state !== 'ready' && !again;
	$('build').hidden = state === 'building' || state === 'unsupported' || (state === 'done' && !again);
	$('build').textContent = again ? `Build again in ${resolveQuality(quality).label}` : 'Build 3D model';
}

function pickQuality(id) {
	quality = id;
	$('quality-hint').textContent = resolveQuality(id).hint;
	showBuildButton();
}

function wireQuality() {
	const available = availableQualities();
	for (const input of $('quality').querySelectorAll('input')) {
		input.disabled = !available.includes(input.value);
		input.addEventListener('change', () => {
			saveQuality(input.value);
			pickQuality(input.value);
		});
	}
	$('quality-limit').hidden = available.length === Object.keys(QUALITY).length;
	$('quality-limit').textContent = `High needs a computer with ${HIGH_MEMORY_GB} GB of memory or more.`;
	pickQuality(savedQuality(available));
	$('quality').querySelector(`input[value="${quality}"]`).checked = true;
}

function dropText(title, hint) {
	$('drop-title').textContent = title;
	$('drop-hint').textContent = hint;
}

function showPreview(blob, alt) {
	if (previewUrl) URL.revokeObjectURL(previewUrl);
	previewUrl = blob ? URL.createObjectURL(blob) : null;
	preview.hidden = !blob;
	$('drop-copy').hidden = Boolean(blob);
	if (blob) preview.src = previewUrl;
	else preview.removeAttribute('src');
	preview.alt = alt || '';
}

function showNotes(notes) {
	const list = $('notes');
	list.replaceChildren(...notes.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
	list.hidden = !notes.length;
}

function clearResult() {
	viewer?.remove();
	viewer = null;
	if (glbUrl) URL.revokeObjectURL(glbUrl);
	glbUrl = null;
}

function fail({ title, text, tone = 'error', retry = false }) {
	$('failure').dataset.tone = tone;
	$('failure-title').textContent = title;
	$('failure-text').textContent = text;
	$('retry').hidden = !retry;
	$('failure').hidden = false;
}

function askForPhoto() {
	cutout = null;
	showPreview(null);
	showNotes([]);
	dropText('Choose a photo', 'Or drop one here. It stays on your computer.');
	setState('pick');
}

async function refreshSaved() {
	const saved = await savedModelBytes().catch(() => 0);
	$('remove').hidden = saved === 0 || state === 'building';
	$('saved-text').textContent = saved
		? `The 3D engine is using ${megabytes(saved)} in this browser${saved < MODEL_BYTES ? ' (partly downloaded)' : ''}.`
		: `Nothing is saved yet. The 3D engine is a one-time download of about ${megabytes(MODEL_BYTES)}.`;
	$('consent-text').textContent = downloadNotice(saved, MODEL_BYTES);
}

async function takePhoto(picked) {
	const turn = ++photoTurn;
	$('failure').hidden = true;
	clearResult();
	cutout = null;
	showPreview(null);
	showNotes([]);
	setState('preparing');
	dropText('Cutting out the object', 'This happens on your computer.');
	try {
		const image = await normalizeForgeImage(picked);
		if (turn !== photoTurn) return;
		if (!image.ok) {
			askForPhoto();
			fail({ title: 'This photo cannot be used', text: image.message });
			return;
		}
		// A small model: the processor handles it in seconds, and the graphics card stays free for the build.
		const result = await preparePhoto(image.file, { provider: 'wasm' });
		if (turn !== photoTurn) return;
		if (!result.cutout) throw Object.assign(new Error('No subject found.'), { code: 'no_subject' });
		cutout = result.cutout;
		photoName = String(picked.name || 'model').replace(/\.[^.]*$/, '').replace(/[^\w-]+/g, '-').slice(0, 60) || 'model';
		showPreview(cutout, 'Your object with its background removed');
		showNotes([image.note, ...(result.warnings || []).map((w) => w.message || w.text || String(w))].filter(Boolean));
		setState('ready');
		await refreshSaved();
	} catch (err) {
		if (turn !== photoTurn) return;
		console.error('[forge-local] photo', err);
		askForPhoto();
		fail(errorCopy(err?.code === 'no_subject' || err?.code === 'prep_timeout' ? err.code : 'photo_failed'));
	}
}

function showProgress(msg) {
	const view = progressView(msg);
	$('progress-text').textContent = view.text;
	$('progress-sub').textContent = view.sub;
	if (view.value === null) $('progress-bar').removeAttribute('value');
	else $('progress-bar').value = view.value;
}

function showModel({ glb, triangles, photoDetail, timings }) {
	const blob = new Blob([glb], { type: 'model/gltf-binary' });
	glbUrl = URL.createObjectURL(blob);
	viewer = document.createElement('model-viewer');
	viewer.setAttribute('camera-controls', '');
	viewer.setAttribute('auto-rotate', '');
	viewer.setAttribute('shadow-intensity', '0.6');
	viewer.setAttribute('alt', 'The 3D model built from your photo');
	viewer.src = glbUrl;
	$('stage').append(viewer);
	$('download').href = glbUrl;
	$('download').download = `${photoName}.glb`;
	const seconds = Math.max(1, Math.round((timings.shapeMs + timings.surfaceMs + timings.paintMs) / 1000));
	$('result-facts').textContent = `${triangles.toLocaleString('en-US')} triangles, ${(blob.size / 1e6).toFixed(1)} MB, built in ${seconds} s`;
	$('result-note').hidden = photoDetail;
}

async function build() {
	if ((state !== 'ready' && state !== 'done') || !cutout) return;
	const level = quality;
	$('failure').hidden = true;
	clearResult();
	stopper = new AbortController();
	setState('building');
	showProgress({ stage: 'start' });
	$('remove').hidden = true;
	try {
		const result = await buildOnDevice(cutout, { quality: level, onProgress: showProgress, signal: stopper.signal });
		showModel(result);
		builtQuality = level;
		setState('done');
		$('download').focus({ preventScroll: true });
	} catch (err) {
		setState('ready');
		if (err?.name !== 'AbortError') {
			console.error('[forge-local] build', err);
			const copy = errorCopy(err?.code, level);
			fail({ ...copy, retry: !copy.photo });
		}
	} finally {
		stopper = null;
		await refreshSaved();
	}
}

function wire() {
	file.addEventListener('change', () => {
		const picked = file.files?.[0];
		file.value = '';
		if (picked) takePhoto(picked);
	});
	drop.addEventListener('dragover', (e) => {
		e.preventDefault();
		if (!file.disabled) drop.toggleAttribute('data-over', true);
	});
	drop.addEventListener('dragleave', () => drop.removeAttribute('data-over'));
	drop.addEventListener('drop', (e) => {
		e.preventDefault();
		drop.removeAttribute('data-over');
		const picked = e.dataTransfer?.files?.[0];
		if (picked && !file.disabled) takePhoto(picked);
	});
	$('build').addEventListener('click', build);
	$('retry').addEventListener('click', build);
	$('stop').addEventListener('click', () => stopper?.abort());
	$('change').addEventListener('click', () => file.click());
	$('remove').addEventListener('click', async () => {
		await removeSavedModel();
		await refreshSaved();
	});
}

async function start() {
	wireQuality();
	setState('checking');
	wire();
	await refreshSaved();
	const problem = await detectSupport();
	if (problem) {
		dropText('Not available on this device', 'You can still make models in Forge.');
		setState('unsupported');
		fail({ ...SUPPORT_COPY[problem], tone: 'info' });
		return;
	}
	askForPhoto();
}

start();
