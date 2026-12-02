// /workspace: the team asset library.
//
// Left: the caller's workspaces, a create form, and (for the owner) the roster
// and invite links. Middle: search and filters over the active workspace's
// assets. Right: one asset with every immutable version, its lineage, and the
// scenes that use it with how current each one is. All data comes from
// /api/workspaces (api/_lib/asset-store/routes.js) through ./client.js.

import * as api from './client.js';
import { getMe } from '../account.js';
import { thumbnailFor } from './thumbnail.js';
import { h, errText } from './dom.js';
import { toast, toastError } from '../shared/toast.js';

const $ = (id) => document.getElementById(id);

const el = {
	main: $('ws-main'), list: $('ws-list'), create: $('ws-create'), newName: $('ws-new-name'), members: $('ws-members'),
	q: $('ws-q'), cls: $('ws-class'), license: $('ws-license'), min: $('ws-min'), max: $('ws-max'), addOpen: $('ws-add-open'),
	note: $('ws-note'), grid: $('ws-grid'), detail: $('ws-detail'),
	dialog: $('ws-dialog'), form: $('ws-dialog-form'), title: $('ws-dialog-title'), fName: $('ws-f-name'), fUrl: $('ws-f-url'),
	fFile: $('ws-f-file'), fClass: $('ws-f-class'), fLicense: $('ws-f-license'), fTags: $('ws-f-tags'), fLabel: $('ws-f-label'),
	fNote: $('ws-f-note'), fAttr: $('ws-f-attr'), fError: $('ws-f-error'), fSubmit: $('ws-f-submit'), fCancel: $('ws-f-cancel'),
};

const state = { workspaces: [], ws: null, detail: null, assetId: null, searchToken: 0, dialog: null };

