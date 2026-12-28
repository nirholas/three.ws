// /print: one page from "I want this" to a file on the printer or a parcel.
//
// Four ways in (free models, describe, photo, upload) and two ways out (print at
// home, have it shipped). The work happens elsewhere: Forge makes models,
// /api/print/job prepares plates, craftcloud-print.js prices shipping. This file
// carries one chosen model between them, and keeps it in the URL so a reload or
// a shared link opens the same thing.

import { apiFetch } from './api.js';
import { renderCraftcloudPrint } from './craftcloud-print.js';
import { mountSendToPrinter } from './slicer-handoff.js';
import { homePrint } from './home-print.js';
import { extensionOf, MODEL_EXTENSIONS, modelToGlb } from './print-file.js';

const $ = (id) => document.getElementById(id);
const MAX_BYTES = 100 * 1024 * 1024;
const PAGE = 24;
const PRINTER_KEY = 'threews_printer';
const CUSTOM = 'custom';

let chosen = null; // { title, glbUrl, creationId?, catalogId?, listingId? }
let search = 0;
let job = 0;
let printers = [];

async function api(path, options = {}) {
	const res = await fetch(path, { credentials: 'include', ...options });
	const body = await res.json().catch(() => null);
	if (res.ok) return body;
	const err = new Error(body?.error_description || body?.message || 'Something went wrong. Try again.');
	err.code = body?.error;
	err.signIn = res.status === 401;
	throw err;
}

function node(tag, props = {}, ...children) {
	const el = Object.assign(document.createElement(tag), props);
	el.append(...children);
	return el;
}

/** Fill an error box, with a sign-in link when that is what is missing. */
function showError(host, err) {
	host.hidden = !err;
	host.replaceChildren();
	if (!err) return;
	host.append(err.message);
	if (err.signIn) {
		const next = encodeURIComponent(location.pathname + location.search);
		host.append(' ', node('a', { href: `/login?next=${next}`, textContent: 'Sign in' }));
	}
}

// ── Ways in ─────────────────────────────────────────────────────────────────

const tabs = [...document.querySelectorAll('.pp-tabs [role="tab"]')];

function openTab(tab, focus = false) {
	for (const t of tabs) {
		const on = t === tab;
		t.setAttribute('aria-selected', String(on));
		t.tabIndex = on ? 0 : -1;
		$(t.getAttribute('aria-controls')).hidden = !on;
	}
	showError($('pp-pick-error'), null);
	if (focus) tab.focus();
}

tabs.forEach((tab, i) => {
	tab.addEventListener('click', () => openTab(tab));
	tab.addEventListener('keydown', (e) => {
		const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
		if (to === undefined) return;
		e.preventDefault();
		openTab(tabs[(to + tabs.length) % tabs.length], true);
	});
});

const fromLibrary = (i) => ({ title: i.title, thumb: i.thumb, glbUrl: i.url, catalogId: i.id });
const fromCreation = (c) => ({
	title: c.prompt || 'Untitled model',
	thumb: c.preview_image_url,
	glbUrl: c.web_glb_url || c.glb_url,
	creationId: c.id,
});

let listing = { items: [], next: null };

