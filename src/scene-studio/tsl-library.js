// Scene Studio Nodes tab: the material library.
//
// The signed-in user's saved material graphs (api/material-library.js): save
// the current graph with a name, tags and a thumbnail from the live preview,
// search by name or tag, load one onto the canvas, apply one straight to the
// selected object, rename, delete, and copy a graph as JSON to share it. A
// pasted JSON graph loads the same way, so sharing works without an account.

import { migrateGraph, validateGraph } from './tsl-graph-schema.js';

const ENDPOINT = '/api/material-library';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Serialise a graph for sharing: stable, readable, without canvas positions it can rebuild. */
export function graphToJson(graph) {
	return JSON.stringify(graph, null, 1);
}

/** Parse pasted JSON into a graph the editor can load, or explain why not. */
export function parseGraphJson(text) {
	let raw;
	try {
		raw = JSON.parse(text);
	} catch {
		return { error: 'That is not valid JSON.' };
	}
	const graph = migrateGraph(raw?.graph && Array.isArray(raw.graph.nodes) ? raw.graph : raw);
	if (!graph.nodes.length) return { error: 'That JSON holds no material graph nodes.' };
	const res = validateGraph(graph, { requireOutput: false });
	if (!res.ok) return { error: `That graph is not valid: ${res.errors[0].message}` };
	return { graph };
}

async function copyText(text) {
	if (navigator.clipboard?.writeText) {
		await navigator.clipboard.writeText(text);
		return;
	}
	const area = Object.assign(document.createElement('textarea'), { value: text });
	area.style.position = 'fixed';
	area.style.opacity = '0';
	document.body.append(area);
	area.select();
	const ok = document.execCommand('copy');
	area.remove();
	if (!ok) throw new Error('The browser blocked the clipboard.');
}

/**
 * @param {HTMLElement} root
 * @param {object} opts
 * @param {() => object} opts.getGraph
 * @param {() => {ok:boolean, errors:Array}} opts.check validation of the current graph
 * @param {(graph:object, label:string) => void} opts.loadGraph
 * @param {(graph:object, name:string) => Promise<void>} opts.applyGraph
 * @param {() => boolean} opts.canApply
 * @param {() => Promise<string|null>} opts.captureThumbnail
 * @param {(message:string, kind?:'ok'|'error') => void} opts.notify
 */
