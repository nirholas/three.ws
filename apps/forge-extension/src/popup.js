// popup.js: the toolbar popup. Connects the API key, sends a text prompt to the
// service worker, and renders every job from chrome.storage as it changes.
// The worker owns submitting and polling; this page only reads state and sends
// messages, so closing it never interrupts a model.

import { PROMPT_MAX, PROMPT_MIN } from './forge-api.js';
import { connectKey, readAccount } from './account.js';
import { mountModel } from './model-view.js';

const $ = (id) => document.getElementById(id);
const els = {
	account: $('account'),
	connect: $('connect'),
	keyForm: $('key-form'),
	keyInput: $('key-input'),
	keySave: $('key-save'),
	keyMsg: $('key-msg'),
	form: $('forge-form'),
	prompt: $('prompt'),
	counter: $('counter'),
	forgeBtn: $('forge-btn'),
	forgeMsg: $('forge-msg'),
	jobsSection: $('jobs-section'),
	jobs: $('jobs'),
	jobsEmpty: $('jobs-empty'),
	clearFinished: $('clear-finished'),
};

/** Job ids whose inline 3D viewer is open, kept across re-renders. */
const openViewers = new Set();
/** Mounted viewers by job id: { node, glbUrl, dispose }. Reused across re-renders. */
const viewers = new Map();

function viewerFor(job) {
	const live = viewers.get(job.id);
	if (live && live.glbUrl === job.glbUrl) return live.node;
	live?.dispose();
	const node = el('div', { class: 'viewer', role: 'group', 'aria-label': `3D view of ${jobTitle(job)}` });
	viewers.set(job.id, { node, glbUrl: job.glbUrl, dispose: () => {} });
	// Mount once the node is in the document so the renderer can measure it.
	requestAnimationFrame(() => {
		const entry = viewers.get(job.id);
		if (entry?.node === node) entry.dispose = mountModel(node, job.glbUrl);
	});
	return node;
}

function dropViewers(keepIds) {
	for (const [id, entry] of viewers) {
		if (keepIds.has(id)) continue;
		entry.dispose();
		viewers.delete(id);
	}
}

function send(message) {
	return chrome.runtime.sendMessage(message);
}

function setMsg(el, text, tone) {
	el.textContent = text || '';
	el.className = `field-msg${tone ? ` ${tone}` : ''}`;
}

// ── account ────────────────────────────────────────────────────────────────

async function renderAccount() {
	const acct = await readAccount();
	const connected = Boolean(acct);
	els.connect.hidden = connected;
	els.form.hidden = !connected;
	els.jobsSection.hidden = !connected;
	els.account.textContent = connected
		? `Signed in as ${acct.account?.name || 'your three.ws account'}`
		: 'Text and images to 3D';
	if (!connected) els.keyInput.focus();
	return connected;
}

els.keyForm.addEventListener('submit', async (e) => {
	e.preventDefault();
	els.keySave.disabled = true;
	setMsg(els.keyMsg, 'Checking the key with three.ws...');
	try {
		const account = await connectKey(els.keyInput.value);
		els.keyInput.value = '';
		setMsg(els.keyMsg, `Connected as ${account.name}.`, 'ok');
		await renderAccount();
		await renderJobs();
		els.prompt.focus();
	} catch (err) {
		setMsg(els.keyMsg, err.message, 'warn');
	} finally {
		els.keySave.disabled = false;
	}
});

// ── prompt form ────────────────────────────────────────────────────────────

function updateCounter() {
	const n = els.prompt.value.trim().length;
	els.counter.textContent = `${els.prompt.value.length} / ${PROMPT_MAX}`;
	els.counter.classList.toggle('over', els.prompt.value.length > PROMPT_MAX);
	return n;
}

els.prompt.addEventListener('input', () => {
	updateCounter();
	setMsg(els.forgeMsg, '');
	chrome.storage.session?.set({ draftPrompt: els.prompt.value }).catch(() => {});
});

els.prompt.addEventListener('keydown', (e) => {
	if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) els.form.requestSubmit();
});

document.querySelectorAll('input[name="tier"]').forEach((radio) => {
	radio.addEventListener('change', async () => {
		const { settings = {} } = await chrome.storage.sync.get('settings');
		await chrome.storage.sync.set({ settings: { ...settings, tier: radio.value } });
	});
});

