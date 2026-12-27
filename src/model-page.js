// /m/<id>: the model detail page. One forged 3D model as a first-class page,
// in the shape of the classic model-platform detail layout: viewer hero, title,
// creator card with follow, real geometry stats, description, attribute chips,
// likes, comments, and a suggested-models rail.
//
// Real endpoints only:
//   GET  /api/forge-creation?id=&related=6&view=1  (model + suggested, counts a view)
//   GET  /api/3d/inspect?url=<glb>                 (live triangle/vertex stats)
//   POST /api/forge-vote                           (anonymous like, x-forge-client)
//   GET/POST/DELETE /api/forge-comments            (comment thread)
//   GET  /api/auth/me                              (composer + follow gating)
//   GET/POST/DELETE /api/users/:username/follow    (follow graph)
//   POST /api/x402/remix-asset                     (paid remix, via ensureX402)
//   PATCH/DELETE /api/forge-creation               (owner: visibility, delete)
//   POST /api/forge-removal-request                (anyone: ask for a takedown)
//   POST /api/3d/critique                          (owner: review + fix, src/model-review.js)

import { apiFetch } from './api.js';
import { ensureX402 } from './shared/x402-loader.js';
import { createLogger } from './shared/log.js';
import {
	modelIdFromPath,
	creationName,
	creationPipelineDescription,
	formatCount,
	formatBytes,
	timeAgo,
	embedSnippet,
	chipsFor,
	creationAltText,
	describedMetaDescription,
	tagSearchHref,
	modelShareEntity,
	viewerMotionAttrs,
	commentHTML,
} from './model-lib.js';
import { markNoindex, setCanonical } from './seo-meta.js';
import { beaconShareEvent } from './shared/share-beacon.js';
import { showSharePanel } from './shared/share.js';
import { manageHeaders, forgetManageToken } from './shared/forge-manage-tokens.js';
import { mountModelReview } from './model-review.js';

const log = createLogger('model-page');
const $ = (id) => document.getElementById(id);

const state = {
	id: null,
	creation: null,
	related: [],
	viewer: null, // { id, username, display_name, avatar_url } or null
	comments: [],
	commentsTotal: 0,
	commentsNext: null,
	commentsReported: new Set(), // comment ids this viewer reported in this visit
	edition: null, // { limit, issued, remaining, soldOut } from /api/print/editions
	tagEdit: null, // { tags, saving, error } while the owner edits tags, else null
	owner: { saving: null, error: '', pending: '', confirmDelete: false, deleting: false },
	report: { open: false, sending: false, error: '', field: '', done: '', reason: '', details: '', contact: '' },
};

