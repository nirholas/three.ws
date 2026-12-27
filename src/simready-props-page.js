/**
 * /simready/props: browse the open simulation-ready prop pack.
 *
 * Reads the public index the builder (scripts/simready-props/build.mjs)
 * publishes beside the assets in the bucket, so the page always shows exactly
 * the included assets and the run's real numbers. Search, class filter and
 * sort are client-side over that index and kept in the URL (?q=, ?class=,
 * ?sort=, ?asset=) so a filtered view or one prop can be linked.
 */

import { fetchFirst } from './shared/failover-fetch.js';

// The bucket answers on two storage frontends (path style and virtual-host
// style), so a stall on one still loads the index from the other.
const INDEX_URL = 'https://storage.googleapis.com/three-ws-avatar-reconstructions/simready-props/index.json';
const INDEX_PROVIDERS = [
	{ name: 'gcs-path', url: INDEX_URL, init: { cache: 'no-store' } },
	{
		name: 'gcs-host',
		url: 'https://three-ws-avatar-reconstructions.storage.googleapis.com/simready-props/index.json',
		init: { cache: 'no-store' },
	},
];
// Self-hosted copy (scripts/vendor-cdn.mjs); same bytes, so the SRI hash holds.
const MODEL_VIEWER_SRC = '/vendor/cdn/jsdelivr/npm/@google/model-viewer@4.4.0/dist/model-viewer.min.js';
const MODEL_VIEWER_SRI = 'sha384-wjsPzEO+lXOf7d9csIDfAQpPt2OKuUU3m0K9qsdKIuzX4N8czSF6hdh23eAbZa3p';

const $ = (name) => document.querySelector(`[data-sp="${name}"]`);
const els = {
	stats: $('stats'),
	q: $('q'),
	cls: $('class'),
	sort: $('sort'),
	count: $('count'),
	grid: $('grid'),
	notice: $('notice'),
	dialog: $('dialog'),
	viewer: $('viewer'),
	details: $('details'),
	close: $('close'),
};

let index = null;
let assets = [];

const esc = (s) =>
	String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (x, digits = 2) => (Number.isFinite(x) ? Number(x).toLocaleString('en-US', { maximumFractionDigits: digits }) : 'n/a');
const longest = (a) => (Array.isArray(a.size_m) ? Math.max(...a.size_m) : 0);
const dims = (a) => (Array.isArray(a.size_m) ? a.size_m.map((d) => num(d, 2)).join(' x ') + ' m' : 'n/a');
const massLabel = (kg) => (!Number.isFinite(kg) ? 'n/a' : kg < 1 ? `${num(kg * 1000, 0)} g` : `${num(kg, kg < 10 ? 2 : 1)} kg`);
const pct = (x) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : 'n/a');
const duration = (s) => (!Number.isFinite(s) ? 'n/a' : s < 90 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);

// ── data ─────────────────────────────────────────────────────────────────────

async function load() {
	showLoading();
	try {
		const { value: body } = await fetchFirst(INDEX_PROVIDERS, { timeoutMs: 10_000, label: 'the asset index' });
		if (!body || !Array.isArray(body.assets)) throw new Error('the index has no asset list');
		index = body;
		assets = body.assets;
		renderStats();
		renderClassOptions();
		readUrl();
		render();
		const open = new URLSearchParams(location.search).get('asset');
		if (open) {
			const a = assets.find((x) => x.id === open);
			if (a) openAsset(a, { push: false });
		}
	} catch (err) {
		showError(err);
	}
}

// ── states ───────────────────────────────────────────────────────────────────

function showLoading() {
	els.notice.hidden = true;
	els.grid.hidden = false;
	els.grid.setAttribute('aria-busy', 'true');
	els.grid.innerHTML = '<div class="skel skel-card"></div>'.repeat(8);
	els.count.textContent = 'Loading the pack';
}