els.form.addEventListener('submit', async (e) => {
	e.preventDefault();
	const prompt = els.prompt.value.trim();
	if (prompt.length < PROMPT_MIN) {
		setMsg(els.forgeMsg, `Describe one object in at least ${PROMPT_MIN} characters.`, 'warn');
		els.prompt.focus();
		return;
	}
	const tier = document.querySelector('input[name="tier"]:checked')?.value || 'draft';
	els.forgeBtn.disabled = true;
	els.forgeBtn.textContent = 'Sending to three.ws...';
	// Clear the draft first: this popup may be closed before the answer comes, and
	// a draft left behind would invite sending the same prompt again.
	els.prompt.value = '';
	updateCounter();
	await chrome.storage.session?.remove('draftPrompt').catch(() => {});
	const putBack = () => {
		if (els.prompt.value) return;
		els.prompt.value = prompt;
		updateCounter();
		chrome.storage.session?.set({ draftPrompt: prompt }).catch(() => {});
	};
	try {
		const res = await send({ type: 'forge', prompt, tier });
		if (res?.error) throw new Error(res.error);
		if (res?.job?.status === 'failed') putBack();
	} catch (err) {
		putBack();
		setMsg(els.forgeMsg, err.message || 'Could not send the prompt. Try again.', 'warn');
	} finally {
		els.forgeBtn.disabled = false;
		els.forgeBtn.textContent = 'Make 3D model';
	}
});

// ── jobs ───────────────────────────────────────────────────────────────────

function el(tag, attrs = {}, children = []) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (v === null || v === undefined || v === false) continue;
		if (k === 'class') node.className = v;
		else if (k === 'text') node.textContent = v;
		else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
		else node.setAttribute(k, v === true ? '' : v);
	}
	for (const child of [].concat(children)) if (child) node.append(child);
	return node;
}

function jobTitle(job) {
	if (job.source === 'image') return job.pageHost ? `Image from ${job.pageHost}` : 'Image from the web';
	return job.prompt || 'Untitled model';
}

function seconds(n) {
	if (n === null || n === undefined) return null;
	if (n < 60) return `${Math.max(1, Math.round(n))}s`;
	return `${Math.round(n / 60)} min`;
}

function pendingMeta(job) {
	if (job.status === 'submitting') return 'Sending to three.ws...';
	const left = seconds(job.etaRemainingSeconds);
	const queued = job.serverStatus === 'queued';
	if (left && job.etaRemainingSeconds > 1) return `${queued ? 'Queued' : 'Building'} · about ${left} left`;
	return queued ? 'Queued · starting soon' : 'Building the model...';
}

/** Real progress from the server's elapsed and remaining seconds, or null when unknown. */
function progressRatio(job) {
	const { elapsedSeconds: e, etaRemainingSeconds: r } = job;
	if (typeof e !== 'number' || typeof r !== 'number' || e + r <= 0) return null;
	return Math.min(0.97, Math.max(0.03, e / (e + r)));
}