function esc(s) {
	return String(s ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

// The same browser-local id /forge and the showcase use (forge:cid), so this
// page's like button shares vote state with every other forge surface.
let _clientId = null;
function clientId() {
	if (_clientId) return _clientId;
	try {
		const k = 'forge:cid';
		let v = localStorage.getItem(k);
		if (!v) {
			v = `c-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
			localStorage.setItem(k, v);
		}
		_clientId = v;
	} catch {
		_clientId = `c-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
	}
	return _clientId;
}

let toastTimer = null;
function toast(msg, ms = 2400) {
	const el = $('mp-toast');
	if (!el) return;
	el.textContent = msg;
	el.classList.add('is-on');
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => el.classList.remove('is-on'), ms);
}

// ── boot ─────────────────────────────────────────────────────────────────────

async function boot() {
	const shell = $('mp-shell');
	state.id = modelIdFromPath(location.pathname);
	if (!state.id) return renderMissing('That link does not point at a model.');

	renderInfoSkeleton();

	const [creationRes, me] = await Promise.all([
		fetch(`/api/forge-creation?id=${encodeURIComponent(state.id)}&related=6&view=1`, {
			credentials: 'include',
			headers: { 'x-forge-client': clientId(), ...manageHeaders(state.id) },
		})
			.then((r) => (r.ok ? r.json() : r.status === 404 ? { creation: null } : Promise.reject(new Error(`HTTP ${r.status}`))))
			.catch((err) => ({ error: err })),
		apiFetch('/api/auth/me', { allowAnonymous: true })
			.then((r) => (r.ok ? r.json() : { user: null }))
			.then((j) => j?.user || null)
			.catch(() => null),
	]);

	state.viewer = me;

	if (creationRes?.error) {
		log.error('load failed', creationRes.error);
		return renderError();
	}
	if (!creationRes?.creation) return renderMissing('This model is not available. Its creator may have removed it or made it private, or it has not finished generating yet.');

	state.creation = creationRes.creation;
	state.related = Array.isArray(creationRes.related) ? creationRes.related : [];

	patchMeta();
	renderViewer();
	renderInfo();
	renderSuggested();
	loadGeometry();
	loadSimReadiness();
	loadProvenanceBadge();
	loadComments();
	loadEdition();
	if (shell) shell.setAttribute('aria-busy', 'false');
}

// Client-side title/OG patch. The server already writes this creation's head
// (server/creation-head.mjs: the PNG render of the model as the card image, plus
// 3DModel JSON-LD), so the card image is only filled in here when the page came
// back with the shell's brand default, i.e. the server lookup fell back.
const SHELL_OG_IMAGE = 'https://three.ws/og-image.png';
function patchMeta() {
	const c = state.creation;
	const title = `${creationName(c)} · 3D Model · three.ws`;
	document.title = title;
	const set = (sel, value) => document.querySelector(sel)?.setAttribute('content', value);
	set('meta[property="og:title"]', title);
	set('meta[name="twitter:title"]', title);
	set('meta[property="og:url"]', `https://three.ws/m/${c.id}`);
	const ogImage = document.querySelector('meta[property="og:image"]')?.getAttribute('content');
	if (!ogImage || ogImage === SHELL_OG_IMAGE) {
		set('meta[property="og:image"]', `https://three.ws/api/forge/${c.id}/og`);
		set('meta[name="twitter:image"]', `https://three.ws/api/forge/${c.id}/og`);
	}
	// What the poster shows (Florence-2), when the creation was described. The
	// server head writes the same strings; this covers a head that fell back.
	const description = describedMetaDescription(c) || creationPipelineDescription(c);
	if (description) {
		set('meta[name="description"]', description);
		set('meta[property="og:description"]', description);
		set('meta[name="twitter:description"]', description);
		set('meta[property="og:image:alt"]', creationAltText(c));
		set('meta[name="twitter:image:alt"]', creationAltText(c));
	}
	setCanonical(`/m/${c.id}`);
	// Only public models belong in search. The server head already marks an
	// unlisted one; a private one only ever loads for its owner, on the shell.
	if (c.visibility === 'unlisted' || c.visibility === 'private') markNoindex();
}

// ── viewer hero ──────────────────────────────────────────────────────────────

// The mesh the VIEWER should download, which is not the mesh the user downloads.
// `web_glb_url` is the delivery variant written by api/_lib/forge-store.js
// (meshopt geometry + WebP textures, 80-94% smaller on real production output);
// `glb_url` stays the full-resolution original and is what every download link
// and every third-party API consumer gets. Null variant means "there is only the
// original", which is the honest state for a creation made before this landed or
// one already small enough that a second object would not pay for itself.
export function viewerSrc(creation) {
	return creation?.web_glb_url || creation?.glb_url || '';
}

function renderViewer() {
	const host = $('mp-viewer');
	const c = state.creation;
	if (!host) return;
	const poster = c.preview_image_url ? ` poster="${esc(c.preview_image_url)}"` : '';
	host.innerHTML = `
		<model-viewer src="${esc(viewerSrc(c))}"${poster}
			alt="${esc(creationAltText(c))}"
			camera-controls ${viewerMotionAttrs(matchMedia('(prefers-reduced-motion: reduce)').matches)}
			interaction-prompt="when-focused" shadow-intensity="0.5" exposure="0.95"
			environment-image="neutral" ar ar-modes="webxr scene-viewer quick-look"></model-viewer>
		<div class="mp-viewer-actions">
			<a class="mp-viewer-btn" href="/api/ar?src=${encodeURIComponent(c.glb_url)}" target="_blank" rel="noopener">View in AR</a>
			<a class="mp-viewer-btn" href="/viewer?src=${encodeURIComponent(c.glb_url)}&title=${encodeURIComponent(creationName(c))}" target="_blank" rel="noopener">Open viewer</a>
			<a class="mp-viewer-btn mp-viewer-btn--cta" id="mp-make-your-own" href="/forge?from=share">Make your own</a>
			<button class="mp-viewer-btn" id="mp-fullscreen" type="button" aria-label="Fullscreen">⛶ Fullscreen</button>
		</div>`;
	// Share funnel: the "make your own" call to action. The link carries
	// ?from=share so the Forge page can attribute the generation it leads to.
	$('mp-make-your-own')?.addEventListener('click', () => beaconShareEvent('creation_page', 'cta_click'));
	$('mp-fullscreen')?.addEventListener('click', () => {
		const mv = host.querySelector('model-viewer');
		if (!document.fullscreenElement) (mv || host).requestFullscreen?.().catch(() => {});
		else document.exitFullscreen?.();
	});
	// Decoder fallback. The delivery variant needs EXT_meshopt_compression and
	// EXT_texture_webp; both are supported everywhere model-viewer 4 runs, but a
	// browser with WASM disabled, a blocked decoder script, or a corrupt object
	// would otherwise leave the visitor staring at a poster forever. One retry
	// against the untouched original turns that into a slower load instead of a
	// dead page, and it can only fire once (the flag is on the element).
	const mv = host.querySelector('model-viewer');
	if (mv && c.web_glb_url && c.glb_url && c.web_glb_url !== c.glb_url) {
		mv.addEventListener('error', () => {
			if (mv.dataset.fellBack) return;
			mv.dataset.fellBack = '1';
			log.warn('delivery variant failed to decode, falling back to the original mesh');
			mv.setAttribute('src', c.glb_url);
		});
	}
}

// ── info column ──────────────────────────────────────────────────────────────

function renderInfoSkeleton() {
	const host = $('mp-info');
	if (!host) return;
	host.innerHTML = `
		<div class="mp-skeleton mp-skeleton--title"></div>
		<div class="mp-skeleton mp-skeleton--line" style="width:40%"></div>
		<div class="mp-skeleton mp-skeleton--line" style="width:85%"></div>
		<div class="mp-skeleton mp-skeleton--line" style="width:70%"></div>`;
	const sugg = $('mp-suggested');
	if (sugg) sugg.innerHTML = Array.from({ length: 4 }).map(() => '<div class="mp-skeleton mp-skeleton--card"></div>').join('');
}

function creatorBlock() {
	const c = state.creation;
	if (!c.creatorUsername) {
		return `
			<div class="mp-creator">
				<div class="mp-creator-avatar" aria-hidden="true">◆</div>
				<div>
					<div class="mp-creator-name">Anonymous forger</div>
					<div class="mp-creator-sub">forged without an account</div>
				</div>
			</div>`;
	}
	const avatar = c.creatorAvatarUrl
		? `<img class="mp-creator-avatar" src="${esc(c.creatorAvatarUrl)}" alt="" loading="lazy" />`
		: `<div class="mp-creator-avatar" aria-hidden="true">${esc((c.creatorDisplayName || c.creatorUsername).charAt(0).toUpperCase())}</div>`;
	const isSelf = state.viewer?.username && state.viewer.username === c.creatorUsername;
	const followBtn = !isSelf
		? `<button class="mp-follow" id="mp-follow" type="button" data-following="false" hidden>Follow</button>`
		: '';
	return `
		<div class="mp-creator">
			${avatar}
			<div>
				<a class="mp-creator-name" href="/u/${esc(c.creatorUsername)}">${esc(c.creatorDisplayName || c.creatorUsername)}</a>
				<div class="mp-creator-sub">@${esc(c.creatorUsername)}</div>
			</div>
			${followBtn}
		</div>`;
}

function renderInfo() {
	const host = $('mp-info');
	const c = state.creation;
	if (!host) return;

	const chips = chipsFor(c)
		.map((chip) =>
			chip.kind === 'category'
				? `<a class="mp-chip" href="/creations?category=${encodeURIComponent(chip.label)}">${esc(chip.label)}</a>`
				: `<span class="mp-chip">${esc(chip.label)}</span>`,
		)
		.join('');

	const publishedAbs = new Date(c.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
	const likeCount = Number(c.vote_count) || 0;

	host.innerHTML = `
		<h1 class="mp-title">${esc(creationName(c))}</h1>
		<p class="mp-kicker">3D Model</p>
		${creatorBlock()}
		<div class="mp-actionbar">
			<button class="mp-action${c.voted ? ' is-liked' : ''}" id="mp-like" type="button" aria-pressed="${c.voted ? 'true' : 'false'}">
				♥ <span id="mp-like-count">${formatCount(likeCount)}</span>
			</button>
			<span class="mp-stat" title="Page views">👁 <b id="mp-views">${formatCount(c.view_count)}</b></span>
			${c.remix_count ? `<span class="mp-stat" title="Remixes">⑂ <b>${formatCount(c.remix_count)}</b></span>` : ''}
			<a class="mp-action mp-action--primary" id="mp-use" href="/m/${encodeURIComponent(c.id)}/use" title="Put this model on your website, in a video or GIF, on your phone in AR, as a wallpaper or sticker, in slides and in games">✦ Use it anywhere</a>
			<button class="mp-action" id="mp-download" type="button" title="Download the original GLB file">Download GLB</button>
			<button class="mp-action" id="mp-pptx" type="button" title="Download a PowerPoint slide with this model as an interactive 3D object you can rotate">PowerPoint</button>
			<a class="mp-action" id="mp-print" href="/print?creation=${encodeURIComponent(c.id)}" title="Print this model at home, or have it made and shipped to you">⬢ Print it</a>
			<button class="mp-action" id="mp-readme3d" type="button" title="Copy a block that GitHub renders as an interactive 3D model in any README">Copy for GitHub README</button>
			<button class="mp-action" id="mp-embed" type="button">&lt;/&gt; Embed</button>
			<button class="mp-action" id="mp-share" type="button">↗ Share</button>
			<button class="mp-action" id="mp-slicer" type="button" aria-controls="mp-print-tools" title="Open this model in OrcaSlicer or Bambu Studio, or download a print-ready STL">⎙ 3D print</button>
			<button class="mp-action" id="mp-craftcloud" type="button" aria-controls="mp-craftcloud-tools" title="Get live prices from Craftcloud's print network and buy directly from them">🖨 Get it printed</button>
			<button class="mp-action" id="mp-heroclip" type="button" aria-controls="mp-heroclip-tools" title="Turn this model into a short video made from real renders of it, ready to share">▶ Make a hero clip</button>
			${c.remixable ? `<button class="mp-action" id="mp-remix" type="button">Remix · $0.25</button>` : ''}
		</div>
		<div class="mp-geo" id="mp-geo"><span>Reading geometry…</span></div>
		<div class="mp-sim" id="mp-sim"></div>
		<div class="mp-provenance" id="mp-provenance"></div>
		<section class="mp-tools" aria-label="Model tools">
			<details class="mp-tool" id="mp-mesh-tools">
				<summary>Edit mesh <span>repair, smooth, decimate in your browser</span></summary>
				<div class="mp-tool-body" id="mp-mesh-host"></div>
			</details>
			<details class="mp-tool" id="mp-print-tools">
				<summary>3D print <span>open in OrcaSlicer or Bambu Studio in up to 8 colors, or download STL</span></summary>
				<div class="mp-tool-body" id="mp-slicer-host"></div>
			</details>
			<details class="mp-tool" id="mp-craftcloud-tools">
				<summary>Get it printed <span>live prices from Craftcloud's print network, buy direct</span></summary>
				<div class="mp-tool-body" id="mp-craftcloud-host"></div>
			</details>
			<details class="mp-tool" id="mp-heroclip-tools">
				<summary>Hero clip <span>a short video of this model for a post, made from real renders of it</span></summary>
				<div class="mp-tool-body" id="mp-heroclip-host"></div>
			</details>
		</section>
		<p class="mp-desc">${esc(c.prompt)}</p>
		<section class="mp-described" id="mp-described" aria-label="What this model shows"></section>
		<div class="mp-published" title="${esc(publishedAbs)}">🕒 Published ${esc(timeAgo(c.created_at))}</div>
		${chips ? `<div class="mp-chips">${chips}</div>` : ''}
		<div class="mp-liked-line" id="mp-liked-line">${likeCount ? `${formatCount(likeCount)} ${likeCount === 1 ? 'person likes' : 'people like'} this model` : ''}</div>
		<section class="mp-edition" id="mp-edition" hidden aria-label="Physical editions"></section>
		<section class="mp-manage" id="mp-owner" hidden aria-labelledby="mp-owner-title"></section>
		<section class="mp-manage mr-panel" id="mp-review" hidden aria-labelledby="mp-review-title"></section>
		<section class="mp-report" id="mp-report" hidden aria-label="Request removal"></section>`;

	wireActions();
	renderOwner();
	renderReview();
	renderReport();
	wireFollow();
	renderEdition();
	renderDescribed();
	wireTools();
}

// ── described: Florence-2 caption + tags (work order 819) ───────────────────
//
// The poster's detailed caption and tags, generated by the model-florence2
// worker. Tags link to search. The model's creator (this browser, or the
// signed-in account it was forged under; the API answers can_edit_tags) can
// edit or clear them; a later re-describe never overwrites an edit.

function tagChip(tag) {
	return `<a class="mp-chip mp-chip--tag" href="${esc(tagSearchHref(tag))}" title="Find more models tagged ${esc(tag)}">#${esc(tag)}</a>`;
}

function renderDescribed() {
	const host = $('mp-described');
	const c = state.creation;
	if (!host || !c) return;
	const d = c.described;
	const canEdit = c.can_edit_tags === true;
	const tags = d?.tags || [];
	if (state.tagEdit) return renderTagEditor(host);
	if (!d && !canEdit) {
		host.hidden = true;
		return;
	}
	host.hidden = false;
	const caption = d?.detailed || d?.caption || '';
	const source = d?.model
		? `<span class="mp-described-source" title="${esc(`${d.model}${d.modelVersion ? ` @ ${d.modelVersion.slice(0, 12)}` : ''}`)}">Auto-described by Florence-2${d.tagsEdited ? ', tags edited by the creator' : ''}</span>`
		: '';
	const tagsHtml = tags.length
		? `<div class="mp-chips mp-tags" role="list">${tags.map((t) => `<span role="listitem">${tagChip(t)}</span>`).join('')}</div>`
		: canEdit
			? `<p class="mp-described-empty">No tags yet. Add a few words people would search for, like the object, its material or its style.</p>`
			: '';
	host.innerHTML = `
		${caption ? `<p class="mp-described-text">${esc(caption)}</p>` : ''}
		${tagsHtml}
		<div class="mp-described-foot">
			${source}
			${canEdit ? `<button class="mp-action mp-action--sm" id="mp-tags-edit" type="button">${tags.length ? 'Edit tags' : 'Add tags'}</button>` : ''}
		</div>`;
	$('mp-tags-edit')?.addEventListener('click', () => {
		state.tagEdit = { tags: tags.slice(), saving: false, error: '' };
		renderDescribed();
		$('mp-tag-input')?.focus();
	});
}

const TAG_LIMIT = 12;

function renderTagEditor(host) {
	const ed = state.tagEdit;
	const generated = state.creation.described?.generatedTags || [];
	const canRestore = generated.length > 0 && generated.join('|') !== ed.tags.join('|');
	host.hidden = false;
	host.innerHTML = `
		<div class="mp-tag-editor" role="group" aria-labelledby="mp-tag-editor-label">
			<label class="mp-tag-editor-label" id="mp-tag-editor-label" for="mp-tag-input">Tags <span>${ed.tags.length}/${TAG_LIMIT}, linked to search</span></label>
			<div class="mp-tag-field">
				${ed.tags
					.map(
						(t, i) => `<span class="mp-tag-pill">#${esc(t)}<button type="button" class="mp-tag-remove" data-tag-index="${i}" aria-label="Remove tag ${esc(t)}">×</button></span>`,
					)
					.join('')}
				<input id="mp-tag-input" class="mp-tag-input" type="text" maxlength="32" autocomplete="off"
					placeholder="${ed.tags.length >= TAG_LIMIT ? 'Tag limit reached' : 'Add a tag, press Enter'}" ${ed.tags.length >= TAG_LIMIT || ed.saving ? 'disabled' : ''} />
			</div>
			<p class="mp-tag-error" role="alert"${ed.error ? '' : ' hidden'}>${esc(ed.error)}</p>
			<div class="mp-tag-actions">
				<button class="mp-action mp-action--primary" id="mp-tags-save" type="button" ${ed.saving ? 'disabled' : ''}>${ed.saving ? 'Saving…' : 'Save tags'}</button>
				<button class="mp-action" id="mp-tags-cancel" type="button" ${ed.saving ? 'disabled' : ''}>Cancel</button>
				${canRestore ? `<button class="mp-action" id="mp-tags-restore" type="button" ${ed.saving ? 'disabled' : ''}>Restore generated tags</button>` : ''}
				${ed.tags.length ? `<button class="mp-action" id="mp-tags-clear" type="button" ${ed.saving ? 'disabled' : ''}>Remove all</button>` : ''}
			</div>
		</div>`;
	const input = $('mp-tag-input');
	const commitInput = () => {
		const words = String(input?.value || '')
			.split(',')
			.map((w) => w.trim().toLowerCase().replace(/^#/, ''))
			.filter(Boolean);
		if (!words.length) return false;
		for (const w of words) if (!ed.tags.includes(w) && ed.tags.length < TAG_LIMIT) ed.tags.push(w);
		ed.error = '';
		renderTagEditor(host);
		$('mp-tag-input')?.focus();
		return true;
	};
	input?.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' || e.key === ',') {
			e.preventDefault();
			commitInput();
		} else if (e.key === 'Backspace' && !input.value && ed.tags.length) {
			ed.tags.pop();
			renderTagEditor(host);
			$('mp-tag-input')?.focus();
		} else if (e.key === 'Escape') {
			state.tagEdit = null;
			renderDescribed();
			$('mp-tags-edit')?.focus();
		}
	});
	host.querySelectorAll('[data-tag-index]').forEach((btn) =>
		btn.addEventListener('click', () => {
			ed.tags.splice(Number(btn.dataset.tagIndex), 1);
			renderTagEditor(host);
			$('mp-tag-input')?.focus();
		}),
	);
	$('mp-tags-cancel')?.addEventListener('click', () => {
		state.tagEdit = null;
		renderDescribed();
		$('mp-tags-edit')?.focus();
	});
	$('mp-tags-restore')?.addEventListener('click', () => {
		ed.tags = generated.slice(0, TAG_LIMIT);
		renderTagEditor(host);
	});
	$('mp-tags-clear')?.addEventListener('click', () => {
		ed.tags = [];
		renderTagEditor(host);
	});
	$('mp-tags-save')?.addEventListener('click', () => {
		commitInput();
		saveTags(host);
	});
}

async function saveTags(host) {
	const ed = state.tagEdit;
	if (!ed || ed.saving) return;
	ed.saving = true;
	ed.error = '';
	renderTagEditor(host);
	try {
		const res = await fetch(`/api/forge-creation?id=${encodeURIComponent(state.creation.id)}`, {
			method: 'PATCH',
			credentials: 'include',
			headers: { 'content-type': 'application/json', 'x-forge-client': clientId(), ...manageHeaders(state.creation.id) },
			body: JSON.stringify({ tags: ed.tags }),
		});
		const body = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(body?.message || `Saving failed (HTTP ${res.status}).`);
		const d = state.creation.described || { caption: null, detailed: null, model: null, modelVersion: null, describedAt: null };
		state.creation.described = { ...d, tags: body.tags || [], generatedTags: body.generatedTags || d.generatedTags || [], tagsEdited: true };
		state.tagEdit = null;
		renderDescribed();
		toast(body.tags?.length ? 'Tags saved' : 'Tags removed');
		$('mp-tags-edit')?.focus();
	} catch (err) {
		log.warn('tag save failed', err);
		ed.saving = false;
		ed.error = `${err?.message || 'Saving failed.'} Your edits are still here; try again.`;
		renderTagEditor(host);
	}
}

// ── owner controls: who sees it, and delete (issue #639) ────────────────────
//
// Shown when the API answers is_owner: the forging browser id, the signed-in
// account it was made under, or the manage token /forge stored for it. New
// models start unlisted, so this is where a maker publishes one.

const VISIBILITY_OPTIONS = [
	{ value: 'public', label: 'Public', help: 'Listed in the showcase, feeds, search and sitemaps.' },
	{ value: 'unlisted', label: 'Unlisted', help: 'Anyone with the link can open it. Kept out of every list.' },
	{ value: 'private', label: 'Private', help: 'Only you can open this page. Share links stop working for everyone else.' },
];

const VISIBILITY_TOASTS = {
	public: 'Published: it is now in the showcase',
	unlisted: 'Unlisted: only people with the link can open it',
	private: 'Private: only you can open it',
};

function currentVisibility() {
	const v = state.creation?.visibility;
	return v === 'unlisted' || v === 'private' ? v : 'public';
}

function manageRequest(method, body) {
	const id = state.creation.id;
	return fetch(`/api/forge-creation?id=${encodeURIComponent(id)}`, {
		method,
		credentials: 'include',
		headers: { 'content-type': 'application/json', 'x-forge-client': clientId(), ...manageHeaders(id) },
		body: body ? JSON.stringify(body) : undefined,
	});
}

function focusVisibilityOption(value) {
	document.querySelector(`#mp-owner input[name="mp-vis"][value="${value}"]`)?.focus();
}

function renderOwner() {
	const host = $('mp-owner');
	const c = state.creation;
	if (!host || !c) return;
	if (c.is_owner !== true) {
		host.hidden = true;
		return;
	}
	const o = state.owner;
	const cur = currentVisibility();
	const busy = Boolean(o.saving) || o.deleting;
	host.hidden = false;
	host.innerHTML = `
		<h2 class="mp-manage-title" id="mp-owner-title">Your model</h2>
		<fieldset class="mp-vis" ${busy ? 'disabled' : ''}>
			<legend class="mp-vis-legend">Who can see this</legend>
			${VISIBILITY_OPTIONS.map(
				(opt) => `
				<label class="mp-vis-opt${cur === opt.value ? ' is-current' : ''}">
					<input type="radio" name="mp-vis" value="${opt.value}" ${cur === opt.value ? 'checked' : ''} />
					<span class="mp-vis-text">
						<span class="mp-vis-label">${opt.label}${o.saving === opt.value ? ' <span class="mp-vis-saving">Saving…</span>' : ''}</span>
						<span class="mp-vis-help">${opt.help}</span>
					</span>
				</label>`,
			).join('')}
		</fieldset>
		<p class="mp-manage-note" role="status"${o.pending ? '' : ' hidden'}>${esc(o.pending)}</p>
		<p class="mp-manage-error" role="alert"${o.error ? '' : ' hidden'}>${esc(o.error)}</p>
		<div class="mp-manage-danger">
			${
				o.confirmDelete
					? `<p class="mp-manage-warn" id="mp-delete-warn">This permanently deletes the model file, its preview and any photo it was made from, and takes down this page and every share link. It cannot be undone.</p>
				<div class="mp-manage-row">
					<button class="mp-action mp-action--danger" id="mp-delete-yes" type="button" aria-describedby="mp-delete-warn" ${o.deleting ? 'disabled' : ''}>${o.deleting ? 'Deleting…' : 'Delete permanently'}</button>
					<button class="mp-action" id="mp-delete-no" type="button" ${o.deleting ? 'disabled' : ''}>Keep it</button>
				</div>`
					: `<button class="mp-action mp-action--danger-quiet" id="mp-delete" type="button" ${busy ? 'disabled' : ''}>Delete model…</button>`
			}
		</div>`;

	host.querySelectorAll('input[name="mp-vis"]').forEach((input) =>
		input.addEventListener('change', () => {
			if (input.checked) saveVisibility(input.value);
		}),
	);
	$('mp-delete')?.addEventListener('click', () => {
		o.confirmDelete = true;
		o.error = '';
		renderOwner();
		$('mp-delete-no')?.focus();
	});
	$('mp-delete-no')?.addEventListener('click', () => {
		o.confirmDelete = false;
		renderOwner();
		$('mp-delete')?.focus();
	});
	$('mp-delete-yes')?.addEventListener('click', deleteModel);
}

// The owner's six-view review (src/model-review.js). It reviews the
// full-resolution original, the file every download and fix starts from.
function renderReview() {
	const c = state.creation;
	if (c?.is_owner !== true || !c.glb_url) return;
	mountModelReview($('mp-review'), { glbUrl: c.glb_url, prompt: c.prompt || '' });
}

async function saveVisibility(next) {
	const o = state.owner;
	if (o.saving || next === currentVisibility()) return;
	o.saving = next;
	o.error = '';
	renderOwner();
	try {
		const res = await manageRequest('PATCH', { visibility: next });
		const body = await res.json().catch(() => ({}));
		if (!res.ok) {
			// A model the content review refused stays down; retrying will not help,
			// so the server's message (with where to appeal) stands on its own.
			if (body?.error === 'blocked_by_safety_review') {
				const blocked = new Error(body.message);
				blocked.final = true;
				throw blocked;
			}
			throw new Error(body?.message || `Could not change who sees it (HTTP ${res.status}).`);
		}
		state.creation.visibility = body.visibility || next;
		// 202 pending: going public waits on the content review. It stays
		// unlisted meanwhile and the sweep lists it once the check passes.
		o.pending = body.pending === true ? body.message || 'Checking it before it goes public.' : '';
		o.saving = null;
		renderOwner();
		toast(o.pending ? 'Checking it before it goes public' : VISIBILITY_TOASTS[state.creation.visibility] || 'Saved');
		focusVisibilityOption(currentVisibility());
	} catch (err) {
		log.warn('visibility change failed', err);
		o.saving = null;
		o.error = err?.final ? err.message : `${err?.message || 'Could not change who sees it.'} Nothing changed; try again.`;
		renderOwner();
		focusVisibilityOption(currentVisibility());
	}
}

async function deleteModel() {
	const o = state.owner;
	if (o.deleting) return;
	o.deleting = true;
	o.error = '';
	renderOwner();
	try {
		const res = await manageRequest('DELETE');
		const body = await res.json().catch(() => ({}));
		if (!res.ok) {
			throw new Error(
				res.status === 404
					? 'This browser is no longer recognised as the creator. Sign in to the account that made it, or ask for removal below.'
					: body?.message || `Could not delete it (HTTP ${res.status}). Nothing was removed; try again.`,
			);
		}
		forgetManageToken(state.creation.id);
		renderDeleted();
	} catch (err) {
		log.warn('delete failed', err);
		o.deleting = false;
		o.error = err?.message || 'Could not delete it. Nothing was removed; try again.';
		renderOwner();
		$('mp-delete-yes')?.focus();
	}
}

function renderDeleted() {
	const shell = $('mp-shell');
	if (!shell) return;
	markNoindex();
	document.title = 'Model deleted · three.ws';
	shell.setAttribute('aria-busy', 'false');
	shell.innerHTML = `
		<div class="mp-empty mp-deleted" role="status" tabindex="-1" id="mp-deleted">
			<h1>Model deleted</h1>
			<p>The model, its preview and its source photo are gone, along with this page and every share link. Copies already cached in a browser or at the edge clear within a few minutes.</p>
			<p><a href="/forge">Make another model</a> · <a href="/creations">Browse creations</a></p>
		</div>`;
	$('mp-deleted')?.focus();
}

// ── request removal: for anyone who cannot delete it directly ──────────────
//
// The person asking is often not the one who made the model: a maker who lost
// this browser, a rights holder, someone whose likeness it shows. Operators
// review them with `npm run forge:removals`; there is no admin page.

const REMOVAL_REASONS = [
	{ value: 'my_content', label: 'I made it and want it removed' },
	{ value: 'copyright', label: 'It copies my character, artwork or brand' },
	{ value: 'likeness', label: 'It depicts me or someone I represent' },
	{ value: 'harmful', label: 'It is harmful or breaks the rules' },
	{ value: 'other', label: 'Something else' },
];
const REPORT_FIELDS = ['reason', 'details', 'contact'];

function focusReportField(field) {
	const target = field === 'reason' ? document.querySelector('#mp-report input[name="mp-report-reason"]') : $(`mp-report-${field}`);
	target?.focus();
}

function renderReport() {
	const host = $('mp-report');
	const c = state.creation;
	if (!host || !c) return;
	if (c.is_owner === true) {
		host.hidden = true;
		return;
	}
	const r = state.report;
	host.hidden = false;
	if (r.done) {
		host.innerHTML = `<p class="mp-report-done" role="status" tabindex="-1" id="mp-report-done">${esc(r.done)}</p>`;
		return;
	}
	if (!r.open) {
		host.innerHTML = `<button class="mp-report-open" id="mp-report-open" type="button" aria-expanded="false">Request removal</button>`;
		$('mp-report-open')?.addEventListener('click', () => {
			r.open = true;
			renderReport();
			focusReportField('reason');
		});
		return;
	}
	const detailsRequired = r.reason && r.reason !== 'my_content';
	const fieldError = (name) =>
		r.field === name && r.error ? `<p class="mp-report-error" id="mp-report-err-${name}" role="alert">${esc(r.error)}</p>` : '';
	const generalError = r.error && !REPORT_FIELDS.includes(r.field) ? `<p class="mp-report-error" role="alert">${esc(r.error)}</p>` : '';
	const invalid = (name) => (r.field === name ? ` aria-invalid="true" aria-describedby="mp-report-err-${name}"` : '');
	host.innerHTML = `
		<form class="mp-report-form" id="mp-report-form" novalidate>
			<h2 class="mp-manage-title">Request removal</h2>
			<p class="mp-report-intro">Made this model and lost access to it, or it shows your work or your likeness without permission? Tell us and a reviewer will take it down if it should come down.</p>
			<fieldset class="mp-report-reasons" ${r.sending ? 'disabled' : ''}${r.field === 'reason' ? ' aria-describedby="mp-report-err-reason"' : ''}>
				<legend class="mp-vis-legend">Why should it come down?</legend>
				${REMOVAL_REASONS.map(
					(opt) => `
					<label class="mp-report-reason">
						<input type="radio" name="mp-report-reason" value="${opt.value}" ${r.reason === opt.value ? 'checked' : ''} />
						<span>${opt.label}</span>
					</label>`,
				).join('')}
				${fieldError('reason')}
			</fieldset>
			<label class="mp-report-label" for="mp-report-details">Details <span>${detailsRequired ? 'required' : 'optional'}</span></label>
			<textarea class="mp-report-input" id="mp-report-details" rows="3" maxlength="2000" ${r.sending ? 'disabled' : ''}
				placeholder="${r.reason === 'my_content' ? 'Anything that helps confirm it is yours: roughly when you made it, the image or prompt you used.' : 'What it copies or shows, and how you are connected to it.'}"${invalid('details')}>${esc(r.details)}</textarea>
			${fieldError('details')}
			<label class="mp-report-label" for="mp-report-contact">Email for our reply <span>optional, never shown</span></label>
			<input class="mp-report-input" id="mp-report-contact" type="email" maxlength="200" autocomplete="email" value="${esc(r.contact)}" ${r.sending ? 'disabled' : ''}${invalid('contact')} />
			${fieldError('contact')}
			${generalError}
			<div class="mp-manage-row">
				<button class="mp-action mp-action--primary" type="submit" ${r.sending ? 'disabled' : ''}>${r.sending ? 'Sending…' : 'Send request'}</button>
				<button class="mp-action" id="mp-report-cancel" type="button" ${r.sending ? 'disabled' : ''}>Cancel</button>
			</div>
		</form>`;

	const form = $('mp-report-form');
	const sync = () => {
		r.reason = form.querySelector('input[name="mp-report-reason"]:checked')?.value || '';
		r.details = $('mp-report-details')?.value || '';
		r.contact = $('mp-report-contact')?.value || '';
	};
	form.querySelectorAll('input[name="mp-report-reason"]').forEach((input) =>
		input.addEventListener('change', () => {
			sync();
			if (r.field === 'reason') r.error = r.field = '';
			// Re-render so the details label and hint follow the reason, then put
			// focus back on the option the user just chose.
			renderReport();
			document.querySelector(`#mp-report input[name="mp-report-reason"][value="${r.reason}"]`)?.focus();
		}),
	);
	$('mp-report-cancel')?.addEventListener('click', () => {
		Object.assign(r, { open: false, error: '', field: '' });
		renderReport();
		$('mp-report-open')?.focus();
	});
	form.addEventListener('submit', (e) => {
		e.preventDefault();
		sync();
		sendRemovalRequest();
	});
}

async function sendRemovalRequest() {
	const r = state.report;
	if (r.sending) return;
	if (!r.reason) {
		Object.assign(r, { field: 'reason', error: 'Pick the reason that fits best.' });
		renderReport();
		return focusReportField('reason');
	}
	if (r.reason !== 'my_content' && r.details.trim().length < 10) {
		Object.assign(r, { field: 'details', error: 'Tell us in a sentence or two why this model should come down, so a reviewer can act on it.' });
		renderReport();
		return focusReportField('details');
	}
	Object.assign(r, { sending: true, error: '', field: '' });
	renderReport();
	try {
		const res = await fetch('/api/forge-removal-request', {
			method: 'POST',
			credentials: 'include',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				creation_id: state.creation.id,
				reason: r.reason,
				details: r.details.trim() || undefined,
				contact: r.contact.trim() || undefined,
			}),
		});
		const body = await res.json().catch(() => ({}));
		if (!res.ok) {
			r.sending = false;
			r.field = REPORT_FIELDS.includes(body?.field) ? body.field : '';
			r.error =
				res.status === 429
					? body?.message || 'Too many requests from here. Try again in an hour.'
					: body?.message || `We could not send that (HTTP ${res.status}). Try again in a moment.`;
			renderReport();
			if (r.field) focusReportField(r.field);
			return;
		}
		Object.assign(r, { sending: false, done: body?.message || 'Request received. A reviewer will look at it soon.' });
		renderReport();
		$('mp-report-done')?.focus();
	} catch (err) {
		log.warn('removal request failed', err);
		Object.assign(r, { sending: false, field: '', error: 'We could not reach three.ws. Check your connection and send it again.' });
		renderReport();
	}
}

