// Forge Workflows: save the canvas to the signed-in account, then run it
// headless. The panel holds three things: saving (with the sign-in state and a
// designed error), the Run by API examples for the saved id (curl, polling, an
// MCP call and a Grok prompt, each with a copy button), and the account's saved
// workflows, which open back into the editor. Server side: api/workflows.js.

import { apiFetch } from '../api.js';
import { h, icon, ICONS, toast, announce } from './ui.js';

const LINK_KEY = 'forge-workflows:v1:account';
const VISIBILITY = [
	['private', 'Private: only you'],
	['unlisted', 'Unlisted: anyone with the link can open a copy'],
	['public', 'Public: anyone can open a copy'],
];
const CLOUD = ['M7 18a5 5 0 0 1-.5-9.97A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z', 'M12 11v6', 'm9 14 3-3 3 3'];
const COPY = ['M9 9h11v11H9z', 'M5 15H4V4h11v1'];

function readLink() {
	try {
		const raw = JSON.parse(localStorage.getItem(LINK_KEY) || 'null');
		return raw && typeof raw.id === 'string' ? raw : null;
	} catch {
		return null;
	}
}

function writeLink(link) {
	try {
		if (link) localStorage.setItem(LINK_KEY, JSON.stringify(link));
		else localStorage.removeItem(LINK_KEY);
	} catch {
		// Storage off: the link lives for this page view only, which the panel still shows.
	}
}

const rtf = typeof Intl !== 'undefined' && Intl.RelativeTimeFormat ? new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }) : null;
function ago(iso) {
	const t = Date.parse(iso);
	if (!Number.isFinite(t)) return '';
	const sec = Math.round((t - Date.now()) / 1000);
	const abs = Math.abs(sec);
	if (!rtf) return new Date(t).toLocaleString();
	if (abs < 45) return 'just now';
	if (abs < 3600) return rtf.format(Math.round(sec / 60), 'minute');
	if (abs < 86400) return rtf.format(Math.round(sec / 3600), 'hour');
	if (abs < 86400 * 30) return rtf.format(Math.round(sec / 86400), 'day');
	return new Date(t).toLocaleDateString();
}

/** The inputs object for the examples: each input node with its saved value. */
export function exampleInputs(inputs) {
	const out = {};
	for (const i of inputs || []) {
		const cur = i.current || {};
		if (cur.text) out[i.node] = { text: cur.text };
		else if (cur.image_urls?.length) out[i.node] = { image_urls: cur.image_urls };
		else if (cur.glb_url) out[i.node] = { glb_url: cur.glb_url };
		else if (i.accepts.includes('text')) out[i.node] = { text: 'your prompt here' };
		else if (i.accepts.includes('glb_url')) out[i.node] = { glb_url: 'https://example.com/model.glb' };
		else out[i.node] = { image_urls: ['https://example.com/photo.jpg'] };
	}
	return out;
}

const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** The copyable examples for one saved workflow, all from real ids and paths. */
export function runExamples({ origin, id, inputs }) {
	const body = JSON.stringify({ inputs: exampleInputs(inputs) });
	const curl = [
		`curl -X POST ${origin}/api/workflows/${id}/run \\`,
		'  -H "Authorization: Bearer $THREE_WS_API_KEY" \\',
		'  -H "Content-Type: application/json" \\',
		`  -d ${shellQuote(body)}`,
	].join('\n');
	const poll = [`curl ${origin}/api/workflows/runs/<run_id> \\`, '  -H "Authorization: Bearer $THREE_WS_API_KEY"'].join('\n');
	const mcp = JSON.stringify({ name: 'run_workflow', arguments: { workflow_id: id, inputs: exampleInputs(inputs) } }, null, 2);
	const grok = `Run my saved three.ws workflow ${id} and give me the output links when it is done.`;
	return { curl, poll, mcp, grok };
}

async function copyText(text, label) {
	try {
		await navigator.clipboard.writeText(text);
		toast(`${label} copied.`, { tone: 'success', timeout: 2200 });
		announce(`${label} copied`);
		return true;
	} catch {
		toast(`Copy is blocked here. Select the ${label.toLowerCase()} and press Ctrl+C.`, { tone: 'error' });
		return false;
	}
}

function copyButton(getText, label) {
	const btn = h('button', { type: 'button', class: 'fw-copy', 'aria-label': `Copy ${label.toLowerCase()}` }, icon(COPY, 14), h('span', {}, 'Copy'));
	btn.addEventListener('click', async () => {
		if (await copyText(getText(), label)) {
			btn.classList.add('is-done');
			btn.lastChild.textContent = 'Copied';
			setTimeout(() => {
				btn.classList.remove('is-done');
				btn.lastChild.textContent = 'Copy';
			}, 1600);
		}
	});
	return btn;
}