function showError(err) {
	els.grid.hidden = true;
	els.grid.setAttribute('aria-busy', 'false');
	els.stats.innerHTML = '';
	els.count.textContent = '';
	els.notice.hidden = false;
	els.notice.innerHTML = `<div class="notice error" role="alert">
		<h2>The pack could not be loaded</h2>
		<p>We could not read the pack index (${esc(err.message)}). Check your connection and try again, or open the index directly.</p>
		<div class="row">
			<button type="button" class="btn btn-primary" data-sp-retry>Try again</button>
			<a class="btn" href="${INDEX_URL}" target="_blank" rel="noopener">Open the index</a>
		</div>
	</div>`;
	els.notice.querySelector('[data-sp-retry]').addEventListener('click', load);
}

function showEmpty(filtered) {
	els.grid.hidden = true;
	els.notice.hidden = false;
	els.notice.innerHTML = filtered
		? `<div class="notice">
			<h2>No props match</h2>
			<p>Nothing in the pack matches ${els.q.value.trim() ? `"${esc(els.q.value.trim())}"` : 'this filter'}${els.cls.value ? ` in ${esc(els.cls.value)}` : ''}. Try a broader word or another class.</p>
			<div class="row"><button type="button" class="btn btn-primary" data-sp-clear>Clear search and filter</button></div>
		</div>`
		: `<div class="notice">
			<h2>The first props are still being built</h2>
			<p>The builder makes one prop at a time and only while no visitor is waiting for Forge, so the pack fills up over a few days.
			Come back soon, or make your own prop with Forge now.</p>
			<div class="row"><a class="btn btn-primary" href="/forge">Open Forge</a><a class="btn" href="/docs/simready-prop-pack">How the pack is made</a></div>
		</div>`;
	els.notice.querySelector('[data-sp-clear]')?.addEventListener('click', () => {
		els.q.value = '';
		els.cls.value = '';
		writeUrl();
		render();
		els.q.focus();
	});
}

// ── rendering ────────────────────────────────────────────────────────────────

function renderStats() {
	const s = index.stats || {};
	const items = [
		[num(assets.length, 0), `props in the pack, of ${num(s.objects, 0)} planned`],
		[pct(s.pass_rate), `pass rate (${num(s.included, 0)} kept, ${num(s.excluded, 0)} excluded)`],
		[num(new Set(assets.map((a) => a.class)).size, 0), 'object classes'],
		[duration(s.median_asset_seconds), 'median time per prop, end to end'],
		['CC0 1.0', 'public domain dedication'],
	];
	els.stats.innerHTML = items.map(([b, span]) => `<li class="stat"><b>${esc(b)}</b><span>${esc(span)}</span></li>`).join('');
}

function renderClassOptions() {
	const counts = new Map();
	for (const a of assets) counts.set(a.class, (counts.get(a.class) || 0) + 1);
	const opts = [...counts.entries()].sort(([x], [y]) => x.localeCompare(y));
	els.cls.innerHTML =
		'<option value="">All classes</option>' + opts.map(([c, n]) => `<option value="${esc(c)}">${esc(c)} (${n})</option>`).join('');
}

const SORTS = {
	name: (x, y) => x.name.localeCompare(y.name),
	class: (x, y) => x.class.localeCompare(y.class) || x.name.localeCompare(y.name),
	mass: (x, y) => (y.mass_kg ?? 0) - (x.mass_kg ?? 0),
	size: (x, y) => longest(y) - longest(x),
	triangles: (x, y) => (y.triangles ?? 0) - (x.triangles ?? 0),
	quality: (x, y) => (y.quality_score ?? 0) - (x.quality_score ?? 0),
};

function filtered() {
	const words = els.q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
	const cls = els.cls.value;
	return assets
		.filter((a) => !cls || a.class === cls)
		.filter((a) => {
			if (!words.length) return true;
			const hay = `${a.name} ${a.prompt} ${a.class} ${a.material || ''} ${a.id}`.toLowerCase();
			return words.every((w) => hay.includes(w));
		})
		.sort(SORTS[els.sort.value] || SORTS.name);
}

function card(a) {
	return `<button type="button" class="card" data-id="${esc(a.id)}" aria-label="Preview ${esc(a.name)} in 3D">
		<img class="thumb" src="${esc(a.files.preview)}" alt="${esc(a.name)}, rendered preview" loading="lazy" decoding="async" width="384" height="384" />
		<span class="body">
			<span class="title">${esc(a.name)}</span>
			<span class="meta"><span class="chip">${esc(a.class)}</span><span>${massLabel(a.mass_kg)}</span><span>${num(longest(a), 2)} m</span></span>
		</span>
	</button>`;
}