// ── model tools: in-browser mesh edits and the slicer handoff ───────────────
//
// Both modules load on first open, so a visitor who never edits or prints a
// model never downloads the mesh-processing code. Mesh edits only change what
// this tab shows and offers for download; the stored creation is untouched.

function wireTools() {
	const c = state.creation;
	const meshTools = $('mp-mesh-tools');
	const printTools = $('mp-print-tools');
	const craftcloudTools = $('mp-craftcloud-tools');
	const heroClipTools = $('mp-heroclip-tools');

	meshTools?.addEventListener('toggle', async () => {
		if (!meshTools.open || meshTools.dataset.mounted) return;
		meshTools.dataset.mounted = '1';
		const host = $('mp-mesh-host');
		host.textContent = 'Loading mesh tools…';
		try {
			const { mountMeshTools } = await import('./mesh-ops/panel.js');
			host.textContent = '';
			const tools = mountMeshTools(host, {
				onChange({ url, edited }) {
					const mv = document.querySelector('#mp-viewer model-viewer');
					if (mv) mv.setAttribute('src', edited ? url : viewerSrc(c));
				},
			});
			tools.setSource(c.glb_url, { label: creationName(c) });
			tools.activate();
		} catch (err) {
			log.error('mesh tools failed to load', err);
			delete meshTools.dataset.mounted;
			host.textContent = 'The mesh tools could not load. Close and reopen this section to try again.';
		}
	});

	printTools?.addEventListener('toggle', async () => {
		if (!printTools.open || printTools.dataset.mounted) return;
		printTools.dataset.mounted = '1';
		const host = $('mp-slicer-host');
		try {
			const { renderSlicerHandoff } = await import('./slicer-handoff.js');
			renderSlicerHandoff(host, { creationId: c.id });
		} catch (err) {
			log.error('slicer handoff failed to load', err);
			delete printTools.dataset.mounted;
			host.textContent = 'The print options could not load. Close and reopen this section to try again.';
		}
	});

	craftcloudTools?.addEventListener('toggle', async () => {
		if (!craftcloudTools.open || craftcloudTools.dataset.mounted) return;
		craftcloudTools.dataset.mounted = '1';
		const host = $('mp-craftcloud-host');
		try {
			const { renderCraftcloudPrint } = await import('./craftcloud-print.js');
			renderCraftcloudPrint(host, { creationId: c.id, glbUrl: c.glb_url });
		} catch (err) {
			log.error('craftcloud print panel failed to load', err);
			delete craftcloudTools.dataset.mounted;
			host.textContent = 'Craftcloud prices could not load. Close and reopen this section to try again.';
		}
	});

	heroClipTools?.addEventListener('toggle', async () => {
		if (!heroClipTools.open || heroClipTools.dataset.mounted) return;
		heroClipTools.dataset.mounted = '1';
		const host = $('mp-heroclip-host');
		try {
			const { mountHeroClip } = await import('./hero-clip-panel.js');
			mountHeroClip(host, { modelId: c.id, title: creationName(c), sourcePage: `/m/${c.id}` });
		} catch (err) {
			log.error('hero clip panel failed to load', err);
			delete heroClipTools.dataset.mounted;
			host.textContent = 'The hero clip panel could not load. Close and reopen this section to try again.';
		}
	});

	const openHeroClip = () => {
		if (!heroClipTools) return;
		heroClipTools.open = true;
		heroClipTools.scrollIntoView({ behavior: 'smooth', block: 'center' });
		heroClipTools.querySelector('summary')?.focus({ preventScroll: true });
	};
	$('mp-heroclip')?.addEventListener('click', openHeroClip);
	if (location.hash === '#hero-clip') openHeroClip();

	$('mp-slicer')?.addEventListener('click', () => {
		if (!printTools) return;
		printTools.open = true;
		printTools.scrollIntoView({ behavior: 'smooth', block: 'center' });
		printTools.querySelector('summary')?.focus({ preventScroll: true });
	});

	$('mp-craftcloud')?.addEventListener('click', () => {
		if (!craftcloudTools) return;
		craftcloudTools.open = true;
		craftcloudTools.scrollIntoView({ behavior: 'smooth', block: 'center' });
		craftcloudTools.querySelector('summary')?.focus({ preventScroll: true });
	});
}

