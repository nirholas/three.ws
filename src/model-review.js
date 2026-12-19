// "Review this model" on /m/<id>, for the model's owner. Renders the model from
// six angles on the server and shows what the critic found: each issue pinned to
// the view it was seen in, with its severity, the evidence, and a button that
// runs the one three.ws tool that fixes it. "Apply safe fixes" runs the fix loop
// (fix, look again, stop when clean or no better) and links every version.
//
// Real endpoints only:
//   POST /api/3d/critique { glb_url, prompt }                  (review)
//   POST /api/3d/critique { glb_url, prompt, fix }             (run one fix)
//   POST /api/3d/critique { glb_url, prompt, apply: 'safe' }   (the fix loop)
//   GET  /api/gpt-forge?job=<id>                                (a fix still generating)
// Docs: docs/3d-critique.md.

const VIEW_LABELS = {
	front: 'Front',
	'three-quarter': 'Three-quarter',
	side: 'Side',
	back: 'Back',
	top: 'Top',
	bottom: 'Bottom',
};
const VIEWS = Object.keys(VIEW_LABELS);
const SEVERITY = { 1: 'Cosmetic', 2: 'Visible', 3: 'Breaks the model' };
const VERDICT = {
	clean: 'Looks right from every side',
	fixable: 'Has faults a fix can address',
	regenerate: 'Better made again than patched',
};
const STOPPED = {
	clean: 'The review came back clean.',
	no_improvement: 'The last round did not make it better, so the loop stopped.',
	max_rounds: 'It ran the most rounds allowed.',
	no_safe_fixes: 'No safe fix was left to run.',
	fixes_failed: 'The fixes did not run.',
	pending: 'A fix is still generating; it stopped so nothing builds on an unfinished version.',
	critic_unavailable: 'The critic could not look at the new version.',
	deadline: 'It ran out of time for this request.',
};
const POLL_MS = 5_000;
const POLL_LIMIT = 120;

