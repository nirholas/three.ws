// Pure helpers for the model detail page (/m/:id). No DOM, no fetch: everything
// here is unit-tested in tests/model-lib.test.js and imported by src/model-page.js.

// From src/shared, not api/_lib: public/gallery/gallery.js loads this module
// raw in the browser, where api/ is never served (tests/raw-public-module-graph).
import { buildEmbedCredit } from './shared/embed-credit.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// /m/<uuid> (optional trailing slash) → the uuid, else null.
export function modelIdFromPath(pathname) {
	const parts = String(pathname || '').split('/').filter(Boolean);
	if (parts.length !== 2 || parts[0] !== 'm') return null;
	const id = parts[1];
	return UUID_RE.test(id) ? id : null;
}

// A forge row has no title column; the prompt is the title everywhere. For the
// page heading, keep it readable: first line, sentence-cased, capped at 90
// chars on a word boundary.
export function titleFromPrompt(prompt) {
	const line = String(prompt || '').trim().split('\n')[0].trim();
	if (!line) return 'Untitled model';
	let t = line.length <= 90 ? line : `${line.slice(0, 90).replace(/\s+\S*$/, '')}…`;
	return t.charAt(0).toUpperCase() + t.slice(1);
}

// Pipelines that take no text write their own name into the prompt column
// (api/forge.js: 'image-to-3d' for an image upload, 'auto-rig' for a rig pass).
// Read as a title, every one of those thousands of pages was called the same
// thing, so they get a name of their own instead.
const PIPELINE_LABEL = {
	'auto-rig': 'Rigged 3D model',
	'image-to-3d': '3D model from an image',
};

function pipelineLabel(creation) {
	return PIPELINE_LABEL[String(creation?.prompt || '').trim().toLowerCase()] || null;
}

// The creation's display name: the name its owner gave it, when they renamed
// it; else the prompt when someone typed one; for a pipeline creation, what its
// poster shows when it was described, else the pipeline and the first block of
// its id, which tells two of them apart.
export function creationName(creation) {
	const renamed = String(creation?.title || '').trim();
	if (renamed) return renamed;
	const label = pipelineLabel(creation);
	if (!label) return titleFromPrompt(creation?.prompt);
	const caption = String(creation?.described?.caption || '').trim().replace(/[.\s]+$/, '');
	if (caption) return titleFromPrompt(caption);
	const short = String(creation?.id || '').slice(0, 8);
	return short ? `${label} ${short}` : label;
}

// The share panel entity for a creation's page (src/shared/share.js): Share on
// X and Ask @grok both point at the /m/:id permalink, whose head is a large
// image card of the model itself. Ask @grok reads the prompt, else the caption
// of a described pipeline creation; with neither, the key is left out so the
// question is asked about the display name. See docs/share-to-x.md.
export function modelShareEntity(creation, { previewImage } = {}) {
	const id = String(creation?.id || '');
	const subject =
		String(creation?.prompt || '').trim() || String(creation?.described?.caption || '').trim();
	const entity = {
		kind: 'model',
		id,
		title: creationName(creation),
		category: creation?.model_category || '',
		description: 'A 3D model made on three.ws',
		shareUrl: `https://three.ws/m/${id}`,
		remixUrl: '/forge?from=share',
	};
	if (subject) entity.prompt = subject;
	if (previewImage) entity.previewImage = previewImage;
	return entity;
}

// The meta description for a pipeline creation nobody described, which has no
// prompt to quote. '' for any other creation, so the caller keeps its own.
export function creationPipelineDescription(creation) {
	if (!pipelineLabel(creation)) return '';
	const by = creation?.creatorUsername ? ` by @${creation.creatorUsername}` : '';
	const t = creation?.created_at ? new Date(creation.created_at) : null;
	const on = t && !Number.isNaN(t.getTime())
		? ` on ${t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}`
		: '';
	return `${creationName({ id: creation.id, prompt: creation.prompt })}${by}, made on three.ws${on}. View it in 3D and AR, download the GLB, or remix it.`;
}

// The machine description of a creation's poster (Florence-2, work order 819):
// the detailed caption, else the short caption, else ''. `described` is the
// block getPublicCreation attaches; older and not-yet-described creations
// carry null, and every caller then falls back to the prompt.
export function creationDescribedText(creation) {
	const d = creation?.described;
	if (!d) return '';
	const detailed = String(d.detailed || '').trim();
	if (detailed) return detailed;
	return String(d.caption || '').trim();
}