export function createTslLibrary(root, opts) {
	let state = 'loading'; // loading | ready | signed-out | unavailable | error
	let message = '';
	let materials = [];
	let query = '';
	let renaming = null;
	let confirming = null;
	let searchTimer = null;
	let seq = 0;

	root.classList.add('tsl-library');
	root.innerHTML = `
		<div class="tsl-section-head"><h4 id="tsl-lib-title">Library</h4><span class="tsl-lib-count" aria-live="polite"></span></div>
		<form class="tsl-lib-save" novalidate>
			<label class="tsl-field"><span>Name</span><input name="name" maxlength="80" placeholder="Brushed steel" autocomplete="off"></label>
			<label class="tsl-field"><span>Tags</span><input name="tags" maxlength="120" placeholder="metal, worn" autocomplete="off"></label>
			<div class="tsl-row">
				<button type="submit" class="tsl-btn tsl-btn-primary tsl-lib-save-btn">Save to library</button>
				<button type="button" class="tsl-btn tsl-lib-copy-current">Copy JSON</button>
				<button type="button" class="tsl-btn tsl-lib-paste-toggle" aria-expanded="false">Paste JSON</button>
			</div>
			<p class="tsl-hint tsl-lib-save-note" aria-live="polite"></p>
		</form>
		<div class="tsl-lib-paste" hidden>
			<label class="tsl-field"><span>Paste a material graph</span><textarea rows="4" spellcheck="false" placeholder='{"version":2,"nodes":[...],"outputs":{...}}'></textarea></label>
			<div class="tsl-row"><button type="button" class="tsl-btn tsl-btn-primary tsl-lib-paste-load">Load onto canvas</button></div>
		</div>
		<label class="tsl-field tsl-lib-search"><span class="tsl-visually-hidden">Search your materials</span><input type="search" placeholder="Search by name or tag" aria-label="Search your materials"></label>
		<div class="tsl-lib-body" aria-labelledby="tsl-lib-title"></div>
	`;
	const body = root.querySelector('.tsl-lib-body');
	const form = root.querySelector('.tsl-lib-save');
	const saveBtn = root.querySelector('.tsl-lib-save-btn');
	const saveNote = root.querySelector('.tsl-lib-save-note');
	const count = root.querySelector('.tsl-lib-count');
	const search = root.querySelector('.tsl-lib-search input');
	const paste = root.querySelector('.tsl-lib-paste');
	const pasteToggle = root.querySelector('.tsl-lib-paste-toggle');

	async function request(method, { query: q, body: payload } = {}) {
		const url = q ? `${ENDPOINT}?${new URLSearchParams(q)}` : ENDPOINT;
		const res = await fetch(url, {
			method,
			credentials: 'same-origin',
			headers: payload ? { 'content-type': 'application/json' } : undefined,
			body: payload ? JSON.stringify(payload) : undefined,
		});
		const data = await res.json().catch(() => ({}));
		if (!res.ok) throw Object.assign(new Error(data.message || `The library answered HTTP ${res.status}.`), { status: res.status, code: data.error });
		return data;
	}

	/** A listed material's graph: the list leaves graphs out, so fetch it once by id. */
	async function graphOf(m) {
		if (!m.graph) m.graph = (await request('GET', { query: { id: m.id } })).material.graph;
		return migrateGraph(m.graph);
	}

	function classify(err) {
		if (err.status === 401) return ['signed-out', ''];
		if (err.status === 404) return ['unavailable', 'The material library is not available on this server yet. Copy JSON keeps a graph for now.'];
		if (err.status === 503) return ['unavailable', err.message];
		return ['error', err.message || 'Could not reach the library.'];
	}

	async function refresh() {
		const mine = ++seq;
		state = 'loading';
		render();
		try {
			const data = await request('GET', { query: query ? { q: query } : null });
			if (mine !== seq) return;
			materials = data.materials || [];
			state = 'ready';
		} catch (err) {
			if (mine !== seq) return;
			[state, message] = classify(err);
		}
		render();
	}

	function itemHtml(m) {
		const thumb = m.thumbnail ? `<img src="${esc(m.thumbnail)}" alt="" width="44" height="44" loading="lazy" decoding="async">` : '<span class="tsl-lib-thumb-empty" aria-hidden="true"></span>';
		const name = renaming === m.id
			? `<input class="tsl-lib-rename" value="${esc(m.name)}" maxlength="80" aria-label="New name for ${esc(m.name)}">`
			: `<button type="button" class="tsl-lib-name" data-act="load" title="Load onto the canvas">${esc(m.name)}</button>`;
		const del = confirming === m.id
			? `<button type="button" class="tsl-btn tsl-btn-danger" data-act="delete-confirm">Delete for good</button><button type="button" class="tsl-btn" data-act="delete-cancel">Keep</button>`
			: `<button type="button" class="tsl-btn" data-act="delete" aria-label="Delete ${esc(m.name)}">Delete</button>`;
		return `<li class="tsl-lib-item" data-id="${esc(m.id)}">
			<span class="tsl-lib-thumb">${thumb}</span>
			<div class="tsl-lib-meta">${name}
				<span class="tsl-lib-tags">${m.tags.length ? m.tags.map((t) => `<span class="tsl-tag">${esc(t)}</span>`).join('') : ''}<span class="tsl-lib-nodes">${m.node_count} nodes</span></span>
				<div class="tsl-lib-actions">
					<button type="button" class="tsl-btn" data-act="apply" ${opts.canApply() ? '' : 'disabled title="Select an object in the scene first"'} aria-label="Apply ${esc(m.name)} to the selected object">Apply</button>
					<button type="button" class="tsl-btn" data-act="rename" aria-label="Rename ${esc(m.name)}">Rename</button>
					<button type="button" class="tsl-btn" data-act="copy" aria-label="Copy ${esc(m.name)} as JSON">Copy JSON</button>
					${del}
				</div>
			</div>
		</li>`;
	}

	function render() {
		const signedIn = state === 'ready' || state === 'loading';
		saveBtn.disabled = state !== 'ready';
		search.disabled = state !== 'ready' && !(state === 'loading' && query);
		count.textContent = state === 'ready' ? `${materials.length}${materials.length === 1 ? ' material' : ' materials'}` : '';
		if (state === 'loading') {
			body.innerHTML = '<ul class="tsl-lib-list" aria-busy="true">' + '<li class="tsl-lib-item is-skeleton"><span class="tsl-lib-thumb"></span><div class="tsl-lib-meta"><span></span><span></span></div></li>'.repeat(3) + '</ul>';
		} else if (state === 'signed-out') {
			body.innerHTML = `<div class="tsl-state"><p>Sign in to keep materials in your library and use them in any scene.</p><a class="tsl-btn tsl-btn-primary" href="/login?next=${encodeURIComponent(location.pathname + location.search)}">Sign in</a></div>`;
		} else if (state === 'unavailable') {
			body.innerHTML = `<div class="tsl-state"><p>${esc(message)}</p><button type="button" class="tsl-btn" data-act="retry">Try again</button></div>`;
		} else if (state === 'error') {
			body.innerHTML = `<div class="tsl-state is-error" role="alert"><p>Could not load your library: ${esc(message)}</p><button type="button" class="tsl-btn" data-act="retry">Try again</button></div>`;
		} else if (!materials.length) {
			body.innerHTML = query
				? `<div class="tsl-state"><p>No saved material matches "${esc(query)}".</p><button type="button" class="tsl-btn" data-act="clear-search">Clear search</button></div>`
				: '<div class="tsl-state"><p>No saved materials yet. Build one above, name it, and press Save to library.</p></div>';
		} else {
			body.innerHTML = `<ul class="tsl-lib-list">${materials.map(itemHtml).join('')}</ul>`;
		}
		if (!signedIn && state !== 'loading') saveNote.textContent = state === 'signed-out' ? 'Saving needs a free three.ws account. Copy JSON works without one.' : '';
		const rename = body.querySelector('.tsl-lib-rename');
		if (rename) {
			rename.focus();
			rename.select();
		}
	}

	form.addEventListener('submit', async (ev) => {
		ev.preventDefault();
		const check = opts.check();
		if (!check.ok) {
			saveNote.textContent = `Fix the graph before saving: ${check.errors[0].message}`;
			return;
		}
		const nameInput = form.elements.namedItem('name');
		const tagsInput = form.elements.namedItem('tags');
		const name = nameInput.value.trim() || 'Untitled material';
		saveBtn.disabled = true;
		saveNote.textContent = 'Saving...';
		try {
			const thumbnail = await opts.captureThumbnail().catch(() => null);
			const data = await request('POST', { body: { name, tags: tagsInput.value, graph: opts.getGraph(), thumbnail } });
			materials = [{ ...data.material, graph: opts.getGraph() }, ...materials.filter((m) => m.id !== data.material.id)];
			saveNote.textContent = `Saved "${data.material.name}".`;
			nameInput.value = '';
			tagsInput.value = '';
			state = 'ready';
			render();
		} catch (err) {
			if (err.status === 401 || err.status === 404 || err.status === 503) {
				[state, message] = classify(err);
				render();
			}
			saveNote.textContent = `Not saved: ${err.message}`;
		} finally {
			saveBtn.disabled = state !== 'ready';
		}
	});

	root.querySelector('.tsl-lib-copy-current').addEventListener('click', async () => {
		try {
			await copyText(graphToJson(opts.getGraph()));
			opts.notify('Copied the graph as JSON.', 'ok');
		} catch (err) {
			opts.notify(`Could not copy: ${err.message}`, 'error');
		}
	});

	pasteToggle.addEventListener('click', () => {
		paste.hidden = !paste.hidden;
		pasteToggle.setAttribute('aria-expanded', String(!paste.hidden));
		if (!paste.hidden) paste.querySelector('textarea').focus();
	});
	root.querySelector('.tsl-lib-paste-load').addEventListener('click', () => {
		const area = paste.querySelector('textarea');
		const res = parseGraphJson(area.value);
		if (res.error) return opts.notify(res.error, 'error');
		opts.loadGraph(res.graph, 'Load pasted graph');
		area.value = '';
		paste.hidden = true;
		pasteToggle.setAttribute('aria-expanded', 'false');
		opts.notify('Loaded the pasted graph.', 'ok');
	});

	search.addEventListener('input', () => {
		clearTimeout(searchTimer);
		searchTimer = setTimeout(() => {
			query = search.value.trim();
			refresh();
		}, 250);
	});

	async function commitRename(id, value) {
		const m = materials.find((x) => x.id === id);
		renaming = null;
		const name = value.trim();
		if (!m || !name || name === m.name) return render();
		try {
			const data = await request('PATCH', { body: { id, name } });
			Object.assign(m, data.material);
			opts.notify(`Renamed to "${data.material.name}".`, 'ok');
		} catch (err) {
			opts.notify(`Could not rename: ${err.message}`, 'error');
		}
		render();
	}

	body.addEventListener('keydown', (ev) => {
		if (!ev.target.classList.contains('tsl-lib-rename')) return;
		const id = ev.target.closest('.tsl-lib-item').dataset.id;
		if (ev.key === 'Enter') {
			ev.preventDefault();
			commitRename(id, ev.target.value);
		} else if (ev.key === 'Escape') {
			renaming = null;
			render();
		}
	});
	body.addEventListener('focusout', (ev) => {
		if (ev.target.classList?.contains('tsl-lib-rename') && renaming) commitRename(renaming, ev.target.value);
	});

	body.addEventListener('click', async (ev) => {
		const btn = ev.target.closest('[data-act]');
		if (!btn) return;
		const act = btn.dataset.act;
		if (act === 'retry') return refresh();
		if (act === 'clear-search') {
			search.value = '';
			query = '';
			return refresh();
		}
		const id = btn.closest('.tsl-lib-item')?.dataset.id;
		const m = materials.find((x) => x.id === id);
		if (!m) return;
		if (act === 'load') {
			btn.disabled = true;
			try {
				opts.loadGraph(await graphOf(m), `Load "${m.name}"`);
				opts.notify(`Loaded "${m.name}" onto the canvas.`, 'ok');
			} catch (err) {
				opts.notify(`Could not load "${m.name}": ${err.message}`, 'error');
			} finally {
				btn.disabled = false;
			}
		} else if (act === 'apply') {
			btn.disabled = true;
			try {
				await opts.applyGraph(await graphOf(m), m.name);
			} catch (err) {
				opts.notify(`Could not apply "${m.name}": ${err.message}`, 'error');
			} finally {
				btn.disabled = !opts.canApply();
			}
		} else if (act === 'rename') {
			renaming = id;
			confirming = null;
			render();
		} else if (act === 'copy') {
			try {
				await copyText(graphToJson(await graphOf(m)));
				opts.notify(`Copied "${m.name}" as JSON.`, 'ok');
			} catch (err) {
				opts.notify(`Could not copy: ${err.message}`, 'error');
			}
		} else if (act === 'delete') {
			confirming = id;
			render();
			body.querySelector('[data-act="delete-cancel"]')?.focus();
		} else if (act === 'delete-cancel') {
			confirming = null;
			render();
		} else if (act === 'delete-confirm') {
			confirming = null;
			try {
				await request('DELETE', { query: { id } });
				materials = materials.filter((x) => x.id !== id);
				opts.notify(`Deleted "${m.name}".`, 'ok');
			} catch (err) {
				opts.notify(`Could not delete: ${err.message}`, 'error');
			}
			render();
		}
	});

	return { refresh, render };
}
