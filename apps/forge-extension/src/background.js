// background.js: the service worker that owns every Forge job. It starts jobs
// from the image right-click menu and the popup, polls them, and records each
// change in chrome.storage, which the popup draws from. Closing the popup never
// loses a job.
//
// Chrome can stop this worker at any time. An alarm runs while a job is
// unfinished, so a new worker picks up where the old one stopped.
//
// State lives in chrome.storage.local:
//   apiKey, account { id, name }, clientId, jobs: Job[] (newest first, max 20)
// and chrome.storage.sync: settings { tier, notify }.

import { ForgeError, getJob, imageUrlProblem, submitForge, viewerUrl } from './forge-api.js';

const MENU_ID = 'forge-image';
const POLL_ALARM = 'forge-poll';
const POLL_INTERVAL_MS = 4000;
const MAX_JOBS = 20;
/** Stop watching a job this long after it started; it keeps running on three.ws. */
const GIVE_UP_MS = 20 * 60 * 1000;
const DEFAULT_SETTINGS = { tier: 'draft', notify: true };
/** Chrome stops a worker after 30 s without an extension event or API call, even mid-request. */
const KEEP_ALIVE_MS = 20 * 1000;
/** Local ids of submits this worker instance is still waiting on. */
const submitting = new Set();

// ── storage ────────────────────────────────────────────────────────────────

// Every read-modify-write of the job list goes through this chain so a poll
// result and a popup action can never overwrite each other.
let queue = Promise.resolve();
function updateJobs(mutate) {
	const run = queue.then(async () => {
		const { jobs = [] } = await chrome.storage.local.get('jobs');
		const next = mutate(jobs).slice(0, MAX_JOBS);
		await chrome.storage.local.set({ jobs: next });
		await refreshBadge(next);
		return next;
	});
	queue = run.catch(() => {});
	return run;
}

function patchJob(id, patch) {
	return updateJobs((jobs) => jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)));
}

/** Store a job's final state and say so, unless the job was removed from the list meanwhile. */
async function finishJob(job, result, { notify = true } = {}) {
	const patch = { ...result, finishedAt: Date.now() };
	const jobs = await patchJob(job.id, patch);
	if (notify && jobs.some((j) => j.id === job.id)) await announce({ ...job, ...patch });
	return { ...job, ...patch };
}

const doneWith = (job, { glbUrl, previewImageUrl }) => ({
	status: 'done',
	glbUrl,
	viewerUrl: viewerUrl(glbUrl),
	previewImageUrl: previewImageUrl || job.previewImageUrl,
});

async function getSettings() {
	const { settings } = await chrome.storage.sync.get('settings');
	return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

async function getClientId() {
	const { clientId } = await chrome.storage.local.get('clientId');
	if (clientId) return clientId;
	const fresh = `ext-forge-${crypto.randomUUID()}`;
	await chrome.storage.local.set({ clientId: fresh });
	return fresh;
}

const isActive = (job) => job.status === 'submitting' || job.status === 'pending';

async function refreshBadge(jobs) {
	const active = jobs.filter(isActive).length;
	await chrome.action.setBadgeBackgroundColor({ color: '#6d5cff' });
	await chrome.action.setBadgeText({ text: active ? String(active) : '' });
}

// ── submitting ─────────────────────────────────────────────────────────────

function hostOf(url) {
	try {
		return new URL(url).hostname.replace(/^www\./, '');
	} catch {
		return null;
	}
}

/**
 * Record the job first (so the popup shows it at once), then submit it.
 * Resolves with the stored job; a refusal is stored on the job as `failed`.
 */
async function startJob({ prompt, imageUrl, pageUrl, tier, origin }) {
	const settings = await getSettings();
	// An image that cannot be sent may have a link of many megabytes, which
	// would fill the storage quota, or one that holds a login.
	const keptImageUrl = imageUrl && !imageUrlProblem(imageUrl) ? imageUrl : null;
	const job = {
		id: crypto.randomUUID(),
		source: imageUrl ? 'image' : 'prompt',
		prompt: imageUrl ? null : String(prompt || '').trim(),
		imageUrl: keptImageUrl,
		// Only the site's name is kept, to label the job; never the page address.
		pageHost: pageUrl ? hostOf(pageUrl) : null,
		tier: tier || settings.tier,
		origin,
		status: 'submitting',
		jobId: null,
		glbUrl: null,
		viewerUrl: null,
		previewImageUrl: keptImageUrl,
		etaRemainingSeconds: null,
		elapsedSeconds: null,
		error: null,
		createdAt: Date.now(),
		finishedAt: null,
	};
	submitting.add(job.id);
	const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), KEEP_ALIVE_MS);
	try {
		await updateJobs((jobs) => [job, ...jobs]);
		await chrome.alarms.create(POLL_ALARM, { periodInMinutes: 0.5 });
		const { apiKey } = await chrome.storage.local.get('apiKey');
		const result = await submitForge({
			apiKey,
			clientId: await getClientId(),
			prompt: job.prompt,
			imageUrl,
			tier: job.tier,
		});
		if (result.glbUrl) return await finishJob(job, doneWith(job, result));
		const pending = {
			status: 'pending',
			jobId: result.jobId,
			previewImageUrl: result.previewImageUrl || job.previewImageUrl,
			etaRemainingSeconds: result.etaSeconds,
		};
		await patchJob(job.id, pending);
		ensurePolling();
		return { ...job, ...pending };
	} catch (err) {
		const failed = {
			status: 'failed',
			error: err instanceof ForgeError ? err.message : 'Something went wrong starting the model. Try again.',
			errorCode: err?.code || 'unknown',
		};
		return await finishJob(job, failed, { notify: origin === 'menu' });
	} finally {
		clearInterval(keepAlive);
		submitting.delete(job.id);
	}
}