// Cut text to `max` code points, preferring the last full sentence that fits,
// then the last word boundary, so an alt or meta never ends mid-word.
export function excerptText(text, max) {
	const t = String(text || '').trim().replace(/\s+/g, ' ');
	const chars = Array.from(t);
	if (chars.length <= max) return t;
	const cut = chars.slice(0, max).join('');
	const sentence = cut.match(/^[\s\S]*[.!?](?=\s|$)/);
	if (sentence && sentence[0].length >= max * 0.4) return sentence[0];
	const space = cut.lastIndexOf(' ');
	return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, '')}.`;
}

// <model-viewer> motion attributes: the slow turntable spin, left off for a
// visitor whose system asks for reduced motion (WCAG 2.3.3).
export function viewerMotionAttrs(prefersReducedMotion) {
	return prefersReducedMotion ? '' : 'auto-rotate auto-rotate-delay="1500" rotation-per-second="18deg"';
}

// Alt text for the model's viewer and poster: what the poster actually shows
// when it was described, otherwise the prompt's title.
export function creationAltText(creation, max = 250) {
	const described = creationDescribedText(creation);
	if (described) return excerptText(described, max);
	return `${creationName(creation)}, a 3D model`;
}

// The meta description when the creation was described: what the poster
// shows, then one line about the page. '' when it was not, so the caller
// falls back to its prompt sentence. Shared by the server head and the
// client-side meta patch so both write the same string.
export function describedMetaDescription(creation, max = 160) {
	const described = creationDescribedText(creation);
	if (!described) return '';
	const by = creation?.creatorUsername ? ` by @${creation.creatorUsername}` : '';
	return `${excerptText(described, max)} A 3D model${by} on three.ws: view it in 3D and AR, download the GLB, or remix it.`;
}

// Search link for one tag: the cross-search page, scoped to models.
export function tagSearchHref(tag) {
	return `/search?q=${encodeURIComponent(tag)}&type=model`;
}

// A card label, not a heading. Prompts that came out of a refiner or an
// image-to-3D pass are structured specs hundreds of characters long ("1.
// Geometry and pose: Torso: volumetric, teardrop shaped, …"), so a grid of them
// reads as a wall of identical text with the one distinguishing word off the
// end. Keep the first clause of the first line: enough to tell two models
// apart, short enough to sit on two lines of a card. The full prompt still
// belongs in the tooltip/aria-label of whatever renders this.
export function cardTitleFromPrompt(prompt, maxLen = 48) {
	const line = String(prompt || '').trim().split('\n')[0].trim();
	if (!line) return 'Untitled model';
	// Drop list scaffolding ("1.", "2)", "-", "•") the spec formats start with.
	const unnumbered = line.replace(/^\s*(?:[-*•]|\d+\s*[.)])\s+/, '').trim();
	// First clause: a colon/semicolon, the "1." that opens the spec's first
	// numbered section mid-line, or a comma/period followed by a space.
	// Requiring the space keeps "3.5 inch" and "1,200" whole.
	const clause = unnumbered.split(/[:;]|\s\d+\s*[.)]\s|,\s|\.\s|\.$/)[0].trim() || unnumbered;
	const head = clause.length >= 3 ? clause : unnumbered;
	const trimmed = head.replace(/[\s,;:.-]+$/, '');
	const t =
		trimmed.length <= maxLen
			? trimmed
			: `${trimmed.slice(0, maxLen).replace(/\s+\S*$/, '')}…`;
	return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Untitled model';
}

// 1234 → "1.2k", 1200000 → "1.2M"; below 1000 verbatim.
export function formatCount(n) {
	const v = Number(n) || 0;
	if (v >= 1e6) return `${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
	if (v >= 1e3) return `${(v / 1e3).toFixed(1).replace(/\.0$/, '')}k`;
	return String(v);
}