function codeBlock(title, text, label, hint) {
	return h(
		'div',
		{ class: 'fw-code' },
		h('div', { class: 'fw-code-head' }, h('span', { class: 'fw-code-title' }, title), copyButton(() => text, label)),
		h('pre', { class: 'fw-code-body', tabindex: 0 }, h('code', {}, text)),
		hint ? h('p', { class: 'fw-code-hint' }, hint) : null,
	);
}

/** What a failed request means to the person, and what to do next. */
async function describeFailure(res) {
	if (!res) return { title: 'Could not reach three.ws', detail: 'Check your connection, then try again. Your workflow is still saved in this browser.' };
	const body = await res.json().catch(() => ({}));
	const said = body.error_description || '';
	if (res.status === 401) return { title: 'Your session ended', detail: 'Sign in again to save to your account.', signIn: true };
	if (res.status === 403 && body.error === 'insufficient_scope') return { title: 'This sign-in cannot save', detail: said || 'It was granted read-only access.' };
	if (res.status === 403) return { title: 'The save was refused', detail: 'Reload the page and try again. Your workflow is still saved in this browser.' };
	if (res.status === 409) return { title: 'Your account is full', detail: 'An account keeps up to 200 workflows. Delete one below, then save again.' };
	if (res.status === 429) return { title: 'Too many saves at once', detail: 'Wait a minute, then try again.' };
	if (res.status === 400) return { title: 'This workflow cannot be saved yet', detail: said || 'Fix the graph, then save again.' };
	return { title: 'The save did not go through', detail: `${said || `three.ws answered ${res.status}.`} Try again in a moment; your workflow is still saved in this browser.` };
}

/**
 * @param {object} opts
 * @param {() => object} opts.getWorkflow   current graph
 * @param {() => string} opts.signature     serialized graph, for unsaved-change checks
 * @param {(graph: object, label: string) => boolean} opts.openWorkflow  replace the canvas
 */