const ago = (iso) => {
	const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
	if (s < 60) return 'just now';
	const units = [[86400, 'd'], [3600, 'h'], [60, 'm']];
	for (const [n, u] of units) if (s >= n) return `${Math.floor(s / n)}${u} ago`;
	return 'just now';
};
const bytes = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const polys = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k tris` : `${n} tris`);

function setUrl() {
	const u = new URL(location.href);
	if (state.ws) u.searchParams.set('ws', state.ws.id);
	else u.searchParams.delete('ws');
	if (state.assetId) u.searchParams.set('asset', state.assetId);
	else u.searchParams.delete('asset');
	history.replaceState(null, '', u);
}

// ---- Workspaces ---------------------------------------------------------------

function renderSkeletonList() {
	el.list.replaceChildren(...[0, 1].map(() => h('li', {}, h('div', { class: 'ws-skel' }))));
}

function renderWorkspaces() {
	el.list.replaceChildren(
		...state.workspaces.map((w) =>
			h('li', {}, h('button', { type: 'button', 'aria-current': state.ws?.id === w.id ? 'true' : 'false', onclick: () => openWorkspace(w.id) },
				h('span', {}, w.name),
				h('span', { class: 'ws-meta' }, `${w.asset_count} ${w.asset_count === 1 ? 'asset' : 'assets'}`))),
		),
	);
}

async function loadWorkspaces(preferId) {
	renderSkeletonList();
	try {
		state.workspaces = await api.listWorkspaces();
	} catch (err) {
		el.list.replaceChildren(h('li', { class: 'ws-note' }, errText(err)));
		return;
	}
	renderWorkspaces();
	const pick = state.workspaces.find((w) => w.id === preferId) || state.workspaces[0];
	if (pick) await openWorkspace(pick.id);
	else renderNoWorkspace();
}

function renderNoWorkspace() {
	state.ws = null;
	el.addOpen.disabled = true;
	el.members.hidden = true;
	closeDetail();
	el.note.textContent = '';
	el.grid.replaceChildren(h('div', { class: 'ws-state' }, h('strong', {}, 'Create your first workspace'), h('span', {}, 'A workspace is a shared library. Name one on the left, then add models to it and invite your team.')));
}

async function openWorkspace(id) {
	const seq = ++state.searchToken;
	closeDetail();
	renderSkeletonGrid();
	let data;
	try {
		data = await api.getWorkspace(id);
	} catch (err) {
		renderGridError(err, () => openWorkspace(id));
		return;
	}
	if (seq !== state.searchToken) return;
	state.ws = { ...data.workspace, can: data.can, facets: data.facets };
	el.addOpen.disabled = !data.can.write;
	el.addOpen.title = data.can.write ? '' : 'Viewers can browse and use assets but not add them.';
	fillFacets(data.facets);
	renderWorkspaces();
	renderMembers();
	setUrl();
	await runSearch();
	const want = new URL(location.href).searchParams.get('asset');
	if (want) openAsset(want);
}

function fillFacets(facets) {
	const keep = [el.cls.value, el.license.value];
	const fill = (select, any, rows) => {
		select.replaceChildren(h('option', { value: '' }, any), ...rows.map((r) => h('option', { value: r.value }, `${r.value} (${r.count})`)));
	};
	fill(el.cls, 'Any class', facets.classes);
	fill(el.license, 'Any license', facets.licenses);
	el.cls.value = keep[0];
	el.license.value = keep[1];
}

// ---- Members and invites ------------------------------------------------------

async function renderMembers() {
	const ws = state.ws;
	el.members.hidden = false;
	el.members.replaceChildren(h('h2', {}, 'Members'), h('div', { class: 'ws-skel', style: 'height:56px;border-radius:10px' }));
	let members;
	try {
		members = await api.listMembers(ws.id);
	} catch (err) {
		el.members.replaceChildren(h('h2', {}, 'Members'), h('p', { class: 'ws-note' }, errText(err)));
		return;
	}
	if (state.ws?.id !== ws.id) return;
	const manage = ws.can.manage;
	const rows = members.map((m) => {
		const roleCell = manage && m.role !== 'owner'
			? h('select', { 'aria-label': `Role of ${m.display_name || m.email}`, onchange: async (e) => {
				try { await api.setMemberRole(ws.id, m.user_id, e.target.value); toast('Role updated'); } catch (err) { toastError(errText(err)); renderMembers(); }
			} }, ...['editor', 'viewer'].map((r) => h('option', { value: r, selected: r === m.role }, r)))
			: h('span', { class: 'ws-chip' }, m.role);
		const remove = manage && m.role !== 'owner'
			? h('button', { type: 'button', class: 'ws-btn ws-small ws-danger', 'aria-label': `Remove ${m.display_name || m.email}`, onclick: async () => {
				try { await api.removeMember(ws.id, m.user_id); renderMembers(); } catch (err) { toastError(errText(err)); }
			} }, 'Remove')
			: null;
		return h('li', {}, h('span', {}, m.display_name || m.email), roleCell, remove);
	});
	const parts = [h('h2', {}, 'Members'), h('ul', {}, ...rows)];
	if (manage) parts.push(inviteBox(ws));
	else parts.push(h('button', { type: 'button', class: 'ws-btn ws-small ws-danger', onclick: () => leave(ws) }, 'Leave workspace'));
	el.members.replaceChildren(...parts);
}

function inviteBox(ws) {
	const role = h('select', { 'aria-label': 'Invite role' }, h('option', { value: 'editor' }, 'editor'), h('option', { value: 'viewer' }, 'viewer'));
	const out = h('p', { class: 'ws-link', id: 'ws-invite-out', 'aria-live': 'polite' });
	const mint = h('button', { type: 'button', class: 'ws-btn', onclick: async () => {
		mint.disabled = true;
		try {
			const inv = await api.createInvite(ws.id, role.value);
			const url = new URL(inv.path, location.origin).href;
			out.textContent = url;
			try { await navigator.clipboard.writeText(url); toast('Invite link copied'); } catch { toast('Invite link ready'); }
		} catch (err) { toastError(errText(err)); } finally { mint.disabled = false; }
	} }, 'Create link');
	const revoke = h('button', { type: 'button', class: 'ws-btn ws-small ws-danger', onclick: async () => {
		try { await api.revokeInvites(ws.id); out.textContent = ''; toast('Every invite link is revoked'); } catch (err) { toastError(errText(err)); }
	} }, 'Revoke all links');
	return h('div', { class: 'ws-invite' }, h('span', { class: 'ws-lbl' }, 'Invite by link (14 days)'), h('div', { class: 'ws-row' }, role, mint), out, revoke);
}

async function leave(ws) {
	try {
		const me = await getMe();
		if (!me) return;
		await api.removeMember(ws.id, me.id);
		toast(`You left ${ws.name}`);
		await loadWorkspaces();
	} catch (err) { toastError(errText(err)); }
}

// ---- Search -------------------------------------------------------------------

function renderSkeletonGrid() {
	el.note.textContent = '';
	el.grid.replaceChildren(...Array.from({ length: 8 }, () => h('div', { class: 'ws-skel-card', 'aria-hidden': 'true' })));
}

function renderGridError(err, retry) {
	el.grid.replaceChildren(h('div', { class: 'ws-state is-error' }, h('strong', {}, 'Could not load the library'), h('span', {}, errText(err)), h('button', { type: 'button', class: 'ws-btn', onclick: retry }, 'Try again')));
}

async function runSearch() {
	const ws = state.ws;
	if (!ws) return;
	const seq = ++state.searchToken;
	renderSkeletonGrid();
	try {
		const out = await api.searchAssets(ws.id, { q: el.q.value.trim(), class: el.cls.value, license: el.license.value, min_polycount: el.min.value, max_polycount: el.max.value });
		if (seq !== state.searchToken) return;
		renderAssets(out);
	} catch (err) {
		if (seq === state.searchToken) renderGridError(err, runSearch);
	}
}

function card(a) {
	const thumb = a.thumbnail_url
		? h('img', { src: a.thumbnail_url, alt: '', loading: 'lazy', width: 400, height: 300 })
		: h('span', { class: 'ws-initial', 'aria-hidden': 'true' }, a.name.slice(0, 1).toUpperCase());
	return h('button', { type: 'button', class: 'ws-card', 'data-asset': a.id, 'aria-current': state.assetId === a.id ? 'true' : 'false', onclick: () => openAsset(a.id) },
		h('span', { class: 'ws-thumb' }, thumb),
		h('span', { class: 'ws-card-body' },
			h('span', { class: 'ws-card-name' }, a.name),
			h('span', { class: 'ws-card-sub' }, h('span', {}, a.class), h('span', {}, `v${a.latest_version}`), h('span', {}, polys(a.polycount || 0))),
			h('span', { class: 'ws-card-sub' }, h('span', {}, a.license))));
}

function renderAssets({ mode, total, results }) {
	const filtering = el.q.value.trim() || el.cls.value || el.license.value || el.min.value || el.max.value;
	if (!results.length) {
		el.note.textContent = '';
		el.grid.replaceChildren(filtering
			? h('div', { class: 'ws-state' }, h('strong', {}, 'Nothing matches'), h('span', {}, 'Loosen a filter or search for a different word.'))
			: h('div', { class: 'ws-state' }, h('strong', {}, 'This library is empty'), h('span', {}, state.ws.can.write ? 'Add a model by link or upload. Every upload becomes version 1.' : 'Ask an editor to add models.'),
				state.ws.can.write ? h('button', { type: 'button', class: 'ws-btn ws-primary', onclick: () => openDialog('new') }, 'Add the first asset') : null));
		return;
	}
	el.note.textContent = `${total} ${total === 1 ? 'asset' : 'assets'}${mode === 'hybrid' ? ', ranked by words and meaning' : mode === 'text' ? ', ranked by words' : ''}`;
	el.grid.replaceChildren(...results.map(card));
}

let debounce = 0;
const later = () => { clearTimeout(debounce); debounce = setTimeout(runSearch, 250); };
el.q.addEventListener('input', later);
el.min.addEventListener('input', later);
el.max.addEventListener('input', later);
el.cls.addEventListener('change', runSearch);
el.license.addEventListener('change', runSearch);

// ---- Detail -------------------------------------------------------------------

function closeDetail() {
	state.assetId = null;
	state.detail = null;
	el.detail.hidden = true;
	el.main.classList.remove('has-detail');
	for (const c of el.grid.querySelectorAll('.ws-card')) c.setAttribute('aria-current', 'false');
}

function lineageRows(lineage) {
	const rows = [];
	if (lineage?.forge_prompt) rows.push(['Generated from the prompt', `"${lineage.forge_prompt}"`]);
	if (lineage?.scan_source) rows.push(['Scanned from', lineage.scan_source]);
	if (lineage?.catalog_id) rows.push(['Catalog model', lineage.catalog_id]);
	if (lineage?.remix_parent?.asset_id) rows.push(['Remix of', `${lineage.remix_parent.asset_id}${lineage.remix_parent.version ? ` v${lineage.remix_parent.version}` : ''}`]);
	if (lineage?.source_url) rows.push(['Source', lineage.source_url]);
	return rows;
}

function versionRow(v, latest) {
	const lin = lineageRows(v.lineage);
	return h('li', { class: 'ws-ver' },
		h('div', { class: 'ws-ver-top' }, h('strong', {}, `v${v.version}${v.label ? ` ${v.label}` : ''}`), v.version === latest ? h('span', { class: 'ws-chip is-current' }, 'latest') : null),
		h('small', {}, `${ago(v.created_at)} · ${polys(v.polycount)} · ${bytes(v.size_bytes)} · ${v.license}`),
		v.note ? h('span', {}, v.note) : null,
		...lin.map(([k, val]) => h('small', {}, `${k}: ${val}`)),
		v.attribution ? h('small', {}, `Credit: ${v.attribution}`) : null,
		h('div', { class: 'ws-links' },
			h('a', { href: v.glb_url, download: '', rel: 'noopener' }, 'Download GLB'),
			h('a', { href: `/scene?model=${encodeURIComponent(v.glb_url)}` }, 'Open in Scene Studio')));
}

const STATE_LABEL = { current: 'Up to date', update_available: 'Update available', repin_needed: 'Differs from its pin', newer_exists: 'Pinned, newer exists' };

function refRow(r) {
	const tone = r.state === 'update_available' || r.state === 'repin_needed' ? 'is-update' : r.state === 'current' ? 'is-current' : '';
	return h('li', { class: 'ws-ref' },
		h('div', { class: 'ws-ref-top' }, h('strong', {}, r.scene_label || r.scene_key), h('span', { class: `ws-chip ${tone}` }, STATE_LABEL[r.state] || r.state)),
		h('small', {}, `${r.surface} · ${r.policy === 'pinned' ? `pinned to v${r.pinned_version}` : 'follows latest'} · showing v${r.applied_version}`));
}

async function openAsset(assetId) {
	const ws = state.ws;
	if (!ws) return;
	state.assetId = assetId;
	el.main.classList.add('has-detail');
	el.detail.hidden = false;
	el.detail.replaceChildren(h('div', { class: 'ws-skel', style: 'height:180px;border-radius:12px' }), h('div', { class: 'ws-skel', style: 'height:80px;border-radius:12px' }));
	for (const c of el.grid.querySelectorAll('.ws-card')) c.setAttribute('aria-current', c.dataset.asset === assetId ? 'true' : 'false');
	setUrl();
	let asset;
	let refs;
	try {
		[asset, refs] = await Promise.all([api.getAsset(ws.id, assetId), api.listReferences(ws.id, assetId)]);
	} catch (err) {
		el.detail.replaceChildren(h('div', { class: 'ws-state is-error' }, h('strong', {}, 'Could not open this asset'), h('span', {}, errText(err)), h('button', { type: 'button', class: 'ws-btn', onclick: () => openAsset(assetId) }, 'Try again')));
		return;
	}
	if (state.assetId !== assetId) return;
	state.detail = asset;
	renderDetail(asset, refs);
}

function renderDetail(asset, refs) {
	const ws = state.ws;
	const newest = asset.versions[0];
	const thumb = newest?.thumbnail_url ? h('img', { src: newest.thumbnail_url, alt: `${asset.name} preview` }) : h('span', { class: 'ws-initial', 'aria-hidden': 'true' }, asset.name.slice(0, 1).toUpperCase());
	const edit = ws.can.write ? editForm(asset) : null;
	el.detail.replaceChildren(...[
		h('div', { class: 'ws-head' }, h('h2', {}, asset.name), h('button', { type: 'button', class: 'ws-btn ws-small', 'aria-label': 'Close details', onclick: () => { closeDetail(); setUrl(); } }, 'Close')),
		h('div', { class: 'ws-thumb' }, thumb),
		h('div', { class: 'ws-facts' }, h('span', { class: 'ws-chip' }, asset.class), h('span', { class: 'ws-chip' }, asset.license), ...asset.tags.map((t) => h('span', { class: 'ws-chip' }, `#${t}`)), asset.archived_at ? h('span', { class: 'ws-chip is-missing' }, 'archived') : null),
		asset.description ? h('p', { class: 'ws-desc' }, asset.description) : null,
		h('div', { class: 'ws-links' },
			newest ? h('a', { href: `/scene?model=${encodeURIComponent(newest.glb_url)}&name=${encodeURIComponent(asset.name)}` }, 'Scene Studio') : null,
			newest ? h('a', { href: `/product-shots?glb=${encodeURIComponent(newest.glb_url)}` }, 'Product Shots') : null,
			newest ? h('a', { href: `/synthetic?glb=${encodeURIComponent(newest.glb_url)}` }, 'Synthetic Data') : null),
		ws.can.write ? h('button', { type: 'button', class: 'ws-btn ws-primary', onclick: () => openDialog('version') }, 'Publish a new version') : null,
		h('section', {}, h('h3', {}, 'Versions'), h('ul', { class: 'ws-vers' }, ...asset.versions.map((v) => versionRow(v, asset.latest_version)))),
		h('section', {}, h('h3', {}, 'Used in'),
			refs.length ? h('ul', { class: 'ws-refs' }, ...refs.map(refRow)) : h('p', { class: 'ws-desc' }, 'No scene uses this asset yet. Add it from the Assets tab in Scene Studio.')),
		edit,
	].filter(Boolean));
}