// ── polling ────────────────────────────────────────────────────────────────

let polling = false;
let pollAgain = false;

async function pollOnce() {
	const { jobs = [] } = await chrome.storage.local.get('jobs');
	const pending = jobs.filter((j) => j.status === 'pending' && j.jobId);
	const clientId = await getClientId();
	for (const job of pending) {
		if (Date.now() - job.createdAt > GIVE_UP_MS) {
			const stale = {
				status: 'failed',
				errorCode: 'timeout',
				error: 'Still not finished after 20 minutes. It keeps running on three.ws: find it under Your creations on three.ws/forge.',
			};
			await finishJob(job, stale, { notify: false });
			continue;
		}
		const state = await getJob({ jobId: job.jobId, clientId });
		if (state.status === 'done') {
			await finishJob(job, doneWith(job, state));
		} else if (state.status === 'failed') {
			await finishJob(job, { status: 'failed', error: state.error, errorCode: state.code });
		} else if (!state.transient) {
			await patchJob(job.id, {
				etaRemainingSeconds: state.etaRemainingSeconds,
				elapsedSeconds: state.elapsedSeconds,
				serverStatus: state.serverStatus || null,
				previewImageUrl: state.previewImageUrl || job.previewImageUrl,
			});
		}
	}
	const { jobs: after = [] } = await chrome.storage.local.get('jobs');
	return after.some((j) => j.status === 'pending');
}

/** One loop at a time: runs until nothing is pending, or once more when asked to while running. */
async function ensurePolling() {
	pollAgain = true;
	if (polling) return;
	polling = true;
	try {
		while (pollAgain) {
			pollAgain = false;
			await chrome.alarms.create(POLL_ALARM, { periodInMinutes: 0.5 });
			while (await pollOnce()) {
				await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
			}
			if (!submitting.size) await chrome.alarms.clear(POLL_ALARM);
		}
	} finally {
		polling = false;
	}
}

// ── notifications ──────────────────────────────────────────────────────────

function label(job) {
	if (job.source === 'image') return job.pageHost ? `From an image on ${job.pageHost}` : 'From an image';
	const p = job.prompt || '';
	return p.length > 90 ? `${p.slice(0, 89)}…` : p;
}

async function announce(job) {
	const settings = await getSettings();
	if (!settings.notify) return;
	const done = job.status === 'done';
	await chrome.notifications.create(`forge:${job.id}`, {
		type: 'basic',
		iconUrl: 'icons/icon-128.png',
		title: done ? 'Your 3D model is ready' : 'The 3D model could not be made',
		message: done ? `${label(job)}. Click to open it in 3D.` : job.error || 'Try again from the extension.',
		priority: done ? 1 : 0,
	});
}