// ── physical editions ────────────────────────────────────────────────────────
//
// Materialize turns a model into an object, and an object is a collectible only
// if its supply is knowable. The creator sets one number here; every print of
// this model then claims the next edition out of it, and each shipped print's
// certificate (/cert/:id) renders "3 of 25" forever.
//
// The block stays hidden for the common case: an open edition nobody has
// printed yet, viewed by someone who cannot change it. It appears the moment
// there is something true to say.

function viewerIsCreator() {
	const c = state.creation;
	return Boolean(state.viewer?.username && c?.creatorUsername && state.viewer.username === c.creatorUsername);
}

async function loadEdition() {
	const c = state.creation;
	if (!c) return;
	try {
		const res = await fetch(`/api/print/editions?creation_id=${encodeURIComponent(c.id)}`);
		if (!res.ok) return;
		const body = await res.json();
		if (!body?.edition) return;
		state.edition = body.edition;
		renderEdition();
	} catch (err) {
		// A model page is not worth breaking over a scarcity badge.
		log.error('edition load failed', err);
	}
}

function editionSummary(e) {
	if (!e) return '';
	if (e.limit === null) {
		return e.issued
			? `Open edition · ${formatCount(e.issued)} printed`
			: 'Open edition · none printed yet';
	}
	if (e.soldOut) return `Limited edition of ${formatCount(e.limit)} · sold out`;
	return `Limited edition of ${formatCount(e.limit)} · ${formatCount(e.issued)} printed, ${formatCount(e.remaining)} left`;
}