function editForm(asset) {
	const name = h('input', { value: asset.name, maxlength: 120, 'aria-label': 'Name' });
	const cls = h('select', { 'aria-label': 'Class' }, ...api.CLASSES.map((c) => h('option', { value: c, selected: c === asset.class }, c)));
	const tags = h('input', { value: asset.tags.join(', '), 'aria-label': 'Tags' });
	const desc = h('textarea', { rows: 3, maxlength: 2000, 'aria-label': 'Description' }, asset.description);
	const save = h('button', { type: 'submit', class: 'ws-btn ws-primary' }, 'Save changes');
	const archive = h('button', { type: 'button', class: 'ws-btn ws-danger', onclick: async () => {
		try {
			await api.patchAsset(state.ws.id, asset.id, { archived: !asset.archived_at });
			toast(asset.archived_at ? 'Asset restored' : 'Asset archived. Scenes that use it keep working.');
			await openWorkspace(state.ws.id);
		} catch (err) { toastError(errText(err)); }
	} }, asset.archived_at ? 'Restore' : 'Archive');
	return h('details', { class: 'ws-edit' }, h('summary', {}, 'Edit details'),
		h('form', { class: 'ws-edit', onsubmit: async (e) => {
			e.preventDefault();
			save.disabled = true;
			try {
				await api.patchAsset(state.ws.id, asset.id, { name: name.value, class: cls.value, tags: tags.value.split(',').map((t) => t.trim()).filter(Boolean), description: desc.value });
				toast('Saved');
				await runSearch();
				await openAsset(asset.id);
			} catch (err) { toastError(errText(err)); } finally { save.disabled = false; }
		} }, name, cls, tags, desc, save), archive);
}

