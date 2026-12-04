// /integrations/linear: the install page for the three.ws agent in Linear.
//
// It keeps the Add to Linear button honest (it asks /api/linear/status whether
// OAuth is configured), explains where an install attempt ended (the OAuth
// callback redirects here with ?installed=1&workspace= or ?install=<status>),
// and, for a signed-in visitor, lists the workspaces they installed the agent
// into with a Remove button for each.

import { confirmAction } from './shared/confirm-action.js';
import { apiFetch, noteSession } from './api.js';

const STATUS_URL = '/api/linear/status';
const INSTALL_URL = '/api/linear/install';
const INSTALLS_URL = '/api/linear/installs';
const URL_KEY = /^[a-z0-9-]{1,64}$/i;

export const OUTCOMES = {
	cancelled: {
		tone: 'warn',
		title: 'Install cancelled',
		text: 'Nothing was added to your Linear workspace. You can start again whenever you are ready.',
		retry: true,
	},
	expired: {
		tone: 'warn',
		title: 'That install link expired',
		text: 'An install has 15 minutes to finish, in the same browser that started it. Start again from this page.',
		retry: true,
	},
	failed: {
		tone: 'error',
		title: 'Linear did not finish the install',
		text: 'Linear returned an error while handing over access. Try again; if it keeps failing, email support@three.ws with the time you tried.',
		retry: true,
		support: true,
	},
	rate_limited: {
		tone: 'warn',
		title: 'Too many install attempts',
		text: 'This account started a lot of installs in the last hour. Wait a few minutes, then try again.',
		retry: true,
	},
	not_configured: {
		tone: 'error',
		title: 'Linear installs are paused',
		text: 'The three.ws Linear app is not accepting new workspaces right now. Forge makes the same models in your browser in the meantime.',
		forge: true,
	},
};

/** Where an install attempt ended, from the page's query string. */
export function readOutcome(search) {
	const q = new URLSearchParams(search);
	if (q.get('installed') === '1') {
		const workspace = q.get('workspace');
		return { kind: 'installed', workspace: URL_KEY.test(workspace || '') ? workspace : null };
	}
	const status = q.get('install');
	if (status && Object.hasOwn(OUTCOMES, status)) return { kind: status };
	return null;
}

/** "3 models · last used 2 hours ago" style summary for one install. */
export function installSummary(install, now = Date.now()) {
	const n = Number(install.session_count) || 0;
	const parts = [n === 0 ? 'No models yet' : `${n} ${n === 1 ? 'model' : 'models'}`];
	if (install.revoked_at) parts.push(`removed ${relative(install.revoked_at, now)}`);
	else if (install.last_session_at) parts.push(`last used ${relative(install.last_session_at, now)}`);
	else parts.push(`added ${relative(install.created_at, now)}`);
	return parts.join(' · ');
}

function relative(when, now) {
	const t = new Date(when).getTime();
	if (!Number.isFinite(t)) return 'recently';
	const s = Math.max(0, Math.round((now - t) / 1000));
	if (s < 60) return 'just now';
	const units = [
		[86400 * 365, 'year'],
		[86400 * 30, 'month'],
		[86400, 'day'],
		[3600, 'hour'],
		[60, 'minute'],
	];
	for (const [size, name] of units) {
		if (s >= size) {
			const v = Math.floor(s / size);
			return `${v} ${name}${v === 1 ? '' : 's'} ago`;
		}
	}
	return 'just now';
}

function el(tag, props = {}, children = []) {
	const node = Object.assign(document.createElement(tag), props);
	node.append(...children);
	return node;
}

function linkButton(label, href, primary = false) {
	return el('a', { className: primary ? 'lnx-btn lnx-btn--primary' : 'lnx-btn', href, textContent: label });
}

function showResult({ tone, title, text, actions }) {
	const box = document.getElementById('lnxResult');
	if (!box) return;
	box.dataset.tone = tone;
	document.getElementById('lnxResultTitle').textContent = title;
	document.getElementById('lnxResultText').textContent = text;
	document.getElementById('lnxResultActions').replaceChildren(...actions);
	box.hidden = false;
	box.focus({ preventScroll: true });
	box.scrollIntoView({ block: 'nearest' });
}

function renderOutcome(outcome) {
	if (outcome.kind === 'installed') {
		const actions = [];
		if (outcome.workspace) actions.push(linkButton('Open Linear', `https://linear.app/${outcome.workspace}`, true));
		actions.push(linkButton('What you can say', '#lnxUse'));
		showResult({
			tone: 'ok',
			title: 'three.ws is in your Linear workspace',
			text: 'Mention @three.ws on any issue with a description, or delegate an issue to three.ws. The model comes back in the thread and is attached to the issue.',
			actions,
		});
		return;
	}
	const o = OUTCOMES[outcome.kind];
	const actions = [];
	if (o.retry) actions.push(linkButton('Try again', INSTALL_URL, true));
	if (o.forge) actions.push(linkButton('Open Forge', '/forge', true));
	if (o.support) actions.push(linkButton('Email support', 'mailto:support@three.ws'));
	showResult({ tone: o.tone, title: o.title, text: o.text, actions });
}

function setInstallState(available) {
	const btn = document.getElementById('lnxInstall');
	const note = document.getElementById('lnxInstallNote');
	if (!btn) return;
	btn.dataset.state = available ? 'available' : 'unavailable';
	if (available) {
		btn.removeAttribute('aria-disabled');
		return;
	}
	btn.setAttribute('aria-disabled', 'true');
	btn.removeAttribute('href');
	btn.setAttribute('role', 'link');
	if (note) {
		note.replaceChildren(
			'Linear installs are paused right now while the app is being set up. ',
			el('a', { href: '/forge', textContent: 'Forge' }),
			' makes the same models in your browser in the meantime.',
		);
	}
}