function renderEdition() {
	const host = $('mp-edition');
	const e = state.edition;
	if (!host) return;
	const owner = viewerIsCreator();
	if (!e || (!owner && e.limit === null && !e.issued)) {
		host.hidden = true;
		return;
	}
	host.hidden = false;
	host.innerHTML = `
		<h2 class="mp-edition-title">Physical editions</h2>
		<p class="mp-edition-line" id="mp-edition-line">${esc(editionSummary(e))}</p>
		${
			owner
				? `<form class="mp-edition-form" id="mp-edition-form">
						<label class="mp-edition-label" for="mp-edition-input">Cap this edition</label>
						<input class="mp-edition-input" id="mp-edition-input" type="number" inputmode="numeric"
							min="${e.issued > 0 ? e.issued : 1}" max="10000" step="1"
							placeholder="Open" value="${e.limit === null ? '' : esc(String(e.limit))}"
							aria-describedby="mp-edition-help" />
						<button class="mp-action" type="submit" id="mp-edition-save">Save</button>
						<p class="mp-edition-help" id="mp-edition-help">
							Leave it empty for an open edition. Once set, orders past the cap are refused at
							the price, and every certificate reads "n of ${e.limit === null ? 'N' : esc(String(e.limit))}".
						</p>
					</form>`
				: '<p class="mp-edition-help">Set by the creator. Every print carries a numbered certificate of authenticity.</p>'
		}`;
	if (owner) wireEditionForm();
}