async function loadModels({ more = false } = {}) {
	const turn = ++search;
	const q = $('pp-q').value.trim();
	const community = $('pp-source').value === 'community';
	const note = $('pp-grid-note');
	const moreBtn = $('pp-more');
	moreBtn.disabled = true;
	note.textContent = more ? '' : 'Loading models...';
	try {
		const params = new URLSearchParams({ limit: String(PAGE) });
		let found;
		if (community) {
			params.set('scope', 'archive');
			if (more) params.set('cursor', listing.next);
			const body = await api(`/api/forge-gallery?${params}`);
			found = { items: body.creations.map(fromCreation), next: body.next_cursor || null };
			if (q) found.items = found.items.filter((i) => i.title.toLowerCase().includes(q.toLowerCase()));
		} else {
			params.set('kind', 'object');
			if (q) params.set('q', q);
			if (more) params.set('offset', listing.next);
			const body = await api(`/api/catalog?${params}`);
			found = { items: body.items.map(fromLibrary), next: body.next_offset ?? null };
		}
		if (turn !== search) return;
		if (!more) {
			listing = { items: [], next: null };
			$('pp-grid').replaceChildren();
		}
		listing.items.push(...found.items);
		listing.next = found.next;
		$('pp-grid').append(...found.items.map(tile));
		moreBtn.hidden = listing.next === null;
		if (listing.items.length) {
			note.textContent = community
				? 'Models people made on three.ws and shared publicly.'
				: 'Free for any use, no credit needed (CC0).';
		} else {
			note.textContent = q ? `Nothing found for "${q}". Try a simpler word, or describe it and we will make it.` : 'No models to show right now.';
		}
	} catch (err) {
		if (turn === search) note.textContent = `The models could not load. ${err.message}`;
	} finally {
		if (turn === search) moreBtn.disabled = false;
	}
}

function tile(item) {
	const img = node('img', { src: item.thumb || '', alt: '', loading: 'lazy', width: 200, height: 200 });
	img.addEventListener('error', () => (img.style.visibility = 'hidden'), { once: true });
	const button = node('button', { type: 'button', className: 'pp-tile' }, img, node('span', { textContent: item.title }));
	button.addEventListener('click', () => choose(item));
	return node('li', {}, button);
}

async function uploadFile(file) {
	const drop = $('pp-drop');
	const label = drop.querySelector('strong');
	const idle = label.textContent;
	showError($('pp-pick-error'), null);
	drop.setAttribute('aria-busy', 'true');
	try {
		if (!MODEL_EXTENSIONS.includes(extensionOf(file.name))) {
			throw new Error(`That file type is not supported. Use ${MODEL_EXTENSIONS.map((e) => e.toUpperCase()).join(', ')}.`);
		}
		if (file.size > MAX_BYTES) throw new Error('That file is over 100 MB. Reduce its detail and try again.');
		label.textContent = 'Reading your file...';
		const glb = await modelToGlb(file.name, await file.arrayBuffer());
		if (glb.byteLength > MAX_BYTES) throw new Error('That model is over 100 MB once converted. Reduce its detail and try again.');
		label.textContent = 'Uploading...';
		const slot = await api('/api/print/upload', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ content_type: 'model/gltf-binary', size_bytes: glb.byteLength }),
		});
		const put = await fetch(slot.upload_url, { method: 'PUT', headers: slot.headers, body: glb });
		if (!put.ok) throw new Error('The upload did not finish. Try again.');
		choose({ title: file.name.replace(/\.[^.]+$/, ''), glbUrl: slot.public_url });
	} catch (err) {
		showError($('pp-pick-error'), err);
	} finally {
		drop.removeAttribute('aria-busy');
		label.textContent = idle;
		$('pp-file').value = '';
	}
}

// ── The chosen model ────────────────────────────────────────────────────────

const urlFor = (m) => {
	const params = new URLSearchParams();
	if (m?.creationId) params.set('creation', m.creationId);
	else if (m?.catalogId) params.set('item', m.catalogId);
	else if (m?.listingId) params.set('listing', m.listingId);
	else if (m) params.set('glb', m.glbUrl);
	return params.size ? `/print?${params}` : '/print';
};

