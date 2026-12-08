// Real-time co-editing for Scene Studio: joins a room, binds the editor to the
// shared Yjs document (scene-sync.js), shows who is here (presence.js), pinned
// comments (comments.js), per-person undo (undo.js) and the Share controls.
// Everything here is a sibling of the vendored editor; vendor/** is untouched.
//
//   /scene?room=<id>[&k=<invite token>]   join (the room owner needs no token)
//   Collab sidebar tab > Start co-editing  turn the open scene into a room
//
// Protocol, roles and the document layout: docs/scene-studio-co-editing.md.
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import './collab.css';
import { ACTIVITY_CAP, VERSIONS_CAP, colorFor, docMaps, guestName } from './doc-schema.js';
import { SceneSync } from './scene-sync.js';
import { Presence } from './presence.js';
import { Comments } from './comments.js';
import { createUndo } from './undo.js';
import { UIElement } from '../vendor/js/libs/ui.js';
import { toast, toastError, toastSuccess } from '../../shared/toast.js';

const NAME_KEY = 'tws-collab-name';
const AGENT_NAME = 'Scene Agent';
const AGENT_COLOR = '#38d9a9';

const esc = (s) =>
	String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function readStoredName() {
	try {
		return localStorage.getItem(NAME_KEY) || '';
	} catch {
		return '';
	}
}
function storeName(name) {
	try {
		localStorage.setItem(NAME_KEY, name);
	} catch {
		/* private mode: the name just resets on reload */
	}
}