async function checkAvailability() {
	try {
		const r = await fetch(STATUS_URL, { headers: { accept: 'application/json' } });
		if (!r.ok) throw new Error(`status ${r.status}`);
		const body = await r.json();
		setInstallState(body.available === true);
	} catch {
		// The status check is advisory. If it cannot be reached, keep the real
		// install link: the install endpoint itself explains a paused install.
		const btn = document.getElementById('lnxInstall');
		if (btn) btn.dataset.state = 'available';
	}
}

// ---------------------------------------------------------------------------
// Your Linear workspaces (signed-in visitors only)

function installRow(install) {
	const name = install.organization_name || install.organization_key || 'Linear workspace';
	const state = el('span', { className: 'lnx-install__state', textContent: install.revoked_at ? 'Removed' : 'Connected' });
	const info = el('div', {}, [
		el('p', { className: 'lnx-install__name' }, [name, state]),
		el('p', { className: 'lnx-install__meta', textContent: installSummary(install) }),
	]);
	const row = el('div', { className: 'lnx-install' }, [info]);
	if (install.revoked_at) {
		row.dataset.revoked = '';
		row.append(el('div', { className: 'lnx-install__actions' }, [linkButton('Add again', INSTALL_URL)]));
		return row;
	}
	const actions = el('div', { className: 'lnx-install__actions' });
	if (install.organization_key && URL_KEY.test(install.organization_key)) {
		const open = linkButton('Open', `https://linear.app/${install.organization_key}`);
		open.classList.add('lnx-btn--small');
		actions.append(open);
	}
	const remove = el('button', { type: 'button', className: 'lnx-btn lnx-btn--small lnx-btn--danger', textContent: 'Remove' });
	remove.setAttribute('aria-label', `Remove three.ws from ${name}`);
	remove.addEventListener('click', () => removeInstall(install, name, remove));
	actions.append(remove);
	row.append(actions);
	return row;
}

function renderInstalls(installs) {
	const box = document.getElementById('lnxInstalls');
	box.setAttribute('aria-busy', 'false');
	if (!installs.length) {
		box.replaceChildren(
			el('p', { className: 'lnx-empty' }, [
				'You have not added three.ws to a Linear workspace yet. Choose ',
				el('a', { href: INSTALL_URL, textContent: 'Add to Linear' }),
				' to connect one; it takes under a minute.',
			]),
		);
		return;
	}
	box.replaceChildren(...installs.map(installRow));
}

function renderInstallsError(message) {
	const box = document.getElementById('lnxInstalls');
	box.setAttribute('aria-busy', 'false');
	const retry = el('button', { type: 'button', className: 'lnx-btn lnx-btn--small', textContent: 'Try again' });
	retry.addEventListener('click', () => loadInstalls());
	box.replaceChildren(el('div', { className: 'lnx-error' }, [el('p', { textContent: message, style: 'margin:0 0 10px' }), retry]));
}

async function removeInstall(install, name, button) {
	if (!(await confirmAction({ title: `Remove three.ws from ${name}?`, message: 'The agent stops answering in that workspace at once.', confirmLabel: 'Remove', tone: 'danger' }))) return;
	button.disabled = true;
	button.textContent = 'Removing…';
	try {
		const r = await apiFetch(`${INSTALLS_URL}?org=${encodeURIComponent(install.organization_id)}`, { method: 'DELETE' });
		const body = await r.json().catch(() => ({}));
		if (!r.ok) throw new Error(body.error_description || `Removing failed (${r.status}).`);
		renderInstalls(body.installs || []);
		showResult({ tone: 'ok', title: `Removed from ${name}`, text: 'three.ws no longer has access to that workspace and its token was erased. You can add it again at any time.', actions: [] });
	} catch (err) {
		if (err?.redirected) return;
		button.disabled = false;
		button.textContent = 'Remove';
		showResult({ tone: 'error', title: `Could not remove three.ws from ${name}`, text: `${err?.message || 'The request failed.'} You can also remove it in Linear under Settings, Applications.`, actions: [] });
	}
}

async function signedIn() {
	try {
		const r = await fetch('/api/auth/me', { credentials: 'include', headers: { accept: 'application/json' } });
		if (!r.ok) return true;
		const body = await r.json();
		noteSession(!!body?.user);
		return !!body?.user;
	} catch {
		// Unknown: let the installs request decide, it handles a 401 quietly.
		return true;
	}
}

async function loadInstalls() {
	const section = document.getElementById('workspaces');
	const box = document.getElementById('lnxInstalls');
	if (!section || !box) return;
	// Signed-out visitors just see the guide. /api/auth/me answers 200 with
	// { user: null } for them, so the page never makes a request doomed to 401.
	if (!(await signedIn())) return;
	let r;
	try {
		r = await apiFetch(INSTALLS_URL, { allowAnonymous: true });
	} catch {
		section.hidden = false;
		renderInstallsError('Your workspaces could not be loaded. Check your connection and try again.');
		return;
	}
	// A session that expired between the two requests reads as signed out.
	if (r.status === 401) return;
	section.hidden = false;
	if (!r.ok) {
		renderInstallsError(`Your workspaces could not be loaded (error ${r.status}). Try again in a moment.`);
		return;
	}
	const body = await r.json().catch(() => ({}));
	renderInstalls(Array.isArray(body.installs) ? body.installs : []);
}

function init() {
	const outcome = readOutcome(location.search);
	if (outcome) {
		renderOutcome(outcome);
		history.replaceState(null, '', location.pathname + location.hash);
	}
	checkAvailability();
	loadInstalls();
}

if (typeof document !== 'undefined') {
	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
	else init();
}