function esc(s) {
	return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function viewerHref(glbUrl) {
	return `/viewer?src=${encodeURIComponent(glbUrl)}`;
}

async function post(body) {
	let res;
	try {
		res = await fetch('/api/3d/critique', {
			method: 'POST',
			credentials: 'include',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify(body),
		});
	} catch {
		throw Object.assign(new Error('Could not reach the reviewer. Check your connection and try again.'), { retry: true });
	}
	const data = await res.json().catch(() => ({}));
	if (res.ok) return data;
	if (res.status === 401) throw Object.assign(new Error('Sign in to review this model. Reviews run on your three.ws account.'), { signIn: true });
	if (res.status === 429) {
		const wait = Number(data.retry_after) > 0 ? ` Try again in ${Math.ceil(Number(data.retry_after) / 60)} min.` : '';
		throw Object.assign(new Error(`${data.message || 'Too many reviews right now.'}${data.error === 'daily_limit' ? '' : wait}`), { retry: data.error !== 'daily_limit' });
	}
	if (res.status === 422) throw Object.assign(new Error(data.message || 'This model could not be drawn, so there is nothing to review.'), { retry: false });
	if (res.status === 400) throw Object.assign(new Error(data.message || 'The reviewer could not use this model link.'), { retry: false });
	throw Object.assign(new Error(data.message || `The reviewer failed (HTTP ${res.status}). Try again in a minute.`), { retry: true });
}

/**
 * Mount the review panel into `host` (a <section>). Calling it again for the
 * same host only refreshes the model it reviews.
 * @param {HTMLElement} host
 * @param {{ glbUrl: string, prompt?: string }} model
 */
export function mountModelReview(host, model) {
	if (!host) return;
	if (host._review) {
		host._review.model = model;
		return;
	}
	const st = {
		model,
		phase: 'idle', // idle | reviewing | done | error
		review: null,
		error: null,
		focus: null, // issue id highlighted across the list and the frames
		fixes: {}, // issue id -> { status, glb_url?, viewer_url?, error?, job_id? }
		loop: null, // { running, result?, error? }
	};
	host._review = st;
	host.hidden = false;

	function frameTile(v) {
		const issues = st.review.issues.filter((i) => i.view === v.view);
		const worst = issues.reduce((m, i) => Math.max(m, i.severity), 0);
		const focused = issues.some((i) => i.id === st.focus);
		// With no critic there was no review, so no view is marked OK.
		const reviewed = st.review.critic !== 'unavailable';
		const src = v.image_url || '';
		return `
			<figure class="mr-frame${focused ? ' is-focus' : ''}" data-view="${esc(v.view)}">
				<img src="${esc(src)}" alt="${esc(VIEW_LABELS[v.view] || v.view)} view of the model" loading="lazy" width="256" height="256" />
				<figcaption>
					<span>${esc(VIEW_LABELS[v.view] || v.view)}</span>
					${reviewed ? (issues.length ? `<span class="mr-count mr-sev-${worst}" title="${issues.length} issue${issues.length === 1 ? '' : 's'} seen here, worst: ${esc(SEVERITY[worst])}">${issues.length}</span>` : '<span class="mr-ok" title="No issues seen from here">OK</span>') : ''}
				</figcaption>
			</figure>`;
	}

	function fixBlock(issue) {
		if (!issue.fix) return '<p class="mr-nofix">No three.ws tool fixes this one.</p>';
		const f = st.fixes[issue.id];
		const busy = f?.status === 'running' || f?.status === 'pending' || st.loop?.running;
		let result = '';
		if (f?.status === 'done') {
			result = `<p class="mr-fix-done" role="status">Done: a new version was made. <a href="${esc(f.viewer_url || viewerHref(f.glb_url))}" target="_blank" rel="noopener">Open it</a> · <button type="button" class="mr-link" data-review-url="${esc(f.glb_url)}">Review the new version</button>. The original is unchanged.</p>`;
		} else if (f?.status === 'pending') {
			result = '<p class="mr-fix-note" role="status">Still generating. This updates by itself when it finishes.</p>';
		} else if (f?.status === 'failed' || f?.status === 'unavailable') {
			result = `<p class="mr-fix-error" role="alert">${esc(f.error)}</p>`;
		}
		return `
			<div class="mr-fix">
				<button type="button" class="mp-action mp-action--sm${issue.fix.safe ? '' : ' mr-fix--regen'}" data-fix="${esc(issue.id)}" ${busy ? 'disabled' : ''}>
					${f?.status === 'running' ? 'Running…' : f?.status === 'pending' ? 'Generating…' : esc(issue.fix.label || issue.fix.tool)}
				</button>
				<span class="mr-fix-tool"><code>${esc(issue.fix.tool)}</code>${issue.fix.safe ? '' : ' · makes a new model from scratch, so it is never run automatically'}</span>
				${result}
			</div>`;
	}

	function issueItem(issue) {
		return `
			<li class="mr-issue${st.focus === issue.id ? ' is-focus' : ''}" data-issue="${esc(issue.id)}">
				<button type="button" class="mr-issue-head" data-focus="${esc(issue.id)}" aria-pressed="${st.focus === issue.id}">
					<span class="mr-sev mr-sev-${issue.severity}">${esc(SEVERITY[issue.severity] || issue.severity)}</span>
					<span class="mr-where">${esc(VIEW_LABELS[issue.view] || issue.view)} · ${esc(issue.region)}</span>
				</button>
				<p class="mr-problem">${esc(issue.problem)}</p>
				${issue.evidence ? `<p class="mr-evidence">Seen: ${esc(issue.evidence)}</p>` : ''}
				${fixBlock(issue)}
			</li>`;
	}

	function loopBlock() {
		const safe = st.review.issues.filter((i) => i.fix?.safe);
		if (!safe.length && !st.loop) return '';
		if (st.loop?.running) {
			return `<div class="mr-loop" role="status"><p class="mr-loop-title">Applying safe fixes</p><p>Running ${safe.length} fix${safe.length === 1 ? '' : 'es'}, then looking at the result from every side again. This can take a few minutes.</p><div class="mr-loop-bar mp-skeleton" aria-hidden="true"></div></div>`;
		}
		if (st.loop?.error) {
			return `<div class="mr-loop"><p class="mr-fix-error" role="alert">${esc(st.loop.error)}</p><button type="button" class="mp-action mp-action--primary" data-apply>Try the safe fixes again</button></div>`;
		}
		const a = st.loop?.result;
		if (a) {
			const rounds = a.rounds
				.map((r) => {
					const made = r.applied.map((x) => `${esc(x.label)}: ${x.status === 'done' ? 'done' : esc(x.error || x.status)}`).join('; ');
					const after = r.critique ? ` → ${esc(VERDICT[r.critique.verdict] || r.critique.verdict)}, ${r.critique.issues?.length ?? 0} issue(s) left` : '';
					return `<li>Round ${r.round}: ${made}${after}${r.model_url ? ` · <a href="${esc(r.viewer_url || viewerHref(r.model_url))}" target="_blank" rel="noopener">version ${r.version ?? r.round}</a>` : ''}</li>`;
				})
				.join('');
			const best = a.best_glb_url && a.best_glb_url !== st.model.glbUrl;
			return `
				<div class="mr-loop">
					<p class="mr-loop-title">Safe fixes applied</p>
					<p>${esc(STOPPED[a.stopped] || a.stopped)}</p>
					${rounds ? `<ol class="mr-rounds">${rounds}</ol>` : ''}
					${best ? `<p><a class="mp-action mp-action--primary" href="${esc(a.best_viewer_url || viewerHref(a.best_glb_url))}" target="_blank" rel="noopener">Open the best version</a> <button type="button" class="mp-action" data-review-url="${esc(a.best_glb_url)}">Review it</button></p>` : '<p>The original stayed the best version.</p>'}
					${a.proposed?.length ? `<p class="mr-fix-note">Not run automatically: ${a.proposed.map((p) => esc(p.fix?.label || p.fix?.tool)).join(', ')}. Use its button above if you want it.</p>` : ''}
				</div>`;
		}
		return `
			<div class="mr-loop">
				<button type="button" class="mp-action mp-action--primary" data-apply>Apply safe fixes</button>
				<p class="mr-fix-note">Runs the ${safe.length} safe fix${safe.length === 1 ? '' : 'es'} (refine, region repaint, mesh repair), looks again, and stops when it is clean or stops improving. Every version is kept.</p>
			</div>`;
	}

	function render() {
		const intro = `<p class="mr-intro">Renders this model from six angles and lists what is wrong, where you can see it, and the tool that fixes it.</p>`;
		if (st.phase === 'idle') {
			host.innerHTML = `<h2 class="mp-manage-title" id="mp-review-title">Review this model</h2>${intro}<button type="button" class="mp-action mp-action--primary" data-start>Review this model</button>`;
		} else if (st.phase === 'reviewing') {
			host.innerHTML = `
				<h2 class="mp-manage-title" id="mp-review-title">Review this model</h2>
				<p class="mr-intro" role="status">Rendering six views and reviewing them. This usually takes about a minute.</p>
				<div class="mr-grid" aria-hidden="true">${VIEWS.map((v) => `<figure class="mr-frame"><div class="mp-skeleton mr-frame-skel"></div><figcaption><span>${VIEW_LABELS[v]}</span></figcaption></figure>`).join('')}</div>
				<div class="mp-skeleton mp-skeleton--line"></div><div class="mp-skeleton mp-skeleton--line mr-skel-short"></div>`;
		} else if (st.phase === 'error') {
			const e = st.error;
			host.innerHTML = `
				<h2 class="mp-manage-title" id="mp-review-title">Review this model</h2>
				<p class="mp-manage-error" role="alert">${esc(e.message)}</p>
				<div class="mp-manage-row">
					${e.signIn ? `<a class="mp-action mp-action--primary" href="/login?next=${encodeURIComponent(location.pathname)}">Sign in</a>` : ''}
					${e.retry !== false && !e.signIn ? '<button type="button" class="mp-action" data-start>Try again</button>' : ''}
				</div>`;
		} else {
			const r = st.review;
			const unavailable = r.critic === 'unavailable';
			const critic = r.critic === 'grok' ? 'Grok' : r.critic === 'platform-vision' ? 'the platform vision chain' : null;
			host.innerHTML = `
				<h2 class="mp-manage-title" id="mp-review-title">Review this model</h2>
				${
					unavailable
						? `<p class="mr-unavailable" role="status">${esc(r.message)}</p>`
						: `<p class="mr-verdict mr-verdict--${esc(r.verdict)}">${esc(VERDICT[r.verdict] || r.verdict)}</p>
							<p class="mr-summary">${esc(r.summary)}</p>
							<p class="mr-meta">Reviewed by ${esc(critic)}${r.critic_model ? ` (${esc(r.critic_model)})` : ''}${r.grok_note ? `. ${esc(r.grok_note)}` : ''}</p>`
				}
				<div class="mr-grid">${r.views.map(frameTile).join('')}</div>
				${
					unavailable
						? ''
						: r.issues.length
							? `<ol class="mr-issues">${r.issues.map(issueItem).join('')}</ol>${loopBlock()}`
							: '<p class="mr-clean">No faults found from any of the six views.</p>'
				}
				${r.notes?.length ? `<p class="mr-meta">Geometry: ${esc(r.notes.join(' '))}</p>` : ''}
				<div class="mp-manage-row"><button type="button" class="mp-action" data-start>Review again</button></div>`;
		}
		wire();
	}

	function wire() {
		host.querySelectorAll('[data-start]').forEach((b) => b.addEventListener('click', () => start()));
		host.querySelectorAll('[data-focus]').forEach((b) =>
			b.addEventListener('click', () => {
				st.focus = st.focus === b.dataset.focus ? null : b.dataset.focus;
				render();
				host.querySelector(`[data-focus="${CSS.escape(b.dataset.focus)}"]`)?.focus();
			}),
		);
		host.querySelectorAll('.mr-frame[data-view]').forEach((fig) =>
			fig.addEventListener('click', () => {
				const first = st.review.issues.find((i) => i.view === fig.dataset.view);
				if (!first) return;
				st.focus = first.id;
				render();
				host.querySelector(`[data-issue="${CSS.escape(first.id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
			}),
		);
		host.querySelectorAll('[data-fix]').forEach((b) => b.addEventListener('click', () => runOne(b.dataset.fix)));
		host.querySelectorAll('[data-apply]').forEach((b) => b.addEventListener('click', applySafe));
		host.querySelectorAll('[data-review-url]').forEach((b) =>
			b.addEventListener('click', () => {
				st.model = { ...st.model, glbUrl: b.dataset.reviewUrl };
				start();
			}),
		);
	}

	async function start() {
		st.phase = 'reviewing';
		st.error = null;
		st.focus = null;
		st.fixes = {};
		st.loop = null;
		render();
		try {
			st.review = await post({ glb_url: st.model.glbUrl, ...(st.model.prompt ? { prompt: st.model.prompt } : {}) });
			st.phase = 'done';
		} catch (err) {
			st.error = err;
			st.phase = 'error';
		}
		render();
		host.querySelector('#mp-review-title')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
	}

	async function pollPending(issueId, jobId) {
		for (let i = 0; i < POLL_LIMIT && st.fixes[issueId]?.job_id === jobId; i++) {
			await new Promise((r) => setTimeout(r, POLL_MS));
			let data;
			try {
				const res = await fetch(`/api/gpt-forge?job=${encodeURIComponent(jobId)}`, { credentials: 'include', headers: { accept: 'application/json' } });
				if (res.status === 429 || res.status >= 500) continue;
				data = await res.json();
				if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
			} catch (err) {
				st.fixes[issueId] = { status: 'failed', error: `Lost track of the generation: ${err.message}` };
				return render();
			}
			if (data.status === 'done' && data.glb_url) {
				st.fixes[issueId] = { status: 'done', glb_url: data.glb_url };
				return render();
			}
			if (data.status === 'failed') {
				st.fixes[issueId] = { status: 'failed', error: data.error || data.message || 'The generation failed.' };
				return render();
			}
		}
	}

	async function runOne(issueId) {
		const issue = st.review.issues.find((i) => i.id === issueId);
		if (!issue?.fix) return;
		st.fixes[issueId] = { status: 'running' };
		render();
		try {
			const out = await post({ glb_url: st.model.glbUrl, ...(st.model.prompt ? { prompt: st.model.prompt } : {}), fix: { tool: issue.fix.tool, args: issue.fix.args } });
			st.fixes[issueId] = out.fix;
			render();
			if (out.fix.status === 'pending' && out.fix.job_id) pollPending(issueId, out.fix.job_id);
		} catch (err) {
			st.fixes[issueId] = { status: 'failed', error: err.message };
			render();
		}
	}

	async function applySafe() {
		st.loop = { running: true };
		render();
		try {
			const out = await post({ glb_url: st.model.glbUrl, ...(st.model.prompt ? { prompt: st.model.prompt } : {}), apply: 'safe', max_rounds: 2 });
			st.loop = out.apply ? { running: false, result: out.apply } : { running: false, error: out.message || 'The critic could not review the model, so no fixes ran.' };
		} catch (err) {
			st.loop = { running: false, error: err.message };
		}
		render();
	}

	render();
}