// ---- Add asset and publish version --------------------------------------------

function openDialog(mode) {
	state.dialog = mode;
	const isNew = mode === 'new';
	el.title.textContent = isNew ? 'Add asset' : `Publish a new version of ${state.detail?.name || 'this asset'}`;
	el.fSubmit.textContent = isNew ? 'Add asset' : 'Publish version';
	for (const n of el.form.querySelectorAll('[data-only="new"]')) n.hidden = !isNew;
	el.fClass.replaceChildren(...api.CLASSES.map((c) => h('option', { value: c }, c)));
	el.form.reset();
	if (!isNew && state.detail) {
		el.fClass.value = state.detail.class;
		el.fLicense.value = state.detail.versions[0]?.license || state.detail.license;
	}
	el.fClass.disabled = !isNew;
	el.fError.textContent = '';
	el.dialog.showModal();
	(isNew ? el.fName : el.fUrl).focus();
}

el.addOpen.addEventListener('click', () => openDialog('new'));
el.fCancel.addEventListener('click', () => el.dialog.close());

el.form.addEventListener('submit', async (e) => {
	e.preventDefault();
	const ws = state.ws;
	const file = el.fFile.files[0];
	const url = el.fUrl.value.trim();
	el.fError.textContent = '';
	if (!file && !url) { el.fError.textContent = 'Paste a public .glb link or choose a file.'; return; }
	if (file && url) { el.fError.textContent = 'Use either a link or a file, not both.'; return; }
	if (state.dialog === 'new' && !el.fName.value.trim()) { el.fError.textContent = 'Give the asset a name.'; return; }
	el.fSubmit.disabled = true;
	el.fSubmit.textContent = file ? 'Uploading' : 'Fetching and checking the model';
	try {
		const source = file ? await api.uploadGlb(ws.id, file) : { url };
		const thumbnail_data_url = await thumbnailFor({ file, url });
		const fields = { thumbnail_data_url, label: el.fLabel.value.trim() || undefined, note: el.fNote.value.trim() || undefined, license: el.fLicense.value.trim() || undefined, attribution: el.fAttr.value.trim() || undefined, lineage: url ? { source_url: url } : undefined };
		if (state.dialog === 'new') {
			const out = await api.createAsset(ws.id, { name: el.fName.value.trim(), class: el.fClass.value, tags: el.fTags.value.split(',').map((t) => t.trim()).filter(Boolean), source, ...fields });
			toast(`Added ${out.asset.name} as v1`);
			el.dialog.close();
			await openWorkspace(ws.id);
			openAsset(out.asset.id);
		} else {
			const id = state.detail.id;
			const out = await api.publishVersion(ws.id, id, { source, ...fields });
			toast(`Published v${out.version.version}. Scenes that follow latest are offered the update.`);
			el.dialog.close();
			await runSearch();
			await openAsset(id);
		}
	} catch (err) {
		el.fError.textContent = err.code === 'unchanged' ? 'That file is identical to the current version. Choose a changed file to publish a new version.' : errText(err);
	} finally {
		el.fSubmit.disabled = false;
		el.fSubmit.textContent = state.dialog === 'new' ? 'Add asset' : 'Publish version';
	}
});