function wireEditionForm() {
	const form = $('mp-edition-form');
	form?.addEventListener('submit', async (event) => {
		event.preventDefault();
		const input = $('mp-edition-input');
		const save = $('mp-edition-save');
		const raw = String(input?.value ?? '').trim();
		if (save) {
			save.disabled = true;
			save.textContent = 'Saving…';
		}
		try {
			const res = await apiFetch('/api/print/editions', {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-forge-client': clientId() },
				body: JSON.stringify({ creation_id: state.creation.id, edition_of: raw === '' ? null : Number(raw) }),
			});
			const body = await res.json().catch(() => null);
			if (!res.ok || !body?.edition) throw new Error(body?.error || `HTTP ${res.status}`);
			state.edition = body.edition;
			renderEdition();
			toast(body.edition.limit === null ? 'This model is an open edition' : `Capped at ${body.edition.limit} prints`);
		} catch (err) {
			log.error('edition save failed', err);
			toast(String(err?.message || 'Could not save the edition size'));
			if (save) {
				save.disabled = false;
				save.textContent = 'Save';
			}
		}
	});
}

function wireActions() {
	const c = state.creation;

	$('mp-like')?.addEventListener('click', async () => {
		const btn = $('mp-like');
		const wasLiked = btn.classList.contains('is-liked');
		try {
			const res = await fetch('/api/forge-vote', {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-forge-client': clientId() },
				body: JSON.stringify({ creation_id: c.id, vote: !wasLiked }),
			});
			const data = await res.json();
			if (data?.error === 'vote_network_cap') {
				toast(data.message);
				return;
			}
			if (!res.ok || data?.ok === false) throw new Error(data?.message || 'vote failed');
			btn.classList.toggle('is-liked', Boolean(data.voted));
			btn.setAttribute('aria-pressed', data.voted ? 'true' : 'false');
			const n = Number(data.vote_count) || 0;
			const countEl = $('mp-like-count');
			if (countEl) countEl.textContent = formatCount(n);
			const line = $('mp-liked-line');
			if (line) line.textContent = n ? `${formatCount(n)} ${n === 1 ? 'person likes' : 'people like'} this model` : '';
		} catch (err) {
			log.error('vote failed', err);
			toast('Could not save your like. Try again.');
		}
	});

	$('mp-embed')?.addEventListener('click', async () => {
		const snippet = embedSnippet(c.glb_url, creationName(c), c.id);
		try {
			await navigator.clipboard.writeText(snippet);
			toast('Embed code copied to clipboard');
		} catch {
			window.prompt('Copy this embed code:', snippet);
		}
	});

	$('mp-readme3d')?.addEventListener('click', async () => {
		const btn = $('mp-readme3d');
		if (btn.disabled) return;
		btn.disabled = true;
		toast('Converting for GitHub…');
		try {
			const { copyReadme3d, describeResult } = await import('./readme-3d-copy.js');
			toast(describeResult(await copyReadme3d(c.glb_url, { name: 'model' })));
		} catch (err) {
			toast(String(err?.message || 'Could not convert this model. Try again.'));
		} finally {
			btn.disabled = false;
		}
	});

	// Download goes through pay-to-keep (off unless FORGE_PAY_TO_KEEP is on), the
	// same gate as the Forge result button, so this page is not a way around it.
	// Loaded on click: the wallet prompt behind the gate is not part of page load.
	$('mp-download')?.addEventListener('click', async () => {
		const btn = $('mp-download');
		if (btn.disabled) return;
		btn.disabled = true;
		btn.setAttribute('aria-busy', 'true');
		btn.textContent = 'Preparing…';
		try {
			const { releaseDownload } = await import('./forge-keep.js');
			const base = creationName(c).replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).toLowerCase();
			const r = await releaseDownload({ creationId: c.id, url: c.glb_url, filename: `${base || 'model'}.glb` });
			if (!r.ok) toast(r.message, 6000);
		} catch {
			toast('Could not start the download. Check your connection and try again.', 6000);
		} finally {
			btn.disabled = false;
			btn.removeAttribute('aria-busy');
			btn.textContent = 'Download GLB';
		}
	});

	$('mp-pptx')?.addEventListener('click', async () => {
		const btn = $('mp-pptx');
		if (btn.disabled) return;
		btn.disabled = true;
		btn.setAttribute('aria-busy', 'true');
		btn.textContent = 'Building slide…';
		try {
			const { downloadPptx } = await import('./forge-powerpoint.js');
			const { filename } = await downloadPptx(c.id);
			toast(`Saved ${filename}. Open it in PowerPoint and drag the model to rotate it.`, 5000);
		} catch (err) {
			// Long enough to read a sentence that says what to do next.
			toast(String(err?.message || 'Could not build the slide. Try again.'), 8000);
		} finally {
			btn.disabled = false;
			btn.removeAttribute('aria-busy');
			btn.textContent = 'PowerPoint';
		}
	});

	// The share panel: copy link, Share on X, Ask @grok about it, Teams and
	// LinkedIn. The preview is the card this page unfurls as (its og:image).
	$('mp-share')?.addEventListener('click', (e) => {
		const previewImage = document.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
		showSharePanel(modelShareEntity(c, { previewImage }), e.currentTarget);
	});

	$('mp-remix')?.addEventListener('click', async () => {
		const instruction = window.prompt('Describe your remix (e.g. "make it chrome with red accents"):');
		if (!instruction?.trim()) return;
		const btn = $('mp-remix');
		btn.disabled = true;
		btn.textContent = 'Opening payment…';
		try {
			const X402 = await ensureX402();
			const out = await X402.pay({
				endpoint: '/api/x402/remix-asset',
				method: 'POST',
				body: { source_creation_id: c.id, instruction: instruction.trim() },
				merchant: 'three.ws Remix Bazaar',
				action: 'Remix this model for $0.25 USDC (a royalty routes to its creator)',
			});
			const remix = out?.result?.remix;
			if (remix?.viewerUrl) {
				toast('Remix ready. Opening it…');
				window.open(remix.viewerUrl, '_blank', 'noopener');
			} else {
				toast('Remix submitted.');
			}
		} catch (err) {
			log.error('remix failed', err);
			toast(err?.message || 'Remix failed. Try again.');
		} finally {
			btn.disabled = false;
			btn.textContent = 'Remix · $0.25';
		}
	});
}