function choose(model, { push = true } = {}) {
	chosen = model;
	job += 1;
	if (push) history.pushState(null, '', urlFor(model));
	$('pp-pick').hidden = true;
	$('pp-model').hidden = false;
	const heading = $('pp-model-h');
	heading.textContent = model.title;
	$('pp-result').replaceChildren();
	$('pp-go').disabled = false;
	$('pp-go').textContent = 'Get my print file';
	const viewer = document.createElement('model-viewer');
	viewer.setAttribute('src', model.glbUrl);
	viewer.setAttribute('alt', model.title);
	viewer.setAttribute('camera-controls', '');
	viewer.setAttribute('shadow-intensity', '0.6');
	$('pp-stage').replaceChildren(viewer);
	// A library file is reached by a link that expires, too soon for an order
	// that three.ws prints itself days later.
	$('pp-materialize').closest('p').hidden = Boolean(model.listingId);
	const pass = model.creationId ? { creation: model.creationId } : { glb: model.glbUrl };
	$('pp-materialize').href = `/materialize?${new URLSearchParams(pass)}`;
	renderCraftcloudPrint($('pp-ship'), { creationId: model.creationId || null, glbUrl: model.glbUrl });
	heading.focus({ preventScroll: true });
	window.scrollTo({ top: 0 });
}

function showPicker() {
	chosen = null;
	job += 1;
	$('pp-model').hidden = true;
	$('pp-pick').hidden = false;
	$('pp-stage').replaceChildren();
	if (!listing.items.length) loadModels();
}

/** Open whatever the URL names, or the picker. */
async function openFromUrl() {
	const params = new URLSearchParams(location.search);
	const [creation, item, listing, glb] = ['creation', 'item', 'listing', 'glb'].map((k) => params.get(k));
	try {
		if (creation) {
			const body = await api(`/api/forge-creation?id=${encodeURIComponent(creation)}`);
			return choose(fromCreation(body.creation || body), { push: false });
		}
		if (item) {
			const body = await api(`/api/catalog?id=${encodeURIComponent(item)}`);
			return choose(fromLibrary(body.item), { push: false });
		}
		if (listing) {
			const path = `/api/model-listings/${encodeURIComponent(listing)}`;
			const { listing: found, can_download: allowed } = await api(path);
			if (!allowed) return location.replace(`/models/${found.id}`);
			const { url } = await api(`${path}/download`, { method: 'POST' });
			return choose({ title: found.title, glbUrl: url, listingId: found.id }, { push: false });
		}
		if (glb && new URL(glb).protocol === 'https:') return choose({ title: 'Your model', glbUrl: glb }, { push: false });
		showPicker();
	} catch {
		showPicker();
		showError($('pp-pick-error'), new Error('That model could not be opened. It may be private or removed. Pick another one.'));
	}
}

// ── Print at home ───────────────────────────────────────────────────────────

function loadSavedPrinter() {
	try {
		return localStorage.getItem(PRINTER_KEY);
	} catch {
		return null;
	}
}

async function loadPrinters() {
	const select = $('pp-printer');
	try {
		const { printers: list, default_printer: fallback } = await api('/api/print/job');
		printers = list;
		select.replaceChildren(
			...printers.map((p) => node('option', { value: p.id, textContent: p.name })),
			node('option', { value: CUSTOM, textContent: 'Other (220 x 220 x 250 mm)' }),
		);
		const saved = loadSavedPrinter();
		select.value = [...select.options].some((o) => o.value === saved) ? saved : fallback;
	} catch {
		select.replaceChildren(node('option', { value: CUSTOM, textContent: 'Any printer (220 x 220 x 250 mm)' }));
	}
}