function renderJob(job) {
	const tierLabel = job.tier ? job.tier[0].toUpperCase() + job.tier.slice(1) : 'Draft';
	const active = job.status === 'pending' || job.status === 'submitting';
	const thumb = job.previewImageUrl
		? el('img', { class: 'thumb', src: job.previewImageUrl, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
		: el('div', { class: 'thumb', 'aria-hidden': 'true' });
	thumb.addEventListener?.('error', () => thumb.replaceWith(el('div', { class: 'thumb', 'aria-hidden': 'true' })));

	let metaText = tierLabel;
	let metaTone = '';
	if (active) metaText = `${tierLabel} · ${pendingMeta(job)}`;
	else if (job.status === 'done') {
		metaText = `${tierLabel} · Ready`;
		metaTone = 'ok';
	} else if (job.status === 'failed') {
		metaText = `${tierLabel} · Not made`;
		metaTone = 'warn';
	}

	const body = el('div', { class: 'job-body' }, [
		el('p', { class: 'job-title', text: jobTitle(job), title: jobTitle(job) }),
		el('p', { class: `job-meta ${metaTone}`, text: metaText }),
	]);

	if (active) {
		const ratio = progressRatio(job);
		const bar = el('div', {
			class: `progress${ratio === null ? ' indeterminate' : ''}`,
			role: 'progressbar',
			'aria-label': 'Model progress',
			...(ratio === null ? {} : { 'aria-valuenow': String(Math.round(ratio * 100)), 'aria-valuemin': '0', 'aria-valuemax': '100' }),
		});
		const fill = el('i');
		if (ratio !== null) fill.style.width = `${Math.round(ratio * 100)}%`;
		bar.append(fill);
		body.append(bar);
	}

	if (job.status === 'failed' && job.error) body.append(el('p', { class: 'job-error', text: job.error }));

	const remove = el('button', {
		type: 'button',
		class: 'icon-btn remove',
		'aria-label': `Remove ${jobTitle(job)} from this list`,
		title: active ? 'Hide from this list (the model keeps building on three.ws)' : 'Remove from this list',
		onclick: () => send({ type: 'remove', id: job.id }),
	});
	remove.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7l-1.4-1.4L9.2 12 2.9 5.7l1.4-1.4 6.3 6.3 6.3-6.3z"/></svg>';

	const item = el('li', { class: 'job', 'data-id': job.id, 'data-status': job.status }, [el('div', { class: 'job-top' }, [thumb, body, remove])]);

	const actions = el('div', { class: 'job-actions' });
	if (job.status === 'done' && job.glbUrl) {
		const viewerOpen = openViewers.has(job.id);
		actions.append(
			el('button', {
				type: 'button',
				class: 'btn small',
				'aria-expanded': viewerOpen ? 'true' : 'false',
				text: viewerOpen ? 'Hide 3D' : 'View in 3D',
				onclick: async () => {
					const opening = !openViewers.has(job.id);
					if (opening) openViewers.add(job.id);
					else openViewers.delete(job.id);
					await renderJobs();
					// Bring the whole card, viewer included, into the 600px popup.
					if (opening) viewers.get(job.id)?.node.closest('.job')?.scrollIntoView({ block: 'nearest' });
				},
			}),
			el('a', { class: 'btn small secondary', href: job.glbUrl, target: '_blank', rel: 'noopener', download: '', text: 'Download GLB' }),
			el('button', {
				type: 'button',
				class: 'btn small secondary',
				text: 'Copy link',
				onclick: async (e) => {
					const btn = e.currentTarget;
					try {
						await navigator.clipboard.writeText(job.viewerUrl);
						btn.textContent = 'Copied';
					} catch {
						btn.textContent = 'Copy failed';
					}
					setTimeout(() => (btn.textContent = 'Copy link'), 1600);
				},
			}),
		);
		item.append(actions);
		if (viewerOpen) {
			item.append(
				viewerFor(job),
				el('a', { class: 'viewer-open', href: job.viewerUrl, target: '_blank', rel: 'noopener', text: 'Open full screen on three.ws' }),
			);
		}
	} else if (job.status === 'failed') {
		if (job.errorCode === 'sign_in_required') {
			actions.append(el('button', { type: 'button', class: 'btn small', text: 'Open settings', onclick: () => chrome.runtime.openOptionsPage() }));
		} else if (job.errorCode !== 'invalid_image_url') {
			actions.append(el('button', { type: 'button', class: 'btn small', text: 'Try again', onclick: () => send({ type: 'retry', id: job.id }) }));
		}
		if (job.errorCode === 'timeout' || job.errorCode === 'interrupted') {
			actions.append(el('a', { class: 'btn small secondary', href: 'https://three.ws/forge', target: '_blank', rel: 'noopener', text: 'Open three.ws/forge' }));
		}
		if (actions.childElementCount) item.append(actions);
	}
	return item;
}

/** The list is rebuilt on every poll, which would drop keyboard focus to the page. */
function rememberFocus() {
	const controls = (item) => [...item.querySelectorAll('button, a, canvas')];
	const item = document.activeElement?.closest('.job');
	if (!item) return () => {};
	const { id, status } = item.dataset;
	const index = controls(item).indexOf(document.activeElement);
	return () => {
		const next = [...els.jobs.children].find((node) => node.dataset.id === id && node.dataset.status === status);
		if (next) controls(next)[index]?.focus({ preventScroll: true });
	};
}

async function renderJobs() {
	const { jobs = [] } = await chrome.storage.local.get('jobs');
	for (const id of [...openViewers]) {
		if (!jobs.some((j) => j.id === id && j.status === 'done')) openViewers.delete(id);
	}
	dropViewers(openViewers);
	const restoreFocus = rememberFocus();
	els.jobs.replaceChildren(...jobs.map(renderJob));
	restoreFocus();
	els.jobsEmpty.hidden = jobs.length > 0;
	els.clearFinished.hidden = !jobs.some((j) => j.status === 'done' || j.status === 'failed');
}

els.clearFinished.addEventListener('click', async () => {
	openViewers.clear();
	await send({ type: 'clear-finished' });
});

$('open-settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

chrome.storage.onChanged.addListener((changes, area) => {
	if (area === 'local' && changes.jobs) renderJobs();
	if (area === 'local' && (changes.apiKey || changes.account)) renderAccount();
});

// ── boot ───────────────────────────────────────────────────────────────────

(async () => {
	const { settings = {} } = await chrome.storage.sync.get('settings');
	const tier = settings.tier || 'draft';
	const radio = document.querySelector(`input[name="tier"][value="${tier}"]`);
	if (radio) radio.checked = true;
	const draft = await chrome.storage.session?.get('draftPrompt').catch(() => ({}));
	if (draft?.draftPrompt) els.prompt.value = draft.draftPrompt;
	updateCounter();
	const connected = await renderAccount();
	await renderJobs();
	if (connected) els.prompt.focus();
	send({ type: 'wake' }).catch(() => {});
})();