async function wireFollow() {
	const btn = $('mp-follow');
	const username = state.creation?.creatorUsername;
	if (!btn || !username) return;

	const setBtn = (following) => {
		btn.dataset.following = following ? 'true' : 'false';
		btn.textContent = following ? 'Following' : 'Follow';
	};

	try {
		const r = await fetch(`/api/users/${encodeURIComponent(username)}/follow`, { credentials: 'include' });
		if (r.ok) {
			const j = await r.json();
			setBtn(Boolean(j.following));
			btn.hidden = false;
		}
	} catch (err) {
		log.warn('follow state unavailable', err);
	}

	btn.addEventListener('click', async () => {
		if (!state.viewer) {
			location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
			return;
		}
		const wasFollowing = btn.dataset.following === 'true';
		btn.disabled = true;
		try {
			const r = await apiFetch(`/api/users/${encodeURIComponent(username)}/follow`, {
				method: wasFollowing ? 'DELETE' : 'POST',
			});
			if (!r.ok) throw new Error(`HTTP ${r.status}`);
			const j = await r.json();
			setBtn(Boolean(j.following));
		} catch (err) {
			log.error('follow toggle failed', err);
			toast('Could not update follow. Try again.');
		} finally {
			btn.disabled = false;
		}
	});
}

// ── geometry stats (live from the free 3D inspect API) ──────────────────────

async function loadGeometry() {
	const host = $('mp-geo');
	const c = state.creation;
	if (!host) return;
	try {
		const r = await fetch(`/api/3d/inspect?url=${encodeURIComponent(c.glb_url)}`);
		if (!r.ok) throw new Error(`HTTP ${r.status}`);
		const data = await r.json();
		const s = data?.stats || {};
		const size = formatBytes(data?.sizeBytes ?? c.size_bytes);
		host.innerHTML = `
			<span>◤ Triangles: <b>${formatCount(s.triangles)}</b></span>
			<span>◇ Vertices: <b>${formatCount(s.vertices)}</b></span>
			<button class="mp-geo-more" id="mp-geo-toggle" type="button" aria-expanded="false">More model information</button>
			<div class="mp-geo-detail" id="mp-geo-detail" hidden>
				<div><span>Materials</span><b>${Number(s.materials) || 0}</b></div>
				<div><span>Textures</span><b>${Number(s.textures) || 0}</b></div>
				<div><span>Meshes</span><b>${Number(s.meshes) || 0}</b></div>
				<div><span>Animations</span><b>${Number(s.animations) || 0}</b></div>
				${size ? `<div><span>File size</span><b>${esc(size)}</b></div>` : ''}
				${c.backend ? `<div><span>Engine</span><b>${esc(c.backend)}</b></div>` : ''}
				<div><span>glTF valid</span><b>${data?.valid ? 'yes' : 'no'}</b></div>
			</div>`;
		$('mp-geo-toggle')?.addEventListener('click', () => {
			const detail = $('mp-geo-detail');
			const open = detail.hidden;
			detail.hidden = !open;
			$('mp-geo-toggle').setAttribute('aria-expanded', open ? 'true' : 'false');
		});
	} catch (err) {
		log.warn('inspect unavailable', err);
		const size = formatBytes(c.size_bytes);
		host.innerHTML = size ? `<span>File size: <b>${esc(size)}</b></span>` : '';
	}
}

// ── simulation readiness (the physics grade) ────────────────────────────────

// The grade rides in on the creation payload, joined from sim_readiness_grades
// by creation_id, so the common case renders instantly with no extra request
// and, crucially, without re-fetching the GLB server-side just to recompute a
// hash we already have a row for. A creation from before this lane existed has
// no row: that is the ungraded state, and it offers the grade rather than
// reading as a failure.
async function loadSimReadiness() {
	const host = $('mp-sim');
	const c = state.creation;
	if (!host || !c?.glb_url) return;

	// The element's definition is loaded by a <script src> in model.html (a
	// module under public/ cannot be imported from src/). Race the upgrade
	// against a deadline so a blocked script degrades to no badge rather than
	// leaving this function pending forever.
	const defined = await Promise.race([
		customElements.whenDefined('sim-readiness').then(() => true),
		new Promise((resolve) => setTimeout(() => resolve(false), 10000)),
	]);
	if (!defined) {
		log.warn('simulation-readiness panel did not load');
		return;
	}

	const el = document.createElement('sim-readiness');
	host.replaceChildren(el);

	const grade = async () => {
		try {
			const r = await fetch(`/api/sim-readiness?src=${encodeURIComponent(c.glb_url)}`, {
				headers: { accept: 'application/json' },
			});
			const body = await r.json();
			if (!r.ok) throw new Error(body?.error || `HTTP ${r.status}`);
			el.showReport(body, { gradedAt: body.gradedAt, cached: body.cached });
		} catch (err) {
			log.warn('simulation-readiness grade failed', err);
			el.failed(err?.message || 'The physics grade could not be fetched.', { onRetry: grade });
		}
	};

	if (c.simReadiness?.verdict) {
		el.showReport(c.simReadiness, { gradedAt: c.simReadinessGradedAt, cached: true });
	} else {
		el.ungraded({ onGrade: grade });
	}
}

// ── provenance badge (the free content-credential verify check) ────────────