async function prepare(event) {
	event.preventDefault();
	const turn = ++job;
	const go = $('pp-go');
	const result = $('pp-result');
	const printer = $('pp-printer').value;
	try {
		localStorage.setItem(PRINTER_KEY, printer);
	} catch {
		/* storage blocked: the choice lasts for this visit */
	}
	const size = $('pp-size').valueAsNumber;
	const body = {
		...(chosen.creationId ? { creation_id: chosen.creationId } : chosen.catalogId ? { catalog_id: chosen.catalogId } : chosen.listingId ? { listing_id: chosen.listingId } : { glb_url: chosen.glbUrl }),
		...(printer === CUSTOM ? { bed_mm: [220, 220, 250] } : { printer }),
		...(Number.isFinite(size) ? { size_mm: size } : {}),
	};
	go.disabled = true;
	go.textContent = 'Preparing...';
	result.replaceChildren(node('p', { className: 'pp-note', textContent: 'Repairing, turning and fitting the model to your printer.' }));
	try {
		const send = chosen.creationId || chosen.catalogId || chosen.listingId ? fetch : apiFetch;
		const res = await send('/api/print/job', {
			method: 'POST',
			credentials: 'include',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body),
		});
		const out = await res.json().catch(() => null);
		if (turn !== job) return;
		if (!res.ok) {
			const err = new Error(out?.error_description || out?.message || 'The print file could not be prepared. Try again.');
			err.signIn = res.status === 401;
			throw err;
		}
		result.replaceChildren(...jobView(out, printer));
	} catch (err) {
		if (turn !== job) return;
		const box = node('p', { className: 'pp-error', role: 'alert' });
		result.replaceChildren(box);
		showError(box, err);
	} finally {
		if (turn === job) {
			go.disabled = false;
			go.textContent = 'Get my print file';
		}
	}
}

/** The buttons for one plate, with room below for what the menu reports. */
function plateActions(plate, printerId) {
	const host = node('div');
	const help = node('p', { className: 'sh-help', hidden: true });
	help.setAttribute('role', 'status');
	mountSendToPrinter(host, {
		help,
		buttonClass: 'pp-btn pp-btn-main',
		fileUrl: (format) => (format === '3mf' ? plate.threemf_url : plate.stl_url),
	});
	const stl = node('a', { className: 'pp-btn', href: plate.stl_url, download: `plate-${plate.plate}.stl`, textContent: 'Download STL' });
	const printer = printers.find((p) => p.id === printerId && p.slices);
	return [node('div', { className: 'pp-row' }, host, stl), help, ...(printer ? [homePrint({ plate, printer, title: chosen.title })] : [])];
}

function jobView(out, printerId) {
	const parts = out.parts.filter((p) => p.name.startsWith('part-')).length;
	const many = out.plates.length > 1;
	const facts = [`Ready for ${out.printer}. Longest side ${out.longest_mm} mm.`];
	if (parts > 1) facts.push(`${parts} parts on ${out.plates.length} plate${many ? 's' : ''}.`);
	if (out.dowels.length) facts.push(`${out.dowels.length} dowels included: glue them into the holes to join the parts.`);
	return [
		node('p', { className: 'pp-summary', textContent: facts.join(' ') }),
		...out.warnings.map((w) => node('p', { className: 'pp-note', textContent: w })),
		node(
			'ul',
			{ className: 'pp-plates' },
			...out.plates.map((p) =>
				node(
					'li',
					{},
					many ? `Plate ${p.plate} of ${out.plates.length}` : 'Open it in the app you print from, then press print',
					...plateActions(p, printerId),
				),
			),
		),
		node('p', { className: 'pp-note', textContent: 'Using PrusaSlicer or another app? Download the STL and open it there.' }),
	];
}

// ── Wiring ──────────────────────────────────────────────────────────────────

$('pp-search').addEventListener('submit', (e) => {
	e.preventDefault();
	loadModels();
});
$('pp-source').addEventListener('change', () => loadModels());
$('pp-more').addEventListener('click', () => loadModels({ more: true }));
$('pp-file').addEventListener('change', (e) => e.target.files[0] && uploadFile(e.target.files[0]));
const drop = $('pp-drop');
for (const type of ['dragenter', 'dragover']) {
	drop.addEventListener(type, (e) => {
		e.preventDefault();
		drop.classList.add('is-over');
	});
}
drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
drop.addEventListener('drop', (e) => {
	e.preventDefault();
	drop.classList.remove('is-over');
	if (e.dataTransfer.files[0]) uploadFile(e.dataTransfer.files[0]);
});
$('pp-change').addEventListener('click', () => {
	history.pushState(null, '', '/print');
	showPicker();
});
$('pp-home').addEventListener('submit', prepare);
window.addEventListener('popstate', openFromUrl);

loadPrinters();
openFromUrl();