function render() {
	if (!index) return;
	els.grid.setAttribute('aria-busy', 'false');
	if (!assets.length) {
		els.count.textContent = '';
		showEmpty(false);
		return;
	}
	const list = filtered();
	els.count.textContent =
		list.length === assets.length ? `Showing all ${assets.length} props` : `Showing ${list.length} of ${assets.length} props`;
	if (!list.length) {
		showEmpty(true);
		return;
	}
	els.notice.hidden = true;
	els.grid.hidden = false;
	els.grid.innerHTML = list.map(card).join('');
}

// ── the preview dialog ───────────────────────────────────────────────────────

let viewerReady = null;
function loadModelViewer() {
	if (customElements.get('model-viewer')) return Promise.resolve();
	if (!viewerReady) {
		viewerReady = new Promise((resolve, reject) => {
			const s = document.createElement('script');
			s.type = 'module';
			s.src = MODEL_VIEWER_SRC;
			s.integrity = MODEL_VIEWER_SRI;
			s.crossOrigin = 'anonymous';
			s.onload = () => customElements.whenDefined('model-viewer').then(resolve);
			s.onerror = () => {
				viewerReady = null;
				reject(new Error('the 3D viewer could not be loaded'));
			};
			document.head.appendChild(s);
		});
	}
	return viewerReady;
}

function detailsHtml(a) {
	const v = a.validators || {};
	const rows = [
		['Class', esc(a.class)],
		['Size (bounding box)', esc(dims(a))],
		['Mass', `${esc(massLabel(a.mass_kg))} <span style="color:var(--muted)">(${esc(a.material || 'material n/a')}, ${num(a.density_kg_m3, 0)} kg/m&sup3;)</span>`],
		['Collision', `${num(a.collision_hulls, 0)} convex hulls (CoACD ${esc(v.coacd || '')})`],
		['Triangles', num(a.triangles, 0)],
		['Judge score', Number.isFinite(a.quality_score) ? `${a.quality_score} / 100` : 'n/a'],
		['Seed', esc(a.seed)],
		['Validators', `OpenUSD ${esc(v.openusd || '')} usdchecker (${num(v.usdchecker_validators, 0)} validators), NVIDIA Asset Validator ${esc(v.asset_validator || '')} (${num(v.asset_validator_rules, 0)} rules): zero errors`],
	];
	const f = a.files || {};
	const dl = [
		['usd_zip', 'OpenUSD package', `${a.id}-usd.zip`, 'btn-primary'],
		['usdz', 'USDZ', `${a.id}.usdz`, ''],
		['glb', 'GLB', `${a.id}.glb`, ''],
		['report', 'Validator report', `${a.id}-report.json`, ''],
	].filter(([k]) => f[k]);
	return `<h2 id="sp-dlg-title">${esc(a.name)}</h2>
		<p class="prompt">Prompt: "${esc(a.prompt)}"</p>
		<table><tbody>${rows.map(([k, val]) => `<tr><th scope="row">${k}</th><td>${val}</td></tr>`).join('')}</tbody></table>
		<div class="downloads">${dl
			.map(([k, label, name, cls]) => `<a class="btn btn-sm ${cls}" href="${esc(f[k])}" download="${esc(name)}">${label}</a>`)
			.join('')}</div>
		<p class="fineprint">CC0 1.0: use it for anything, no attribution needed. Stage units are meters, Z up.
		<a href="?asset=${encodeURIComponent(a.id)}" data-sp-link>Link to this prop</a>.</p>`;
}