chrome.notifications.onClicked.addListener(async (notificationId) => {
	if (!notificationId.startsWith('forge:')) return;
	const id = notificationId.slice('forge:'.length);
	const { jobs = [] } = await chrome.storage.local.get('jobs');
	const job = jobs.find((j) => j.id === id);
	chrome.notifications.clear(notificationId);
	if (job?.viewerUrl) chrome.tabs.create({ url: job.viewerUrl });
	else if (job?.errorCode === 'sign_in_required') chrome.runtime.openOptionsPage();
});

// ── context menu ───────────────────────────────────────────────────────────

function installMenu() {
	chrome.contextMenus.removeAll(() => {
		chrome.contextMenus.create({
			id: MENU_ID,
			title: 'Make a 3D model from this image',
			contexts: ['image'],
		});
	});
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
	if (info.menuItemId !== MENU_ID || !info.srcUrl) return;
	const { apiKey } = await chrome.storage.local.get('apiKey');
	if (!apiKey) {
		// Keep only the site's hostname, never the full page address. A link that
		// cannot be sent may be megabytes long or hold a login: keep only the reason.
		const host = hostOf(info.pageUrl || tab?.url || '');
		const problem = imageUrlProblem(info.srcUrl);
		await chrome.storage.local.set({
			pendingImage: { imageUrl: problem ? null : info.srcUrl, pageUrl: host ? `https://${host}/` : null, problem },
		});
		chrome.runtime.openOptionsPage();
		return;
	}
	const job = await startJob({ imageUrl: info.srcUrl, pageUrl: info.pageUrl || tab?.url, origin: 'menu' });
	if (job.status === 'pending' && (await getSettings()).notify) {
		await chrome.notifications.create(`forge:${job.id}`, {
			type: 'basic',
			iconUrl: 'icons/icon-128.png',
			title: 'Making your 3D model',
			message: `${label(job)}. You will get another notification when it is ready.`,
			priority: 0,
		});
	}
});

// ── messages from the popup and settings page ──────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
	if (sender.id !== chrome.runtime.id) return false;
	(async () => {
		switch (msg?.type) {
			case 'forge':
				return { job: await startJob({ prompt: msg.prompt, tier: msg.tier, origin: 'popup' }) };
			case 'forge-image':
				return { job: await startJob({ imageUrl: msg.imageUrl, pageUrl: msg.pageUrl, tier: msg.tier, origin: 'settings' }) };
			case 'retry': {
				const { jobs = [] } = await chrome.storage.local.get('jobs');
				const old = jobs.find((j) => j.id === msg.id);
				if (!old) return { error: 'That job is gone.' };
				await updateJobs((list) => list.filter((j) => j.id !== old.id));
				return {
					job: await startJob({
						prompt: old.prompt,
						imageUrl: old.imageUrl,
						pageUrl: old.pageHost ? `https://${old.pageHost}/` : null,
						tier: old.tier,
						origin: 'popup',
					}),
				};
			}
			case 'remove':
				await updateJobs((list) => list.filter((j) => j.id !== msg.id));
				return { ok: true };
			case 'wake':
				await resumeJobs();
				return { ok: true };
			case 'clear-finished':
				await updateJobs((list) => list.filter(isActive));
				return { ok: true };
			default:
				return { error: 'unknown message' };
		}
	})()
		.then(sendResponse)
		.catch((err) => sendResponse({ error: err?.message || 'Something went wrong.' }));
	return true;
});

/**
 * Pick up after a worker that Chrome stopped. A submit this worker is not
 * waiting on lost its answer and has no job id, so all that is left is to say so.
 */
async function resumeJobs() {
	await updateJobs((list) =>
		list.map((j) =>
			j.status === 'submitting' && !submitting.has(j.id)
				? {
						...j,
						status: 'failed',
						errorCode: 'interrupted',
						error: 'The browser stopped before three.ws answered. The model may still be building: look on three.ws/forge before you try again.',
						finishedAt: Date.now(),
					}
				: j,
		),
	);
	ensurePolling();
}

// ── lifecycle ──────────────────────────────────────────────────────────────

chrome.alarms.onAlarm.addListener((alarm) => {
	if (alarm.name === POLL_ALARM) resumeJobs();
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
	installMenu();
	await getClientId();
	await resumeJobs();
	if (reason === 'install') {
		const { apiKey } = await chrome.storage.local.get('apiKey');
		if (!apiKey) chrome.runtime.openOptionsPage();
	}
});

chrome.runtime.onStartup.addListener(resumeJobs);