// Every model this platform generates now carries a free, signed content
// credential by default (work order 079): api/_lib/forge-store.js issues one
// at the moment the mesh is materialized. This mirrors /viewer's badge
// (public/viewer.html checkProvenance) so the result reads identically
// whether a model is opened standalone or from its gallery page. Silent
// (badge stays empty) if the check can't run, a model page is not worth
// breaking over an authenticity badge.
async function loadProvenanceBadge() {
	const host = $('mp-provenance');
	const c = state.creation;
	if (!host || !c?.glb_url) return;
	try {
		const r = await fetch(`/api/provenance?src=${encodeURIComponent(c.glb_url)}`, {
			headers: { accept: 'application/json' },
		});
		if (!r.ok) return;
		const d = await r.json();
		if (!d?.status) return;
		const label =
			d.status === 'verified' ? `✓ ${d.badge || 'Verified · three.ws'}`
			: d.status === 'tampered' ? '⚠ Tampered'
			: 'Unverified';
		const tag = d.anchor?.explorerUrl ? 'a' : 'span';
		const href = d.anchor?.explorerUrl ? ` href="${esc(d.anchor.explorerUrl)}" target="_blank" rel="noopener"` : '';
		const title = d.reason ? ` title="${esc(d.reason)}"` : '';
		host.innerHTML = `<${tag} class="mp-provenance-badge ${esc(d.status)}"${href}${title}>${esc(label)}</${tag}>`;
	} catch (err) {
		log.warn('provenance check failed', err);
	}
}

// ── comments ─────────────────────────────────────────────────────────────────

async function loadComments() {
	const host = $('mp-comments');
	if (!host) return;
	host.innerHTML = `<h2>Comments</h2><div class="mp-skeleton mp-skeleton--line" style="width:50%"></div>`;
	try {
		const r = await fetch(`/api/forge-comments?creation_id=${encodeURIComponent(state.id)}`, { credentials: 'include' });
		if (!r.ok) throw new Error(`HTTP ${r.status}`);
		const data = await r.json();
		state.comments = data.comments || [];
		state.commentsTotal = data.total || 0;
		state.commentsNext = data.next || null;
		renderComments();
	} catch (err) {
		log.error('comments failed', err);
		host.innerHTML = `<h2>Comments</h2><div class="mp-error" style="padding:var(--space-md)">Could not load comments. <button id="mp-comments-retry" type="button">Retry</button></div>`;
		$('mp-comments-retry')?.addEventListener('click', loadComments);
	}
}

function renderComments() {
	const host = $('mp-comments');
	if (!host) return;
	const n = state.commentsTotal;

	const composer = state.viewer
		? `
		<div class="mp-composer">
			<textarea id="mp-comment-input" maxlength="2000" placeholder="Leave a comment, share your feedback."></textarea>
			<div class="mp-composer-actions">
				<button class="mp-action" id="mp-comment-post" type="button">Post comment</button>
				<span class="mp-composer-hint">Visible to anyone with this link</span>
			</div>
		</div>`
		: `
		<div class="mp-signin-note">
			<a href="/login?next=${encodeURIComponent(location.pathname)}">Sign in</a> to leave a comment.
		</div>`;

	host.innerHTML = `
		<h2>${n === 0 ? 'No comments yet' : `${formatCount(n)} comment${n === 1 ? '' : 's'}`}</h2>
		${composer}
		<div id="mp-comment-list">${state.comments
			.map((cm) => commentHTML(cm, { signedIn: !!state.viewer, reported: state.commentsReported.has(cm.id) }))
			.join('')}</div>
		${state.commentsNext ? `<button class="mp-action" id="mp-comments-more" type="button" style="margin-top:var(--space-sm)">Load older comments</button>` : ''}`;

	$('mp-comment-post')?.addEventListener('click', postComment);
	$('mp-comment-input')?.addEventListener('keydown', (e) => {
		if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') postComment();
	});
	$('mp-comments-more')?.addEventListener('click', loadOlderComments);
	$('mp-comment-list')?.addEventListener('click', async (e) => {
		const reportId = e.target.closest('[data-report]')?.dataset.report;
		if (reportId) return reportComment(reportId, e.target.closest('[data-report]'));
		const id = e.target.closest('[data-delete]')?.dataset.delete;
		if (!id) return;
		try {
			const r = await apiFetch('/api/forge-comments', {
				method: 'DELETE',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ comment_id: id }),
			});
			if (!r.ok) throw new Error(`HTTP ${r.status}`);
			state.comments = state.comments.filter((cm) => cm.id !== id);
			state.commentsTotal = Math.max(0, state.commentsTotal - 1);
			renderComments();
		} catch (err) {
			log.error('delete failed', err);
			toast('Could not delete the comment.');
		}
	});
}

// One report per account per comment; the server hides a comment once enough
// accounts report it, and an operator reviews the queue with
// scripts/forge-comment-reports.mjs.
async function reportComment(id, btn) {
	if (!window.confirm('Report this comment for review? Enough reports hide it from everyone.')) return;
	if (btn) btn.disabled = true;
	try {
		const r = await apiFetch('/api/forge-comments', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ action: 'report', comment_id: id }),
		});
		const data = await r.json().catch(() => null);
		if (r.status === 404) {
			state.comments = state.comments.filter((cm) => cm.id !== id);
			state.commentsTotal = Math.max(0, state.commentsTotal - 1);
			renderComments();
			toast('That comment was already removed.');
			return;
		}
		if (!r.ok) throw new Error(data?.error_description || `HTTP ${r.status}`);
		state.commentsReported.add(id);
		renderComments();
		toast('Thanks. The comment is reported for review.');
	} catch (err) {
		log.error('report failed', err);
		toast(`Could not report the comment: ${err?.message || 'network error'}. Try again.`);
		if (btn) btn.disabled = false;
	}
}

async function postComment() {
	const input = $('mp-comment-input');
	const btn = $('mp-comment-post');
	const body = input?.value.trim();
	if (!body) return;
	btn.disabled = true;
	try {
		const r = await apiFetch('/api/forge-comments', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ creation_id: state.id, body }),
		});
		const data = await r.json().catch(() => null);
		if (!r.ok) throw new Error(data?.error_description || `HTTP ${r.status}`);
		state.comments.unshift(data.comment);
		state.commentsTotal += 1;
		renderComments();
	} catch (err) {
		log.error('post failed', err);
		toast(err?.message || 'Could not post the comment.');
		btn.disabled = false;
	}
}

async function loadOlderComments() {
	try {
		const r = await fetch(
			`/api/forge-comments?creation_id=${encodeURIComponent(state.id)}&before=${encodeURIComponent(state.commentsNext)}`,
			{ credentials: 'include' },
		);
		if (!r.ok) throw new Error(`HTTP ${r.status}`);
		const data = await r.json();
		state.comments.push(...(data.comments || []));
		state.commentsNext = data.next || null;
		renderComments();
	} catch (err) {
		log.error('older comments failed', err);
		toast('Could not load older comments.');
	}
}

// ── suggested rail ───────────────────────────────────────────────────────────

function renderSuggested() {
	const host = $('mp-suggested');
	if (!host) return;
	if (!state.related.length) {
		host.innerHTML = `<div class="mp-empty" style="padding:var(--space-md)">No suggestions yet. <a href="/forge">Forge something new →</a></div>`;
		return;
	}
	host.innerHTML = state.related
		.map((m) => {
			const thumb = m.preview_image_url
				? `<img class="mp-sugg-thumb" src="${esc(m.preview_image_url)}" alt="" loading="lazy" />`
				: `<div class="mp-sugg-thumb" aria-hidden="true">◆</div>`;
			return `
			<a class="mp-sugg-card" href="/m/${esc(m.id)}">
				${thumb}
				<div>
					<div class="mp-sugg-title">${esc(creationName(m))}</div>
					<div class="mp-sugg-meta">
						<span>👁 ${formatCount(m.view_count)}</span>
						<span>♥ ${formatCount(m.vote_count)}</span>
					</div>
				</div>
			</a>`;
		})
		.join('');
}

// ── error states ─────────────────────────────────────────────────────────────

function renderMissing(msg) {
	// A 200 with "not found" in the body is a soft 404 to a crawler. Say so.
	markNoindex();
	const shell = $('mp-shell');
	if (!shell) return;
	shell.setAttribute('aria-busy', 'false');
	shell.innerHTML = `
		<div class="mp-empty">
			<h1>Model not found</h1>
			<p>${esc(msg)}</p>
			<p><a href="/creations">Browse the creator gallery</a> · <a href="/forge">Forge a new model</a></p>
		</div>`;
}

function renderError() {
	const shell = $('mp-shell');
	if (!shell) return;
	shell.setAttribute('aria-busy', 'false');
	shell.innerHTML = `
		<div class="mp-error">
			<h1>Something broke</h1>
			<p>The model could not be loaded right now.</p>
			<p><button type="button" data-action="reload">Retry</button> · <a href="/creations">Back to creations</a></p>
		</div>`;
}

boot();