async function openAsset(a, { push = true } = {}) {
	els.details.innerHTML = detailsHtml(a);
	els.viewer.innerHTML = `<img loading="lazy" decoding="async" src="${esc(a.files.preview)}" alt="${esc(a.name)}, rendered preview" /><span class="vstate" role="status">Loading the 3D model</span>`;
	if (!els.dialog.open) els.dialog.showModal();
	if (push) {
		const p = new URLSearchParams(location.search);
		p.set('asset', a.id);
		history.pushState({ asset: a.id }, '', `${location.pathname}?${p}`);
	}
	const state = els.viewer.querySelector('.vstate');
	try {
		await loadModelViewer();
		if (!els.dialog.open || !els.details.querySelector('h2') || els.details.querySelector('h2').textContent !== a.name) return;
		const mv = document.createElement('model-viewer');
		mv.setAttribute('src', a.files.glb);
		mv.setAttribute('alt', `${a.name}, 3D model`);
		mv.setAttribute('camera-controls', '');
		mv.setAttribute('auto-rotate', '');
		mv.setAttribute('shadow-intensity', '0.8');
		mv.setAttribute('environment-image', 'neutral');
		mv.setAttribute('interaction-prompt', 'none');
		mv.setAttribute('crossorigin', 'anonymous');
		mv.style.opacity = '0';
		mv.style.transition = 'opacity 0.25s';
		mv.addEventListener('load', () => {
			mv.style.opacity = '1';
			els.viewer.querySelector('img')?.remove();
			state.textContent = 'Drag to orbit, scroll to zoom';
		});
		mv.addEventListener('error', () => {
			state.textContent = 'The 3D model did not load; the preview image is shown. The GLB download still works.';
		});
		els.viewer.appendChild(mv);
	} catch (err) {
		state.textContent = `${err.message}; the preview image is shown.`;
	}
}

function closeDialog({ push = true } = {}) {
	if (els.dialog.open) els.dialog.close();
	els.viewer.innerHTML = '';
	if (push && new URLSearchParams(location.search).has('asset')) {
		const p = new URLSearchParams(location.search);
		p.delete('asset');
		history.pushState({}, '', `${location.pathname}${p.toString() ? `?${p}` : ''}`);
	}
}

// ── URL state ────────────────────────────────────────────────────────────────

function readUrl() {
	const p = new URLSearchParams(location.search);
	els.q.value = p.get('q') || '';
	const cls = p.get('class') || '';
	els.cls.value = [...els.cls.options].some((o) => o.value === cls) ? cls : '';
	const sort = p.get('sort') || 'name';
	els.sort.value = SORTS[sort] ? sort : 'name';
}

function writeUrl() {
	const p = new URLSearchParams(location.search);
	const set = (k, v, dflt = '') => (v && v !== dflt ? p.set(k, v) : p.delete(k));
	set('q', els.q.value.trim());
	set('class', els.cls.value);
	set('sort', els.sort.value, 'name');
	history.replaceState(history.state, '', `${location.pathname}${p.toString() ? `?${p}` : ''}`);
}

// ── events ───────────────────────────────────────────────────────────────────

let typing = 0;
els.q.addEventListener('input', () => {
	clearTimeout(typing);
	typing = setTimeout(() => {
		writeUrl();
		render();
	}, 120);
});
els.cls.addEventListener('change', () => {
	writeUrl();
	render();
});
els.sort.addEventListener('change', () => {
	writeUrl();
	render();
});
els.grid.addEventListener('click', (e) => {
	const btn = e.target.closest('.card');
	const a = btn && assets.find((x) => x.id === btn.dataset.id);
	if (a) openAsset(a);
});
els.close.addEventListener('click', () => closeDialog());
els.dialog.addEventListener('cancel', (e) => {
	e.preventDefault();
	closeDialog();
});
els.dialog.addEventListener('click', (e) => {
	if (e.target === els.dialog) closeDialog();
});
els.details.addEventListener('click', (e) => {
	const link = e.target.closest('[data-sp-link]');
	if (!link) return;
	e.preventDefault();
	const url = new URL(link.getAttribute('href'), location.href).href;
	navigator.clipboard?.writeText(url).then(
		() => {
			link.textContent = 'Link copied';
		},
		() => {
			location.href = url;
		},
	);
});
window.addEventListener('popstate', () => {
	if (!index) return;
	readUrl();
	render();
	const id = new URLSearchParams(location.search).get('asset');
	const a = id && assets.find((x) => x.id === id);
	if (a) openAsset(a, { push: false });
	else closeDialog({ push: false });
});
document.addEventListener('keydown', (e) => {
	if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
	const t = e.target;
	if (t instanceof HTMLElement && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName))) return;
	if (els.dialog.open) return;
	e.preventDefault();
	els.q.focus();
});

load();