async function api(path, { method = 'GET', body } = {}) {
	const res = await fetch(path, {
		method,
		credentials: 'include',
		headers: body ? { 'content-type': 'application/json' } : undefined,
		body: body ? JSON.stringify(body) : undefined,
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		const err = new Error(data.error_description || data.message || `HTTP ${res.status}`);
		err.status = res.status;
		throw err;
	}
	return data;
}

async function signedInName() {
	try {
		const res = await fetch('/api/auth/me', { credentials: 'include' });
		if (!res.ok) return null;
		const data = await res.json();
		const u = data.user || data;
		return u.display_name || u.username || null;
	} catch {
		return null;
	}
}

/**
 * @param {object} editor  the vendored editor
 * @param {HTMLElement} container  #studio-app
 * @returns {{ panel: UIElement, autoJoin: () => Promise<void> }}
 */
export function mountCollab(editor, container) {
	const origin = { tws: 'collab-local' };
	const params = new URLSearchParams(location.search);
	/** @type {null | object} */
	let session = null;
	let guest = readStoredName();
	let signedName = null;

	const panel = document.createElement('div');
	panel.className = 'tws-co-panel';
	const bar = document.createElement('div');
	bar.className = 'tws-co-bar';
	bar.hidden = true;
	container.appendChild(bar);

	const displayName = () => guest || signedName || (guest = guestName());

	// ----------------------------------------------------------------- views

	function renderIdle(error) {
		const next = encodeURIComponent(location.pathname + location.search);
		panel.innerHTML = `
			<section class="tws-co-sec">
				<h4>Co-edit this scene</h4>
				<p class="tws-co-note">Invite people to edit one scene together. Everyone sees edits, selections and pointers live, and each person has their own undo.</p>
				${error ? `<p class="tws-co-error" role="alert">${esc(error.message)}${error.signIn ? ` <a href="/login?next=${next}">Sign in</a>` : ''}</p>` : ''}
				<button type="button" class="tws-co-btn tws-co-primary" data-start>Start co-editing</button>
			</section>`;
		bar.hidden = true;
	}

	function renderConnecting() {
		panel.innerHTML = `
			<section class="tws-co-sec" aria-busy="true" aria-label="Joining the room">
				<div class="tws-co-skel" style="width:60%"></div>
				<div class="tws-co-skel" style="width:90%"></div>
				<div class="tws-co-skel" style="width:75%"></div>
			</section>`;
	}

	function renderRoom() {
		const s = session;
		panel.innerHTML = `
			<section class="tws-co-sec">
				<div class="tws-co-head">
					<h4>${esc(s.title)}</h4>
					<span class="tws-co-chip" data-status></span>
				</div>
				<label class="tws-co-label" for="tws-co-name">Your name in this room</label>
				<input id="tws-co-name" class="tws-co-input" maxlength="40" value="${esc(displayName())}" autocomplete="nickname" />
			</section>
			<section class="tws-co-sec">
				<h4>People</h4>
				<ul class="tws-co-people" data-people></ul>
			</section>
			<section class="tws-co-sec">
				<h4>Share</h4>
				<p class="tws-co-note">${s.owner ? 'Anyone with a link joins this scene. Editors change it, viewers only watch.' : 'Send the link you joined with to bring someone else in.'}</p>
				<div class="tws-co-actions">
					${s.owner ? '<button type="button" class="tws-co-btn" data-copy-link="editor">Copy editor link</button><button type="button" class="tws-co-btn" data-copy-link="viewer">Copy viewer link</button>' : '<button type="button" class="tws-co-btn" data-copy-link="self">Copy this link</button>'}
				</div>
				${s.owner ? '<button type="button" class="tws-co-btn tws-co-danger" data-revoke>Revoke all links</button>' : ''}
				<input class="tws-co-input" data-linkbox readonly hidden aria-label="Invite link" />
			</section>
			<section class="tws-co-sec">
				<h4>Comments</h4>
				<div class="tws-co-actions">
					<button type="button" class="tws-co-btn" data-place aria-pressed="false" ${s.role === 'viewer' ? 'disabled title="Viewers cannot comment"' : ''}>Add comment</button>
					<label class="tws-co-check"><input type="checkbox" data-resolved /> Show resolved</label>
				</div>
				<ol class="tws-co-threads" data-threads></ol>
			</section>
			<section class="tws-co-sec">
				<h4>Activity</h4>
				<ol class="tws-co-activity" data-activity></ol>
			</section>
			<section class="tws-co-sec"><button type="button" class="tws-co-btn" data-leave>Leave room</button></section>`;
		bar.hidden = false;
		bar.innerHTML = `
			<span class="tws-co-chip" data-status></span>
			<div class="tws-co-avatars" data-avatars role="list" aria-label="People in this scene"></div>
			<button type="button" class="tws-co-btn" data-place aria-pressed="false" ${s.role === 'viewer' ? 'disabled' : ''}>Comment</button>`;
		paintStatus();
		paintPeople(s.presence.participants());
		paintThreads();
		paintActivity();
	}

	const q = (sel) => panel.querySelector(sel);

	function paintStatus() {
		if (!session) return;
		const labels = {
			connecting: ['Connecting', 'is-wait'],
			connected: [session.role === 'viewer' ? 'Live, view only' : 'Live', 'is-live'],
			disconnected: ['Offline, edits will merge on reconnect', 'is-off'],
		};
		const [text, cls] = labels[session.status] || labels.connecting;
		for (const el of [...panel.querySelectorAll('[data-status]'), ...bar.querySelectorAll('[data-status]')]) {
			el.textContent = text;
			el.className = `tws-co-chip ${cls}`;
			el.setAttribute('role', 'status');
		}
	}

	function agentActive() {
		const y = docMaps(session.doc).agents.get(AGENT_NAME);
		return y && y.get('activeUntil') > Date.now() ? y : null;
	}

	function paintPeople(list) {
		if (!session) return;
		const agent = agentActive();
		const people = [...list];
		const ul = q('[data-people]');
		if (ul) {
			ul.innerHTML =
				people
					.map(
						(p) =>
							`<li><span class="tws-co-avatar" style="background:${esc(p.color)}" aria-hidden="true">${esc(initials(p.name))}</span><span>${esc(p.name)}${p.self ? ' (you)' : ''}</span><em>${esc(p.role === 'viewer' ? 'viewer' : 'editor')}</em></li>`,
					)
					.join('') +
				(agent
					? `<li><span class="tws-co-avatar is-agent" style="background:${AGENT_COLOR}" aria-hidden="true">AI</span><span>${AGENT_NAME}</span><em>${esc(agent.get('action') || 'editing')}</em></li>`
					: '');
		}
		const av = bar.querySelector('[data-avatars]');
		if (av) {
			const shown = people.slice(0, 5);
			av.innerHTML =
				shown
					.map((p) => `<span class="tws-co-avatar" role="listitem" style="background:${esc(p.color)}" title="${esc(p.name)}${p.self ? ' (you)' : ''}">${esc(initials(p.name))}</span>`)
					.join('') +
				(people.length > 5 ? `<span class="tws-co-avatar tws-co-more" role="listitem">+${people.length - 5}</span>` : '') +
				(agent ? `<span class="tws-co-avatar is-agent" role="listitem" style="background:${AGENT_COLOR}" title="${AGENT_NAME} is editing">AI</span>` : '');
		}
	}

	function paintThreads() {
		const ol = q('[data-threads]');
		if (!ol || !session) return;
		const showResolved = q('[data-resolved]')?.checked;
		const all = session.comments.threads();
		const rows = all.map((c, i) => ({ c, n: i + 1 })).filter(({ c }) => showResolved || !c.resolved);
		ol.innerHTML = rows.length
			? rows
					.map(
						({ c, n }) =>
							`<li><button type="button" class="tws-co-thread-row ${c.resolved ? 'is-resolved' : ''}" data-comment="${esc(c.id)}"><span class="tws-co-num" style="background:${esc(c.color || '#4dabf7')}">${n}</span><span class="tws-co-snippet"><b>${esc(c.author)}</b> ${esc(c.body.slice(0, 90))}</span><span class="tws-co-count">${c.replies.length ? `${c.replies.length} repl${c.replies.length === 1 ? 'y' : 'ies'}` : ''}${c.resolved ? ' resolved' : ''}</span></button></li>`,
					)
					.join('')
			: `<li class="tws-co-note">${all.length ? 'Every thread is resolved.' : 'No comments yet. Press Add comment, then click a mesh to pin one there.'}</li>`;
	}

	function paintActivity() {
		const ol = q('[data-activity]');
		if (!ol || !session) return;
		const items = docMaps(session.doc).activity.toArray().slice(-8).reverse();
		ol.innerHTML = items.length
			? items.map((a) => `<li><b>${esc(a.by)}</b> ${esc(a.label)} <time>${new Date(a.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></li>`).join('')
			: '<li class="tws-co-note">Edits by the Scene Agent show up here.</li>';
	}

	// ------------------------------------------------------------------ join

	async function join({ roomId, token, created = false }) {
		if (session) return;
		renderConnecting();
		let info;
		try {
			info = await api(`/api/scene/rooms?id=${encodeURIComponent(roomId)}${token ? `&k=${encodeURIComponent(token)}` : ''}`);
		} catch (err) {
			renderIdle(
				err.status === 404
					? { message: 'This scene room does not exist, or its invite link was revoked. Ask for a fresh link.' }
					: { message: `Could not reach the room: ${err.message}. Check your connection and reload.` },
			);
			return;
		}
		signedName = signedName || (await signedInName());
		const doc = new Y.Doc();
		const role = info.role;
		const wsBase = `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/api/scene/collab`;
		const provider = new WebsocketProvider(wsBase, roomId, doc, { params: token ? { k: token } : {} });
		const s = {
			doc,
			provider,
			roomId,
			token,
			role,
			owner: info.owner,
			title: info.room.title,
			status: 'connecting',
			agentUser: null,
		};
		session = s;
		// The document is the integration point for other editor modules (docs/scene-studio-co-editing.md).
		editor.collab = { active: true, roomId, role, doc, provider };

		const author = () => (s.agentRunning ? AGENT_NAME : displayName());
		s.sync = new SceneSync(editor, doc, { origin, author });
		s.readOnly = role === 'viewer';
		s.sync.readOnly = s.readOnly;
		const user = { name: displayName(), color: colorFor(doc.clientID), role };
		s.presence = new Presence(editor, provider.awareness, user, (fn) => {
			const prev = s.sync.applying;
			s.sync.applying = true;
			try {
				fn();
			} finally {
				s.sync.applying = prev;
			}
		});
		s.comments = new Comments(editor, doc, {
			origin,
			user: () => ({ name: displayName(), color: s.presence.awareness.getLocalState()?.user?.color || user.color }),
			names: () => [...new Set([...s.presence.participants().map((p) => p.name), AGENT_NAME])],
			canWrite: () => !s.readOnly,
			onMention: ({ from, body }) => toast(`${from} mentioned you: ${body.slice(0, 100)}`, { duration: 7000 }),
			hint: (m) => toast(m),
		});
		s.undo = createUndo(editor, doc, origin);
		if (s.readOnly) guardViewer(s);
		renderRoom();
		s.presence.onChange((list) => paintPeople(list));
		s.comments.onChange(() => paintThreads());
		const m = docMaps(doc);
		m.activity.observe(() => paintActivity());
		m.agents.observeDeep(() => paintPeople(s.presence.participants()));
		m.versions.observe(() => window.dispatchEvent(new CustomEvent('tws:collab-versions', { detail: versionList(doc) })));
		s.agentTick = setInterval(() => paintPeople(s.presence.participants()), 5000);

		let initialised = false;
		provider.on('status', ({ status }) => {
			s.status = status;
			paintStatus();
		});
		provider.on('connection-error', () => {
			s.status = 'disconnected';
			paintStatus();
		});
		provider.on('sync', (synced) => {
			if (!synced || initialised) return;
			initialised = true;
			s.sync.start();
			if (m.objects.size > 0) {
				s.sync.loadAll();
			} else if (s.owner && !m.meta.get('seeded')) {
				doc.transact(() => m.meta.set('seeded', true), origin);
				s.sync.seed();
			} else {
				s.sync.applying = true;
				try {
					editor.clear();
				} finally {
					s.sync.applying = false;
				}
			}
			s.comments.markReady();
			window.dispatchEvent(new CustomEvent('tws:collab-versions', { detail: versionList(doc) }));
		});
		if (created) toastSuccess('Co-editing is on. Copy a link from the Collab tab to invite people.');
	}

	function guardViewer(s) {
		const notice = () => {
			toast('You joined as a viewer. Ask for an editor link to change this scene.', { duration: 5000 });
			s.sync.resetToDoc();
		};
		s.originalExecute = editor.execute;
		editor.execute = notice;
		container.classList.add('tws-co-viewonly');
	}

	function leave() {
		const s = session;
		if (!s) return;
		clearInterval(s.agentTick);
		s.undo.destroy();
		s.comments.destroy();
		s.presence.destroy();
		s.sync.stop();
		s.provider.destroy();
		s.doc.destroy();
		if (s.originalExecute) editor.execute = s.originalExecute;
		container.classList.remove('tws-co-viewonly');
		editor.collab = null;
		session = null;
		const url = new URL(location.href);
		url.searchParams.delete('room');
		url.searchParams.delete('k');
		history.replaceState(null, '', url);
		renderIdle();
	}

	async function start(button) {
		button.disabled = true;
		try {
			const data = await api('/api/scene/rooms', { method: 'POST', body: { title: document.title.replace(/\s*[|-].*$/, '') || 'Untitled scene' } });
			const url = new URL(location.href);
			url.searchParams.set('room', data.room.id);
			history.replaceState(null, '', url);
			await join({ roomId: data.room.id, token: null, created: true });
		} catch (err) {
			button.disabled = false;
			if (err.status === 401) renderIdle({ message: 'Sign in to start co-editing. Anyone with an invite link can then join without an account.', signIn: true });
			else renderIdle({ message: `Could not start co-editing: ${err.message}` });
		}
	}

	async function copyLink(role) {
		const s = session;
		let token = s.token;
		try {
			if (role !== 'self') token = (await api(`/api/scene/rooms?id=${encodeURIComponent(s.roomId)}&action=link`, { method: 'POST', body: { role } })).token;
		} catch (err) {
			toastError(`Could not create the ${role} link: ${err.message}`);
			return;
		}
		const link = new URL(location.origin + location.pathname);
		link.searchParams.set('room', s.roomId);
		if (token) link.searchParams.set('k', token);
		const box = q('[data-linkbox]');
		box.hidden = false;
		box.value = link.toString();
		try {
			await navigator.clipboard.writeText(link.toString());
			toastSuccess(role === 'viewer' ? 'Viewer link copied.' : 'Link copied.');
		} catch {
			box.focus();
			box.select();
			toast('Copy the link from the box below the buttons.');
		}
	}

	// ------------------------------------------------------------- events

	function onClick(e) {
		const t = e.target.closest('button');
		if (!t) return;
		if (t.matches('[data-start]')) start(t);
		else if (t.matches('[data-leave]')) leave();
		else if (t.matches('[data-copy-link]')) copyLink(t.dataset.copyLink);
		else if (t.matches('[data-revoke]')) {
			api(`/api/scene/rooms?id=${encodeURIComponent(session.roomId)}&action=revoke`, { method: 'POST', body: {} })
				.then(() => toastSuccess('All invite links revoked. People already inside stay until they leave.'))
				.catch((err) => toastError(`Could not revoke links: ${err.message}`));
		} else if (t.matches('[data-place]')) {
			const on = t.getAttribute('aria-pressed') !== 'true';
			session.comments.setPlacing(on);
			for (const b of document.querySelectorAll('.tws-co-panel [data-place], .tws-co-bar [data-place]')) b.setAttribute('aria-pressed', String(on));
		} else if (t.matches('[data-comment]')) session.comments.focusComment(t.dataset.comment);
	}
	panel.addEventListener('click', onClick);
	bar.addEventListener('click', onClick);
	panel.addEventListener('change', (e) => {
		if (e.target.matches('[data-resolved]')) paintThreads();
	});
	panel.addEventListener('input', (e) => {
		if (!e.target.matches('#tws-co-name') || !session) return;
		const name = e.target.value.trim().slice(0, 40);
		if (!name) return;
		guest = name;
		storeName(name);
		session.presence.setUser({ name });
	});

	// ---------------------------------------------------- agent participation
	// agent-tab.js announces its runs; during one, the edits it makes are
	// attributed to the Scene Agent and it shows up as a collaborator.
	const agentRecord = (patch) => {
		const s = session;
		if (!s) return;
		const agents = docMaps(s.doc).agents;
		s.doc.transact(() => {
			let y = agents.get(AGENT_NAME);
			if (!y) {
				y = new Y.Map();
				agents.set(AGENT_NAME, y);
			}
			y.set('name', AGENT_NAME);
			y.set('color', AGENT_COLOR);
			y.set('runBy', displayName());
			for (const [k, v] of Object.entries(patch)) y.set(k, v);
		}, origin);
	};
	window.addEventListener('tws:agent-activity', (e) => {
		const s = session;
		if (!s || s.readOnly) return;
		const { phase, label } = e.detail || {};
		if (phase === 'start') {
			s.agentRunning = true;
			agentRecord({ activeUntil: Date.now() + 120_000, action: 'working' });
		} else if (phase === 'step') {
			agentRecord({ activeUntil: Date.now() + 120_000, action: label || 'working' });
		} else if (phase === 'end') {
			s.agentRunning = false;
			agentRecord({ activeUntil: 0, action: 'idle' });
			if (label) {
				const act = docMaps(s.doc).activity;
				s.doc.transact(() => {
					act.push([{ by: AGENT_NAME, kind: 'agent', label: `edited the scene: ${String(label).slice(0, 80)}`, at: Date.now() }]);
					if (act.length > ACTIVITY_CAP) act.delete(0, act.length - ACTIVITY_CAP);
				}, origin);
			}
		}
	});
	window.addEventListener('tws:agent-version', (e) => {
		const s = session;
		if (!s || s.readOnly) return;
		const v = e.detail;
		const versions = docMaps(s.doc).versions;
		s.doc.transact(() => {
			versions.push([
				new Y.Map(
					Object.entries({
						id: v.id,
						label: v.label,
						at: v.at,
						by: AGENT_NAME,
						kind: 'agent',
						snapshot: JSON.stringify(v.snapshot),
						screenshot: v.screenshot || '',
					}),
				),
			]);
			if (versions.length > VERSIONS_CAP) versions.delete(0, versions.length - VERSIONS_CAP);
		}, origin);
	});

	renderIdle();

	return {
		panel: new UIElement(panel),
		async autoJoin() {
			const roomId = params.get('room');
			if (!roomId) return;
			await join({ roomId, token: params.get('k') });
		},
		get session() {
			return session;
		},
	};
}

function initials(name) {
	const parts = String(name).trim().split(/\s+/);
	return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

function versionList(doc) {
	return docMaps(doc)
		.versions.toArray()
		.map((y) => {
			const j = y.toJSON();
			return { ...j, snapshot: JSON.parse(j.snapshot), screenshot: j.screenshot || null };
		});
}