el.create.addEventListener('submit', async (e) => {
	e.preventDefault();
	const name = el.newName.value.trim();
	if (!name) return;
	try {
		const w = await api.createWorkspace(name);
		el.newName.value = '';
		toast(`Created ${w.name}`);
		await loadWorkspaces(w.id);
	} catch (err) { toastError(errText(err)); }
});

// ---- Join through an invite link ----------------------------------------------

async function showJoin(token) {
	el.main.replaceChildren(h('div', { class: 'ws-join' }, h('div', { class: 'ws-skel', style: 'height:80px;border-radius:12px' })));
	let inv;
	try {
		inv = await api.previewInvite(token);
	} catch (err) {
		el.main.replaceChildren(h('div', { class: 'ws-join' }, h('h2', {}, 'This invite is not valid'), h('p', { class: 'ws-desc' }, errText(err)), h('a', { class: 'ws-btn', href: '/workspace' }, 'Go to your workspaces')));
		return;
	}
	const accept = h('button', { type: 'button', class: 'ws-btn ws-primary', onclick: async () => {
		accept.disabled = true;
		try {
			const joined = await api.acceptInvite(token);
			location.replace(`/workspace?ws=${joined.workspace_id}`);
		} catch (err) { accept.disabled = false; toastError(errText(err)); }
	} }, `Join as ${inv.role}`);
	el.main.replaceChildren(h('div', { class: 'ws-join' }, h('p', { class: 'ws-kicker' }, 'Team Asset Store'), h('h2', {}, `Join ${inv.workspace_name}`),
		h('p', { class: 'ws-desc' }, inv.role === 'editor' ? 'Editors can browse, add and update assets, and use them in scenes.' : 'Viewers can browse assets and use them in scenes.'), accept));
}

// ---- Boot ---------------------------------------------------------------------

const params = new URL(location.href).searchParams;
if (location.pathname.replace(/\/$/, '') === '/workspace/join' && params.get('token')) showJoin(params.get('token'));
else loadWorkspaces(params.get('ws'));