export function createAccountPanel({ getWorkflow, signature, openWorkflow }) {
	let link = readLink();
	let signedIn;
	let saving = false;
	let failure = null;
	let saved = null;
	let list = { state: 'idle', items: [], error: null };
	let visibilityChoice = null;
	const visibility = () => visibilityChoice || saved?.visibility || 'private';
	const pendingDelete = new Set();

	const dialog = h('dialog', { class: 'fw-account', 'aria-labelledby': 'fw-account-title' });
	dialog.addEventListener('click', (e) => {
		if (e.target === dialog) dialog.close();
	});
	document.body.append(dialog);

	const button = h('button', { type: 'button', class: 'fw-btn is-ghost', 'aria-haspopup': 'dialog', title: 'Save this workflow to your account and run it by API or MCP', on: { click: open } }, icon(CLOUD, 14), h('span', { class: 'fw-hide-sm' }, 'Save to account'));

	function isDirty() {
		return Boolean(link) && link.sig !== signature();
	}

	function setLink(next) {
		link = next;
		writeLink(next);
		paintButton();
	}

	function paintButton() {
		button.classList.toggle('is-linked', Boolean(link));
		button.classList.toggle('is-dirty', isDirty());
		button.title = !link ? 'Save this workflow to your account and run it by API or MCP' : isDirty() ? 'Saved to your account, with unsaved changes' : 'Saved to your account. Open to run it by API or MCP';
	}

	async function open() {
		failure = null;
		render();
		if (!dialog.open) dialog.showModal();
		// Opened before the page learned who is signed in: ask first, so a
		// signed-out visitor never sends account requests that can only fail.
		if (signedIn === undefined) await learnSignIn();
		if (signedIn === false) return render();
		if (link && !saved) loadSaved(link.id);
		loadList();
	}

	async function learnSignIn() {
		try {
			const res = await apiFetch('/api/auth/me', { allowAnonymous: true, headers: { 'x-witness': 'handled' } });
			if (res.ok) signedIn = Boolean((await res.json()).user);
		} catch {
			// Unknown stays unknown: the account calls below answer 401 and show sign-in.
		}
	}

	async function loadSaved(id) {
		let res = null;
		try {
			res = await apiFetch(`/api/workflows?id=${encodeURIComponent(id)}`, { allowAnonymous: true });
		} catch {
			res = null;
		}
		if (res?.ok) {
			const { workflow } = await res.json();
			if (workflow.mine) saved = workflow;
		} else if (res && (res.status === 404 || res.status === 401)) {
			// Deleted on another device, or signed out: the next save makes a new one.
			if (res.status === 404) setLink(null);
			if (res.status === 401) signedIn = false;
		}
		render();
	}

	async function loadList() {
		list = { ...list, state: 'loading', error: null };
		render();
		let res = null;
		try {
			res = await apiFetch('/api/workflows?mine=1', { allowAnonymous: true });
		} catch {
			res = null;
		}
		if (res?.ok) {
			signedIn = true;
			list = { state: 'ready', items: (await res.json()).workflows || [], error: null };
		} else if (res?.status === 401) {
			signedIn = false;
			list = { state: 'idle', items: [], error: null };
		} else {
			list = { state: 'error', items: list.items, error: (await describeFailure(res)).detail };
		}
		render();
	}

	async function save() {
		if (saving) return;
		const wf = getWorkflow();
		if (!wf.nodes.length) {
			failure = { title: 'Nothing to save yet', detail: 'Add a node or start from a template first.' };
			return render();
		}
		saving = true;
		failure = null;
		render();
		const sig = signature();
		const send = (id) =>
			apiFetch('/api/workflows', {
				method: 'POST',
				allowAnonymous: true,
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ ...(id ? { id } : {}), name: wf.name, graph: JSON.parse(sig), visibility: visibility() }),
			}).catch(() => null);
		let res = await send(link?.id);
		// Deleted from another device: save it as a new one instead of failing.
		if (res?.status === 404 && link?.id) res = await send(null);
		saving = false;
		if (res?.ok) {
			const { workflow } = await res.json();
			saved = workflow;
			visibilityChoice = null;
			signedIn = true;
			setLink({ id: workflow.id, sig, savedAt: workflow.updated_at });
			toast(res.status === 201 ? `Saved "${workflow.name}" to your account.` : `Saved changes to "${workflow.name}".`, { tone: 'success' });
			loadList();
		} else {
			failure = await describeFailure(res);
			if (failure.signIn) signedIn = false;
		}
		render();
		dialog.querySelector('.fw-account-error .fw-btn, .fw-account-id .fw-copy')?.focus();
	}

	async function removeSaved(item) {
		if (!pendingDelete.has(item.id)) {
			pendingDelete.add(item.id);
			render();
			setTimeout(() => {
				if (pendingDelete.delete(item.id)) render();
			}, 6000);
			return;
		}
		pendingDelete.delete(item.id);
		let res = null;
		try {
			res = await apiFetch(`/api/workflows?id=${encodeURIComponent(item.id)}`, { method: 'DELETE', allowAnonymous: true });
		} catch {
			res = null;
		}
		if (res?.ok) {
			toast(`Deleted "${item.name}" from your account.`, { tone: 'success' });
			if (link?.id === item.id) {
				setLink(null);
				saved = null;
			}
			list = { ...list, items: list.items.filter((w) => w.id !== item.id) };
		} else {
			toast((await describeFailure(res)).detail, { tone: 'error', timeout: 6000 });
		}
		render();
	}

	function openSaved(item) {
		if (!openWorkflow(item.graph, `Open ${item.name}`)) return;
		saved = item;
		visibilityChoice = null;
		setLink({ id: item.id, sig: signature(), savedAt: item.updated_at });
		dialog.close();
		toast(`Opened "${item.name}" from your account.`, { tone: 'success' });
	}

	function signInView() {
		const next = encodeURIComponent(location.pathname + location.search);
		return h(
			'section',
			{ class: 'fw-account-section' },
			h('p', { class: 'fw-account-lead' }, 'Sign in to save this workflow to your account. A saved workflow runs from the API, from MCP and from Grok with one call, and opens again on any device.'),
			h('div', { class: 'fw-account-actions' }, h('a', { class: 'fw-btn is-primary', href: `/login?next=${next}` }, 'Sign in'), h('a', { class: 'fw-btn is-ghost', href: `/register?next=${next}` }, 'Create a free account')),
			h('p', { class: 'fw-account-note' }, 'Your graph stays saved in this browser while you sign in.'),
		);
	}

	function saveView() {
		const wf = getWorkflow();
		const dirty = isDirty() || (Boolean(saved) && visibility() !== saved.visibility);
		const label = saving ? 'Saving…' : !link ? 'Save to account' : dirty ? 'Save changes' : 'Saved';
		const select = h(
			'select',
			{
				class: 'fw-input',
				id: 'fw-visibility',
				name: 'fw-visibility',
				on: {
					change: (e) => {
						visibilityChoice = e.target.value;
						render();
					},
				},
			},
			VISIBILITY.map(([v, text]) => h('option', { value: v, selected: visibility() === v ? true : false }, text)),
		);
		return h(
			'section',
			{ class: 'fw-account-section' },
			h('p', { class: 'fw-account-lead' }, link ? (isDirty() ? `"${wf.name}" has changes that are only in this browser.` : `"${wf.name}" is saved to your account${saved?.updated_at ? `, ${ago(saved.updated_at)}` : ''}.`) : `Save "${wf.name}" to run it by API, from MCP, or from Grok.`),
			h('div', { class: 'fw-field' }, h('label', { class: 'fw-label', for: 'fw-visibility' }, 'Who can open it'), select),
			h(
				'div',
				{ class: 'fw-account-actions' },
				h('button', { type: 'button', class: 'fw-btn is-primary', disabled: saving || (link && !dirty) ? true : false, 'aria-busy': saving ? 'true' : 'false', on: { click: save } }, icon(link && !dirty ? ICONS.check : CLOUD, 14), label),
			),
			failure ? errorView(failure) : null,
		);
	}

	function errorView(f) {
		return h(
			'div',
			{ class: 'fw-account-error', role: 'alert' },
			icon(ICONS.alert, 16),
			h('div', {}, h('p', { class: 'fw-account-error-title' }, f.title), h('p', { class: 'fw-account-error-detail' }, f.detail)),
			f.signIn ? h('a', { class: 'fw-btn is-sm', href: `/login?next=${encodeURIComponent(location.pathname)}` }, 'Sign in') : h('button', { type: 'button', class: 'fw-btn is-sm', on: { click: save } }, icon(ICONS.retry, 14), 'Try again'),
		);
	}

	function runView() {
		const id = saved?.id || link?.id;
		if (!id) {
			return h('section', { class: 'fw-account-section' }, h('h3', { class: 'fw-account-h' }, 'Run by API'), h('p', { class: 'fw-account-note' }, 'Save first. The workflow id, a curl command and an MCP call for it appear here.'));
		}
		if (!saved) return h('section', { class: 'fw-account-section' }, h('h3', { class: 'fw-account-h' }, 'Run by API'), h('div', { class: 'fw-skel', 'aria-hidden': 'true' }), h('div', { class: 'fw-skel is-tall', 'aria-hidden': 'true' }));
		const ex = runExamples({ origin: location.origin, id, inputs: saved.inputs });
		const inputNote = saved.inputs?.length
			? `Inputs replace the saved values of ${saved.inputs.map((i) => `${i.node} (${i.label})`).join(', ')}. Leave one out to use what is saved.`
			: 'This workflow has no input nodes, so a run uses exactly what is saved.';
		return h(
			'section',
			{ class: 'fw-account-section' },
			h('h3', { class: 'fw-account-h' }, 'Run by API'),
			h('div', { class: 'fw-account-id' }, h('span', { class: 'fw-label' }, 'Workflow id'), h('code', {}, id), copyButton(() => id, 'Workflow id')),
			isDirty() ? h('p', { class: 'fw-account-warn' }, 'Runs use the saved version. Save changes first to run what is on the canvas.') : null,
			codeBlock('Start a run', ex.curl, 'Curl command', `${inputNote} Answers 202 with a run_id and a poll_url, or 422 with the steps to fix.`),
			codeBlock('Check on it', ex.poll, 'Poll command', 'Each check moves the run forward. Poll until status is done, failed or cancelled; outputs holds the links.'),
			h('h3', { class: 'fw-account-h' }, 'Run from MCP'),
			codeBlock('run_workflow call', ex.mcp, 'MCP call', `On ${location.origin}/api/mcp-studio, ${location.origin}/api/mcp-grok or ${location.origin}/api/mcp-3d. Follow with workflow_run_status until it is done.`),
			codeBlock('Ask Grok', ex.grok, 'Grok prompt', 'With three.ws connected to Grok, this is all it takes.'),
			h(
				'p',
				{ class: 'fw-account-note' },
				'Use an API key from ',
				h('a', { class: 'fw-link', href: '/dashboard/api-keys' }, 'Account, API keys'),
				' (new keys can run workflows). Each step counts against your own allowance, exactly as on this page. ',
				h('a', { class: 'fw-link', href: '/docs/forge-workflows#run-by-api' }, 'Read the docs'),
				'.',
			),
		);
	}

	function listView() {
		let body;
		if (list.state === 'loading' && !list.items.length) {
			body = h('div', { 'aria-hidden': 'true' }, h('div', { class: 'fw-skel' }), h('div', { class: 'fw-skel' }));
		} else if (list.state === 'error') {
			body = h('div', { class: 'fw-account-error', role: 'alert' }, icon(ICONS.alert, 16), h('div', {}, h('p', { class: 'fw-account-error-title' }, 'Your saved workflows did not load'), h('p', { class: 'fw-account-error-detail' }, list.error)), h('button', { type: 'button', class: 'fw-btn is-sm', on: { click: loadList } }, icon(ICONS.retry, 14), 'Try again'));
		} else if (!list.items.length) {
			body = h('p', { class: 'fw-account-note' }, 'Nothing saved yet. Saved workflows show up here and open on any device.');
		} else {
			body = h(
				'ul',
				{ class: 'fw-saved-list' },
				list.items.map((w) =>
					h(
						'li',
						{ class: `fw-saved-item${w.id === link?.id ? ' is-current' : ''}` },
						h('div', { class: 'fw-saved-meta' }, h('span', { class: 'fw-saved-name' }, w.name), h('span', { class: 'fw-saved-sub' }, `${w.node_count} steps · ${w.visibility} · ${ago(w.updated_at)}${w.id === link?.id ? ' · on the canvas' : ''}`)),
						h('button', { type: 'button', class: 'fw-btn is-sm', 'data-focus': `open:${w.id}`, disabled: w.id === link?.id ? true : false, on: { click: () => openSaved(w) } }, 'Open'),
						h('button', { type: 'button', class: `fw-btn is-sm ${pendingDelete.has(w.id) ? 'is-danger' : 'is-ghost'}`, 'data-focus': `delete:${w.id}`, 'aria-label': pendingDelete.has(w.id) ? `Confirm delete ${w.name}` : `Delete ${w.name}`, on: { click: () => removeSaved(w) } }, pendingDelete.has(w.id) ? 'Delete for good?' : icon(ICONS.trash, 14)),
					),
				),
			);
		}
		return h('section', { class: 'fw-account-section' }, h('h3', { class: 'fw-account-h' }, 'Your saved workflows'), body);
	}

	function render() {
		// Keep keyboard focus across a re-render: by a stable key where a control's
		// label changes (Delete becomes Confirm delete), else by its label.
		const focusKey = (el) => el.dataset.focus || el.getAttribute('aria-label') || el.textContent;
		const focusedKey = document.activeElement && dialog.contains(document.activeElement) ? focusKey(document.activeElement) : null;
		dialog.textContent = '';
		dialog.append(
			h(
				'div',
				{ class: 'fw-account-head' },
				h('h2', { class: 'fw-account-title', id: 'fw-account-title' }, 'Save to account'),
				h('button', { type: 'button', class: 'fw-icon-btn', 'aria-label': 'Close', on: { click: () => dialog.close() } }, icon(ICONS.x)),
			),
			h('div', { class: 'fw-account-body' }, ...(signedIn === false ? [signInView()] : [saveView(), runView(), listView()])),
		);
		if (focusedKey) {
			const again = [...dialog.querySelectorAll('button, a, select')].find((el) => focusKey(el) === focusedKey);
			again?.focus();
		}
		paintButton();
	}

	return {
		button,
		setSignedIn(value) {
			signedIn = value;
			if (dialog.open) render();
		},
		/** The canvas got a different graph (template, import, blank): the next save makes a new one. */
		unlink() {
			setLink(null);
			saved = null;
			visibilityChoice = null;
		},
		changed() {
			paintButton();
			if (dialog.open) render();
		},
		/** Open ?workflow=<id>: the owner's links to it, anyone else gets a copy. */
		async openById(id) {
			let res = null;
			try {
				res = await apiFetch(`/api/workflows?id=${encodeURIComponent(id)}`, { allowAnonymous: true });
			} catch {
				res = null;
			}
			if (!res?.ok) {
				toast(res?.status === 404 ? 'That saved workflow does not exist, or it is private to another account.' : 'That saved workflow did not load. Reload to try again.', { tone: 'error', timeout: 7000 });
				return;
			}
			const { workflow } = await res.json();
			if (!openWorkflow(workflow.graph, `Open ${workflow.name}`)) return;
			if (workflow.mine) {
				saved = workflow;
				setLink({ id: workflow.id, sig: signature(), savedAt: workflow.updated_at });
				toast(`Opened "${workflow.name}" from your account.`, { tone: 'success' });
			} else {
				setLink(null);
				saved = null;
				toast(`Opened a copy of "${workflow.name}". Save it to run it from your own account.`, { tone: 'success', timeout: 6000 });
			}
		},
	};
}