export function formatBytes(n) {
	const v = Number(n);
	if (!Number.isFinite(v) || v <= 0) return null;
	if (v >= 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(1)} MB`;
	if (v >= 1024) return `${Math.round(v / 1024)} KB`;
	return `${v} B`;
}

// "8 months ago" style relative time, compact and stable for tests via `now`.
export function timeAgo(iso, now = Date.now()) {
	const t = Date.parse(iso);
	if (Number.isNaN(t)) return '';
	const s = Math.max(0, Math.floor((now - t) / 1000));
	if (s < 60) return 'just now';
	const m = Math.floor(s / 60);
	if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
	const h = Math.floor(m / 60);
	if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
	const d = Math.floor(h / 24);
	if (d < 31) return `${d} day${d === 1 ? '' : 's'} ago`;
	const mo = Math.floor(d / 30.44);
	if (mo < 12) return `${mo} month${mo === 1 ? '' : 's'} ago`;
	const y = Math.floor(d / 365.25);
	return `${y} year${y === 1 ? '' : 's'} ago`;
}

// The copy-paste embed for any site: the same /viewer iframe public/viewer.html
// generates for itself, sized like a card.
export function embedSnippet(glbUrl, title, modelId) {
	const src = `https://three.ws/viewer?src=${encodeURIComponent(glbUrl || '')}${title ? `&title=${encodeURIComponent(title)}` : ''}`;
	const credit = buildEmbedCredit({
		href: 'https://three.ws/forge',
		text: title ? 'forged on' : '3D model forged on',
		subject: title || '',
		subjectHref: modelId ? `https://three.ws/m/${modelId}` : src,
	});
	return `<iframe src="${src}" width="640" height="480" frameborder="0" allow="xr-spatial-tracking; fullscreen" title="${escapeAttr(title || '3D model')}"></iframe>\n${credit}`;
}

function escapeAttr(s) {
	return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

// Honest attribute chips for a creation row. Never invents tags: every chip is
// a real stored attribute of the generation.
export function chipsFor(creation) {
	const c = creation || {};
	const chips = [];
	if (c.model_category && c.model_category !== 'other') chips.push({ label: c.model_category, kind: 'category' });
	if (c.backend) chips.push({ label: c.backend, kind: 'backend' });
	if (c.tier) chips.push({ label: c.tier, kind: 'tier' });
	if (c.path === 'geometry') chips.push({ label: 'geometry-first', kind: 'path' });
	if (c.multiview) chips.push({ label: 'multiview', kind: 'path' });
	if (c.remixable) chips.push({ label: 'remixable', kind: 'remix' });
	if (c.parent_creation_id) chips.push({ label: 'remix', kind: 'remix' });
	return chips;
}

function escHtml(s) {
	return String(s ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

// One row of a model's comment thread. Everything a commenter wrote is escaped
// and the body stays plain text, so a URL in a comment is never a link.
// A signed-in viewer can report someone else's comment (POST /api/forge-comments
// { action: 'report' }) and delete their own; the author of a comment that
// reports have hidden is told it is hidden from everyone else.
export function commentHTML(cm, { signedIn = false, reported = false, now = Date.now() } = {}) {
	const avatar = cm.author_avatar
		? `<img class="mp-comment-avatar" src="${escHtml(cm.author_avatar)}" alt="" loading="lazy" />`
		: `<div class="mp-comment-avatar" aria-hidden="true">${escHtml((cm.author_name || '?').charAt(0).toUpperCase())}</div>`;
	const name = cm.author_username
		? `<a class="mp-comment-author" href="/u/${encodeURIComponent(cm.author_username)}">${escHtml(cm.author_name)}</a>`
		: `<span class="mp-comment-author">${escHtml(cm.author_name)}</span>`;
	let action = '';
	if (cm.is_mine) {
		action = `<button class="mp-comment-delete" type="button" data-delete="${escHtml(cm.id)}">delete</button>`;
	} else if (signedIn && reported) {
		action = `<span class="mp-comment-reported" role="status">reported</span>`;
	} else if (signedIn) {
		action = `<button class="mp-comment-report" type="button" data-report="${escHtml(cm.id)}" aria-label="Report this comment by ${escHtml(cm.author_name)}">report</button>`;
	}
	const hidden =
		cm.is_mine && cm.hidden
			? `<p class="mp-comment-hidden">Hidden from others after reports. Delete it, or leave it for a reviewer to restore.</p>`
			: '';
	return `
		<div class="mp-comment" data-comment-id="${escHtml(cm.id)}">
			${avatar}
			<div class="mp-comment-body">
				<div class="mp-comment-head">
					${name}
					<span class="mp-comment-when">${escHtml(timeAgo(cm.created_at, now))}</span>
					${action}
				</div>
				<p class="mp-comment-text">${escHtml(cm.body)}</p>
				${hidden}
			</div>
		</div>`;
}
