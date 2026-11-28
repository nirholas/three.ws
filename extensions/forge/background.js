// background.js: the service worker that owns every Forge job.
//
//   • Right-click any image: "Make a 3D model from this image" sends its URL to
//     three.ws Forge (image to 3D).
//   • The popup's prompt box sends text here (text to 3D). Submitting from the
//     worker means closing the popup never loses a job.
//   • One poll loop reads every unfinished job until it is done or failed, then
//     updates chrome.storage (the popup re-renders from it) and, when enabled,
//     shows a notification that opens the model in the three.ws viewer.
//   • A 30 second alarm restarts the loop if Chrome put the worker to sleep.
//
// State lives in chrome.storage.local:
//   apiKey, account { id, name }, clientId, jobs: Job[] (newest first, max 20)
// and chrome.storage.sync: settings { tier, notify }.

import { ForgeError, getJob, submitForge, viewerUrl } from './forge-api.js';

const MENU_ID = 'forge-image';
const POLL_ALARM = 'forge-poll';
const POLL_INTERVAL_MS = 4000;
const MAX_JOBS = 20;
/** Stop watching a job this long after it started; it keeps running on three.ws. */
const GIVE_UP_MS = 20 * 60 * 1000;
const DEFAULT_SETTINGS = { tier: 'draft', notify: true };
/** Submits that can finish inside the request (the inline lanes) take up to ~4 minutes. */
const SUBMIT_GRACE_MS = 6 * 60 * 1000;
/** Local ids of submits this worker instance is still waiting on. */
const submitting = new Set();

// ── storage ────────────────────────────────────────────────────────────────

// Every read-modify-write of the job list goes through this chain so a poll
// result and a popup action can never overwrite each other.
let queue = Promise.resolve();
function updateJobs(mutate) {
	const run = queue.then(async () => {
		const { jobs = [] } = await chrome.storage.local.get('jobs');
		const next = mutate(jobs.map((j) => ({ ...j }))) || jobs;
		await chrome.storage.local.set({ jobs: next.slice(0, MAX_JOBS) });
		await refreshBadge(next);
		return next;
	});
	queue = run.catch(() => {});
	return run;
}

function patchJob(id, patch) {
	return updateJobs((jobs) => jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)));
}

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
	const job = {
		id: crypto.randomUUID(),
		source: imageUrl ? 'image' : 'prompt',
		prompt: imageUrl ? null : String(prompt || '').trim(),
		imageUrl: imageUrl || null,
		// Only the site's name is kept, to label the job; never the page address.
		pageHost: pageUrl ? hostOf(pageUrl) : null,
		tier: tier || settings.tier,
		origin,
		status: 'submitting',
		jobId: null,
		glbUrl: null,
		viewerUrl: null,
		previewImageUrl: imageUrl || null,
		etaRemainingSeconds: null,
		elapsedSeconds: null,
		error: null,
		createdAt: Date.now(),
		finishedAt: null,
	};
	await updateJobs((jobs) => [job, ...jobs]);

	const { apiKey } = await chrome.storage.local.get('apiKey');
	submitting.add(job.id);
	try {
		const result = await submitForge({
			apiKey,
			clientId: await getClientId(),
			prompt: job.prompt,
			imageUrl: job.imageUrl,
			tier: job.tier,
		});
		if (result.glbUrl) {
			const done = {
				status: 'done',
				glbUrl: result.glbUrl,
				viewerUrl: viewerUrl(result.glbUrl),
				previewImageUrl: result.previewImageUrl || job.previewImageUrl,
				finishedAt: Date.now(),
			};
			await patchJob(job.id, done);
			await announce({ ...job, ...done });
			return { ...job, ...done };
		}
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
			finishedAt: Date.now(),
		};
		await patchJob(job.id, failed);
		if (origin === 'menu') await announce({ ...job, ...failed });
		return { ...job, ...failed };
	} finally {
		submitting.delete(job.id);
	}
}

// ── polling ────────────────────────────────────────────────────────────────

let polling = false;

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
				finishedAt: Date.now(),
			};
			await patchJob(job.id, stale);
			continue;
		}
		const state = await getJob({ jobId: job.jobId, clientId });
		if (state.status === 'done') {
			const done = {
				status: 'done',
				glbUrl: state.glbUrl,
				viewerUrl: viewerUrl(state.glbUrl),
				previewImageUrl: state.previewImageUrl || job.previewImageUrl,
				finishedAt: Date.now(),
			};
			await patchJob(job.id, done);
			await announce({ ...job, ...done });
		} else if (state.status === 'failed') {
			const failed = {
				status: 'failed',
				error: state.error,
				errorCode: state.code,
				finishedAt: Date.now(),
			};
			await patchJob(job.id, failed);
			await announce({ ...job, ...failed });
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

/** Single-flight loop: runs until nothing is pending. The alarm restarts it after a worker sleep. */
async function ensurePolling() {
	await chrome.alarms.create(POLL_ALARM, { periodInMinutes: 0.5 });
	if (polling) return;
	polling = true;
	try {
		while (await pollOnce()) {
			await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
		}
		await chrome.alarms.clear(POLL_ALARM);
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
		// Keep only the site's hostname, never the full page address.
		const host = hostOf(info.pageUrl || tab?.url || '');
		await chrome.storage.local.set({ pendingImage: { imageUrl: info.srcUrl, pageUrl: host ? `https://${host}/` : null } });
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
			case 'wake': {
				// The popup opened: settle requests that died with a sleeping worker and
				// make sure unfinished jobs are being watched.
				await sweepOrphans(SUBMIT_GRACE_MS);
				const { jobs = [] } = await chrome.storage.local.get('jobs');
				if (jobs.some((j) => j.status === 'pending')) ensurePolling();
				return { ok: true };
			}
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
 * A job still "submitting" after `olderThanMs` lost its answer (the browser
 * closed or Chrome stopped the worker mid-request), so it never got a job id.
 * Mark it failed so the person can retry instead of watching it forever.
 */
async function sweepOrphans(olderThanMs) {
	const cutoff = Date.now() - olderThanMs;
	await updateJobs((list) =>
		list.map((j) =>
			j.status === 'submitting' && j.createdAt <= cutoff && !submitting.has(j.id)
				? { ...j, status: 'failed', errorCode: 'interrupted', error: 'three.ws never answered this request. Try again.', finishedAt: Date.now() }
				: j,
		),
	);
}

// ── lifecycle ──────────────────────────────────────────────────────────────

chrome.alarms.onAlarm.addListener((alarm) => {
	if (alarm.name === POLL_ALARM) ensurePolling();
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
	installMenu();
	await getClientId();
	const { jobs = [] } = await chrome.storage.local.get('jobs');
	await refreshBadge(jobs);
	if (jobs.some((j) => j.status === 'pending')) ensurePolling();
	if (reason === 'install') {
		const { apiKey } = await chrome.storage.local.get('apiKey');
		if (!apiKey) chrome.runtime.openOptionsPage();
	}
});

chrome.runtime.onStartup.addListener(async () => {
	await sweepOrphans(0);
	const { jobs = [] } = await chrome.storage.local.get('jobs');
	await refreshBadge(jobs);
	if (jobs.some((j) => j.status === 'pending')) ensurePolling();
});
