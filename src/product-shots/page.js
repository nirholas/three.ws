// /product-shots: the browser half of Product Shots.
//
// Renders the three passes locally (src/product-shots/passes.js), sends them to
// POST /api/product-shot (free preview) or /api/x402/product-shot (paid), and
// shows the measured product fidelity next to the result.

import { ASPECTS, LAYOUTS, renderPasses, blobToBase64 } from './passes.js';
import { parseBatchCsv, SAMPLE_CSV } from './batch-csv.js';

const SAMPLE_GLB = '/vehicles/trench-car.glb';
const MAX_GLB_BYTES = 60 * 1024 * 1024;
const $ = (id) => document.getElementById(id);

const state = {
	glb: null, // { blob, name, sha256 }
	aspect: '1:1',
	layout: 'tabletop',
	passes: null, // { width, height, beauty, depth, edges } blobs
	urls: {}, // object URLs by view
	view: 'result',
	busy: false,
	lastRequest: null,
	renderToken: 0,
};

function esc(text) {
	const el = document.createElement('div');
	el.textContent = String(text);
	return el.innerHTML;
}

async function sha256Of(blob) {
	const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function setHidden(id, hidden) {
	$(id).hidden = hidden;
}

function showPanel(which, text) {
	setHidden('ps-empty', which !== 'empty');
	setHidden('ps-skeleton', which !== 'skeleton');
	setHidden('ps-error', which !== 'error');
	setHidden('ps-img', which !== 'image');
	if (which === 'skeleton') $('ps-skel-text').textContent = text || 'Working';
}

function showError(title, message) {
	$('ps-error-title').textContent = title;
	$('ps-error-text').textContent = message;
	showPanel('error');
}

function revoke(view) {
	if (state.urls[view]) URL.revokeObjectURL(state.urls[view]);
	delete state.urls[view];
}

function setView(view) {
	state.view = view;
	for (const tab of $('ps-tabs').querySelectorAll('button')) tab.setAttribute('aria-selected', String(tab.dataset.view === view));
	const url = state.urls[view];
	if (!url) {
		if (state.busy) return;
		showPanel(state.glb ? 'empty' : 'empty');
		$('ps-empty').querySelector('h3').textContent = state.glb ? (view === 'result' ? 'Nothing generated yet' : 'No render yet') : 'Start with a product';
		$('ps-empty').querySelector('p').textContent = state.glb
			? view === 'result'
				? 'Describe the scene and press Free preview. The product will be locked in and measured.'
				: 'The passes render as soon as a product is loaded.'
			: 'Drop a GLB on the left. You will see exactly what the scene is built from (the product, its depth and its edges) before anything is generated.';
		return;
	}
	$('ps-img').src = url;
	$('ps-img').alt = { result: 'Generated product shot', beauty: 'The product render on transparent', depth: 'Scene depth', edges: 'Lit scene the edges are traced from' }[view];
	showPanel('image');
}

function setBusy(busy, text) {
	state.busy = busy;
	const ready = Boolean(state.passes) && !busy;
	$('ps-preview').disabled = !ready;
	$('ps-full').disabled = !ready;
	$('ps-batch-run').disabled = !state.glb || busy;
	if (busy) showPanel('skeleton', text);
}

async function loadGlb(blob, name) {
	if (blob.size > MAX_GLB_BYTES) return showError('That model is too large', `The limit is ${MAX_GLB_BYTES / 1024 / 1024} MB. Optimize it first (three.ws/optimize) or export a smaller GLB.`);
	setBusy(true, 'Reading the model');
	try {
		state.glb = { blob, name, sha256: await sha256Of(blob) };
		$('ps-drop').dataset.state = 'ready';
		$('ps-drop-title').textContent = name;
		$('ps-drop-sub').textContent = `${(blob.size / 1024 / 1024).toFixed(1)} MB. Click to replace.`;
		await rerenderPasses();
	} catch (err) {
		state.glb = null;
		state.passes = null;
		$('ps-drop').dataset.state = '';
		setBusy(false);
		showError('This model could not be read', `${err.message || err} Check that it is a valid GLB.`);
	}
}

async function rerenderPasses() {
	if (!state.glb) return;
	const token = ++state.renderToken;
	setBusy(true, 'Rendering the product, depth and edges');
	try {
		const passes = await renderPasses({
			source: state.glb.blob,
			aspect: state.aspect,
			layout: state.layout,
			yaw: Number($('ps-yaw').value),
			elevation: Number($('ps-elev').value),
		});
		if (token !== state.renderToken) return;
		state.passes = passes;
		for (const view of ['beauty', 'depth', 'edges']) {
			revoke(view);
			state.urls[view] = URL.createObjectURL(passes[view]);
		}
		setBusy(false);
		setView(state.view === 'result' && !state.urls.result ? 'beauty' : state.view);
	} catch (err) {
		if (token !== state.renderToken) return;
		state.passes = null;
		setBusy(false);
		showError('The passes could not be rendered', `${err.message || err}`);
	}
}

function currentRequest() {
	const seedText = $('ps-seed').value.trim();
	return {
		prompt: $('ps-prompt').value.trim(),
		copy_line: $('ps-copy').value.trim(),
		...(seedText ? { seed: Number(seedText) } : {}),
		source_sha256: state.glb.sha256,
		source_name: state.glb.name,
	};
}

async function passBody(passes, extra) {
	const [beauty, depth, edges] = await Promise.all([blobToBase64(passes.beauty), blobToBase64(passes.depth), blobToBase64(passes.edges)]);
	return { ...extra, beauty, depth, edges };
}

function dataBlobUrl(b64, mime) {
	const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
	return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

async function postJson(url, body) {
	let res;
	try {
		res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
	} catch {
		throw Object.assign(new Error('The server could not be reached. Check your connection and try again.'), { code: 'network' });
	}
	let data = null;
	try {
		data = await res.json();
	} catch {
		data = null;
	}
	return { res, data };
}

function explain(res, data) {
	if (data?.message) return data.message;
	if (res.status === 429) return 'Too many requests right now. Wait a minute and try again.';
	if (res.status === 503) return 'Image generation is not available right now. Try again shortly.';
	return `The request failed (HTTP ${res.status}). Try again.`;
}

function renderMeta(result, { paid }) {
	const f = result.fidelity;
	const cred = result.credential;
	const parts = [
		`<span>Product fidelity <b class="ps-ok">SSIM ${esc(f.ssim)}</b> (needs ${esc(f.threshold)}, ${esc(f.region)})</span>`,
		`<span>Seed <b>${esc(result.seed)}</b></span>`,
		`<span>${esc(result.image.width)} x ${esc(result.image.height)}</span>`,
		`<a href="${state.urls.result}" download="product-shot-${esc(result.seed)}.${result.image.mime === 'image/png' ? 'png' : 'jpg'}">Download</a>`,
	];
	if (paid && cred?.issued) parts.push(`<span>Credential <a href="${esc(cred.verify_url)}" target="_blank" rel="noopener">verify</a></span>`);
	if (paid && cred && !cred.issued) parts.push(`<span>${esc(cred.reason)}</span>`);
	if (!paid) parts.push('<span>Preview: watermarked, no credential</span>');
	$('ps-meta').innerHTML = parts.join('');
	setHidden('ps-meta', false);
}

async function runPreview() {
	if (!state.passes) return;
	const prompt = $('ps-prompt').value.trim();
	if (prompt.length < 3) return showError('Describe the scene', 'Write at least a few words about the scene to generate around your product.');
	setBusy(true, 'Generating the scene and locking the product');
	setHidden('ps-pay', true);
	try {
		const extra = currentRequest();
		const body = await passBody(state.passes, extra);
		state.lastRequest = body;
		const { res, data } = await postJson('/api/product-shot', body);
		if (!res.ok) throw Object.assign(new Error(explain(res, data)), { code: data?.error });
		revoke('result');
		state.urls.result = dataBlobUrl(data.image.b64, data.image.mime);
		setBusy(false);
		setView('result');
		renderMeta(data, { paid: false });
	} catch (err) {
		setBusy(false);
		showError(err.code === 'fidelity_below_threshold' ? 'The product did not survive compositing' : 'That did not work', err.message);
	}
}

async function runFull() {
	if (!state.passes) return;
	setBusy(true, 'Requesting the full render');
	try {
		const body = await passBody(state.passes, currentRequest());
		state.lastRequest = body;
		const { res, data } = await postJson('/api/x402/product-shot', body);
		if (res.status === 402) {
			setBusy(false);
			setView(state.view);
			return showPayment(res, data);
		}
		if (!res.ok) throw Object.assign(new Error(explain(res, data)), { code: data?.error });
		revoke('result');
		state.urls.result = dataBlobUrl(data.image.b64, data.image.mime);
		setBusy(false);
		setView('result');
		renderMeta(data, { paid: true });
	} catch (err) {
		setBusy(false);
		showError('That did not work', err.message);
	}
}

function showPayment(res, data) {
	const accepts = Array.isArray(data?.accepts) ? data.accepts : [];
	const parts = accepts.map((a) => {
		const atomics = a.amount ?? a.maxAmountRequired;
		const usd = atomics ? (Number(atomics) / 1e6).toFixed(2) : '0.08';
		return `${usd} USDC on ${a.network}`;
	});
	$('ps-pay-text').textContent =
		(parts.length ? `This render costs ${parts.join(' or ')}. ` : 'This render is paid per image in USDC. ') +
		'Pay with any x402 client (the request is a standard x402 call), or use the product_shot tool from the three.ws MCP server. Nothing is charged for a render that fails the fidelity check.';
	setHidden('ps-pay', false);
}

function curlFor(body) {
	const trimmed = { ...body, beauty: '<base64 png>', depth: '<base64 png>', edges: '<base64 png>' };
	return `curl -X POST https://three.ws/api/x402/product-shot -H 'content-type: application/json' -d '${JSON.stringify(trimmed)}'\n# Replace the three passes with the base64 PNGs from this page (right-click a tab, save image, base64 it), and pay the 402 with an x402 client.`;
}

function buildChoice(host, items, current, onPick) {
	host.innerHTML = '';
	for (const [key, item] of Object.entries(items)) {
		const b = document.createElement('button');
		b.type = 'button';
		b.setAttribute('role', 'radio');
		b.setAttribute('aria-checked', String(key === current));
		b.dataset.key = key;
		b.title = item.hint;
		b.textContent = item.label;
		b.addEventListener('click', () => {
			for (const o of host.children) o.setAttribute('aria-checked', String(o === b));
			onPick(key);
		});
		host.appendChild(b);
	}
}

async function fetchSample() {
	setBusy(true, 'Loading the sample product');
	try {
		const res = await fetch(SAMPLE_GLB);
		if (!res.ok) throw new Error(`The sample could not be loaded (HTTP ${res.status}).`);
		await loadGlb(await res.blob(), 'sample-product.glb');
	} catch (err) {
		setBusy(false);
		showError('The sample could not be loaded', err.message);
	}
}

async function runBatch() {
	const status = $('ps-batch-status');
	const list = $('ps-sets');
	status.hidden = false;
	let rows;
	try {
		rows = parseBatchCsv($('ps-csv').value).rows;
	} catch (err) {
		status.textContent = err.message;
		return;
	}
	list.innerHTML = '';
	$('ps-batch-run').disabled = true;
	setBusy(true, 'Running the batch');
	let done = 0;
	let failed = 0;
	for (const row of rows) {
		status.textContent = `Rendering ${done + failed + 1} of ${rows.length}`;
		const item = document.createElement('li');
		item.className = 'ps-set';
		item.dataset.state = 'working';
		item.innerHTML = `<div class="ps-set-thumb"></div><p>Line ${row.line}: ${esc(row.aspect)}</p>`;
		list.appendChild(item);
		try {
			const passes = await renderPasses({
				source: state.glb.blob,
				aspect: row.aspect,
				layout: state.layout,
				yaw: Number($('ps-yaw').value),
				elevation: Number($('ps-elev').value),
			});
			const body = await passBody(passes, {
				prompt: row.prompt,
				copy_line: row.copyLine,
				source_sha256: state.glb.sha256,
				source_name: state.glb.name,
			});
			const { res, data } = await postJson('/api/product-shot', body);
			if (!res.ok) throw new Error(explain(res, data));
			const url = dataBlobUrl(data.image.b64, data.image.mime);
			item.dataset.state = 'done';
			item.innerHTML =
				`<img src="${url}" alt="${esc(row.prompt)}" />` +
				`<p>${esc(row.prompt)}</p><p>${esc(row.aspect)}, SSIM ${esc(data.fidelity.ssim)}, seed ${esc(data.seed)}</p>` +
				`<div class="ps-set-links"><a href="${url}" download="product-shot-line-${row.line}.jpg">Preview</a></div>`;
			done++;
		} catch (err) {
			item.dataset.state = 'error';
			item.innerHTML = `<p>Line ${row.line} failed.</p><p>${esc(err.message)}</p>`;
			failed++;
		}
	}
	status.textContent = `${done} of ${rows.length} sets ready${failed ? `, ${failed} failed (see the cards)` : ''}.`;
	setBusy(false);
	setView(state.view);
}

async function verifyFile(file) {
	const verdict = $('ps-verdict');
	verdict.hidden = false;
	verdict.dataset.status = '';
	verdict.textContent = 'Checking';
	try {
		const hash = await sha256Of(file);
		const res = await fetch(`/api/provenance?hash=${hash}`);
		const data = await res.json();
		if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
		verdict.dataset.status = data.status;
		const lineage = data.credential?.lineage?.length ? ` Source: ${data.credential.lineage.join(', ')}.` : '';
		verdict.textContent =
			data.status === 'verified'
				? `Verified. Signed by three.ws on ${data.credential?.createdAt || 'record'}.${lineage}`
				: data.status === 'tampered'
					? `Tampered. ${data.reason}`
					: 'No credential found for this exact file. Previews and edited or re-encoded copies carry none; use the PNG from a paid render.';
	} catch (err) {
		verdict.dataset.status = 'error';
		verdict.textContent = `The check could not run: ${err.message}. Try again.`;
	}
}

function init() {
	buildChoice($('ps-layouts'), LAYOUTS, state.layout, (k) => {
		state.layout = k;
		rerenderPasses();
	});
	buildChoice($('ps-aspects'), ASPECTS, state.aspect, (k) => {
		state.aspect = k;
		rerenderPasses();
	});
	$('ps-csv').value = SAMPLE_CSV;

	const drop = $('ps-drop');
	const file = $('ps-file');
	drop.addEventListener('click', () => file.click());
	drop.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			file.click();
		}
	});
	drop.addEventListener('dragover', (e) => {
		e.preventDefault();
		drop.dataset.over = 'true';
	});
	drop.addEventListener('dragleave', () => delete drop.dataset.over);
	drop.addEventListener('drop', (e) => {
		e.preventDefault();
		delete drop.dataset.over;
		const f = e.dataTransfer?.files?.[0];
		if (f) loadGlb(f, f.name);
	});
	file.addEventListener('change', () => {
		const f = file.files?.[0];
		if (f) loadGlb(f, f.name);
		file.value = '';
	});
	$('ps-sample').addEventListener('click', fetchSample);

	let timer = 0;
	for (const id of ['ps-yaw', 'ps-elev']) {
		$(id).addEventListener('input', () => {
			clearTimeout(timer);
			timer = setTimeout(rerenderPasses, 250);
		});
	}
	$('ps-tabs').addEventListener('click', (e) => {
		const b = e.target.closest('button[data-view]');
		if (b) setView(b.dataset.view);
	});
	$('ps-preview').addEventListener('click', runPreview);
	$('ps-full').addEventListener('click', runFull);
	$('ps-error-dismiss').addEventListener('click', () => setView(state.view));
	$('ps-pay-close').addEventListener('click', () => setHidden('ps-pay', true));
	$('ps-copy-curl').addEventListener('click', async () => {
		try {
			await navigator.clipboard.writeText(curlFor(state.lastRequest || {}));
			$('ps-copy-curl').textContent = 'Copied';
		} catch {
			$('ps-copy-curl').textContent = 'Copy blocked by the browser';
		}
	});

	$('ps-csv-load').addEventListener('click', () => $('ps-csv-file').click());
	$('ps-csv-file').addEventListener('change', async () => {
		const f = $('ps-csv-file').files?.[0];
		if (f) $('ps-csv').value = await f.text();
		$('ps-csv-file').value = '';
	});
	$('ps-csv-sample').addEventListener('click', () => {
		$('ps-csv').value = SAMPLE_CSV;
	});
	$('ps-batch-run').addEventListener('click', runBatch);

	$('ps-verify-btn').addEventListener('click', () => $('ps-verify-file').click());
	$('ps-verify-file').addEventListener('change', () => {
		const f = $('ps-verify-file').files?.[0];
		if (f) verifyFile(f);
		$('ps-verify-file').value = '';
	});

	const q = new URLSearchParams(location.search);
	const glb = q.get('glb');
	if (q.get('prompt')) $('ps-prompt').value = q.get('prompt').slice(0, 600);
	if (glb && /^https:\/\//.test(glb)) {
		fetch(glb)
			.then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))))
			.then((b) => loadGlb(b, glb.split('/').pop() || 'model.glb'))
			.catch((err) => showError('That model link could not be loaded', `${err.message}. The host must allow cross-origin downloads, or drop the file instead.`));
	}
	showPanel('empty');
}

init();
