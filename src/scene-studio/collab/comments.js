// Pinned comments for a Scene Studio room. A comment is anchored to an object
// by uuid plus a point in that object's local space, so the pin rides along
// when the object moves, rotates or is re-parented. Threads, resolve and
// @mentions live in the shared document (doc-schema.js CommentKey), so every
// participant sees the same threads and a late joiner gets the full history.
import * as THREE from 'three';
import * as Y from 'yjs';
import { CommentKey as C, docMaps, parseMentions } from './doc-schema.js';

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

const esc = (s) =>
	String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export class Comments {
	/**
	 * @param {object} editor
	 * @param {import('yjs').Doc} doc
	 * @param {{ user: () => {name: string, color: string}, names: () => string[], canWrite: () => boolean, onMention: (m: {from: string, body: string}) => void }} ctx
	 */
	constructor(editor, doc, ctx) {
		this.editor = editor;
		this.doc = doc;
		this.ctx = ctx;
		this.map = docMaps(doc).comments;
		this.viewport = document.getElementById('viewport');
		this.layer = document.createElement('div');
		this.layer.className = 'tws-co-pins';
		this.viewport?.appendChild(this.layer);
		this.pins = new Map();
		this.openId = null;
		this.placing = false;
		this.listeners = new Set();
		this.ready = false;
		this.raycaster = new THREE.Raycaster();

		this.observer = (events, tr) => {
			this.renderPins();
			for (const fn of this.listeners) fn(this.threads());
			if (this.ready && tr.origin !== this.ctx.origin) this.notifyMentions(events);
		};
		this.map.observeDeep(this.observer);
		this.onRender = () => this.position();
		editor.signals.sceneRendered.add(this.onRender);
		this.onClick = (e) => this.placing && this.place(e);
		this.viewport?.addEventListener('click', this.onClick, true);
		this.onDoc = (e) => {
			if (this.pop && !this.pop.contains(e.target) && !e.target.closest?.('.tws-co-pin')) this.closeThread();
		};
		document.addEventListener('pointerdown', this.onDoc);
		this.renderPins();
	}

	/** After the first sync: from here on, a reply that mentions this person raises a toast. */
	markReady() {
		this.ready = true;
	}

	onChange(fn) {
		this.listeners.add(fn);
		fn(this.threads());
		return () => this.listeners.delete(fn);
	}

	threads() {
		const out = [];
		this.map.forEach((y) => out.push(plain(y)));
		out.sort((a, b) => a.at - b.at);
		return out;
	}

	setPlacing(on) {
		this.placing = on;
		this.viewport?.classList.toggle('tws-co-placing', on);
		for (const fn of this.listeners) fn(this.threads());
	}

	place(e) {
		e.preventDefault();
		e.stopPropagation();
		const rect = this.viewport.getBoundingClientRect();
		const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
		this.raycaster.setFromCamera(ndc, this.editor.viewportCamera);
		const hit = this.raycaster.intersectObjects(this.editor.scene.children, true).find((h) => h.object.visible);
		if (!hit) {
			this.ctx.hint('Click a mesh to pin the comment to it.');
			return;
		}
		const local = hit.object.worldToLocal(hit.point.clone());
		this.setPlacing(false);
		this.compose({ object: hit.object.uuid, local: [local.x, local.y, local.z] }, e.clientX, e.clientY);
	}

	compose(anchor, x, y) {
		this.closeThread();
		const pop = this.popover(x, y);
		pop.innerHTML = `
			<form class="tws-co-form">
				<label class="tws-co-label" for="tws-co-new">New comment</label>
				<textarea id="tws-co-new" rows="3" maxlength="2000" placeholder="Say what to change here. Use @name to mention someone."></textarea>
				<div class="tws-co-mentions" hidden></div>
				<div class="tws-co-actions">
					<button type="button" class="tws-co-btn" data-cancel>Cancel</button>
					<button type="submit" class="tws-co-btn tws-co-primary">Pin comment</button>
				</div>
			</form>`;
		const form = pop.querySelector('form');
		const ta = pop.querySelector('textarea');
		this.wireMentions(ta, pop.querySelector('.tws-co-mentions'));
		ta.focus();
		pop.querySelector('[data-cancel]').onclick = () => this.closeThread();
		form.onsubmit = (ev) => {
			ev.preventDefault();
			const body = ta.value.trim();
			if (!body) return;
			const id = this.add(anchor, body);
			this.closeThread();
			this.openThread(id);
		};
	}

	add(anchor, body) {
		const user = this.ctx.user();
		const id = uid();
		const y = new Y.Map(
			Object.entries({
				[C.id]: id,
				[C.object]: anchor.object,
				[C.local]: anchor.local,
				[C.author]: user.name,
				[C.color]: user.color,
				[C.body]: body,
				[C.at]: Date.now(),
				[C.mentions]: parseMentions(body, this.ctx.names()),
				[C.resolved]: false,
				[C.replies]: new Y.Array(),
			}),
		);
		this.doc.transact(() => this.map.set(id, y), this.ctx.origin);
		return id;
	}

	reply(id, body) {
		const y = this.map.get(id);
		if (!y) return;
		const user = this.ctx.user();
		this.doc.transact(() => {
			y.get(C.replies).push([
				new Y.Map(
					Object.entries({
						id: uid(),
						author: user.name,
						color: user.color,
						body,
						at: Date.now(),
						mentions: parseMentions(body, this.ctx.names()),
					}),
				),
			]);
		}, this.ctx.origin);
	}

	setResolved(id, resolved) {
		const y = this.map.get(id);
		if (y) this.doc.transact(() => y.set(C.resolved, resolved), this.ctx.origin);
	}

	remove(id) {
		this.doc.transact(() => this.map.delete(id), this.ctx.origin);
	}

	notifyMentions(events) {
		const me = this.ctx.user().name;
		const seen = new Set();
		const check = (item) => {
			if (!item || seen.has(item.id)) return;
			seen.add(item.id);
			if (item.author !== me && item.mentions?.includes(me)) this.ctx.onMention({ from: item.author, body: item.body });
		};
		for (const ev of events) {
			if (ev.target === this.map) {
				for (const [key, change] of ev.changes.keys) if (change.action === 'add') check(plain(this.map.get(key)));
			} else if (ev.target instanceof Y.Array) {
				for (const delta of ev.changes.delta) for (const item of delta.insert || []) check(item instanceof Y.Map ? item.toJSON() : item);
			}
		}
	}

	pinPoint(c) {
		const object = this.editor.objectByUuid(c.object);
		if (!object) return null;
		object.updateWorldMatrix(true, false);
		return object.localToWorld(new THREE.Vector3(...c.local));
	}

	renderPins() {
		const live = new Set();
		let n = 0;
		for (const c of this.threads()) {
			n += 1;
			live.add(c.id);
			let el = this.pins.get(c.id);
			if (!el) {
				el = document.createElement('button');
				el.type = 'button';
				el.className = 'tws-co-pin';
				el.addEventListener('click', (ev) => {
					ev.stopPropagation();
					this.openId === c.id ? this.closeThread() : this.openThread(c.id);
				});
				this.layer.appendChild(el);
				this.pins.set(c.id, el);
			}
			el.dataset.n = String(n);
			el.textContent = String(n);
			el.style.setProperty('--pin', c.color || '#4dabf7');
			el.classList.toggle('is-resolved', !!c.resolved);
			el.setAttribute('aria-label', `Comment ${n} by ${c.author}${c.resolved ? ', resolved' : ''}: ${c.body.slice(0, 80)}`);
		}
		for (const [id, el] of this.pins) {
			if (!live.has(id)) {
				el.remove();
				this.pins.delete(id);
				if (this.openId === id) this.closeThread();
			}
		}
		this.position();
		if (this.openId) this.openThread(this.openId, true);
	}

	position() {
		const rect = this.viewport?.getBoundingClientRect();
		if (!rect) return;
		const camera = this.editor.viewportCamera;
		for (const c of this.threads()) {
			const el = this.pins.get(c.id);
			if (!el) continue;
			const world = this.pinPoint(c);
			if (!world) {
				el.style.display = 'none';
				continue;
			}
			const v = world.project(camera);
			const visible = v.z > -1 && v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1;
			el.style.display = visible ? '' : 'none';
			el.style.transform = `translate(${((v.x + 1) / 2) * rect.width}px, ${((1 - v.y) / 2) * rect.height}px) translate(-50%, -100%)`;
		}
		if (this.pop && this.openId) this.placePopoverAtPin();
	}

	popover(x, y) {
		this.pop?.remove();
		const pop = document.createElement('div');
		pop.className = 'tws-co-pop';
		pop.setAttribute('role', 'dialog');
		pop.setAttribute('aria-label', 'Comment');
		document.body.appendChild(pop);
		pop.style.left = `${Math.min(x + 12, window.innerWidth - 320)}px`;
		pop.style.top = `${Math.min(y + 12, window.innerHeight - 260)}px`;
		this.pop = pop;
		return pop;
	}

	placePopoverAtPin() {
		const el = this.pins.get(this.openId);
		if (!el || el.style.display === 'none') return;
		const r = el.getBoundingClientRect();
		this.pop.style.left = `${Math.min(r.right + 8, window.innerWidth - 320)}px`;
		this.pop.style.top = `${Math.min(Math.max(r.top, 48), window.innerHeight - 280)}px`;
	}

	openThread(id, refresh = false) {
		const c = plain(this.map.get(id));
		if (!c) return;
		const keep = refresh && this.pop?.querySelector('textarea')?.value;
		this.openId = id;
		const pop = refresh && this.pop ? this.pop : this.popover(0, 0);
		const canWrite = this.ctx.canWrite();
		const item = (r) =>
			`<li class="tws-co-msg"><span class="tws-co-dot" style="background:${esc(r.color || '#888')}"></span><div><b>${esc(r.author)}</b> <time>${new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time><p>${mentionHtml(r.body, r.mentions)}</p></div></li>`;
		pop.innerHTML = `
			<div class="tws-co-thread ${c.resolved ? 'is-resolved' : ''}">
				<ul class="tws-co-msgs">${item(c)}${c.replies.map(item).join('')}</ul>
				${
					canWrite
						? `<form class="tws-co-form">
					<label class="tws-co-label" for="tws-co-reply">Reply</label>
					<textarea id="tws-co-reply" rows="2" maxlength="2000" placeholder="Reply, or @name to mention"></textarea>
					<div class="tws-co-mentions" hidden></div>
					<div class="tws-co-actions">
						<button type="button" class="tws-co-btn" data-resolve>${c.resolved ? 'Reopen' : 'Resolve'}</button>
						<button type="button" class="tws-co-btn" data-delete>Delete</button>
						<button type="submit" class="tws-co-btn tws-co-primary">Reply</button>
					</div></form>`
						: '<p class="tws-co-note">Viewers can read comments. Ask for an editor link to reply.</p>'
				}
			</div>`;
		const form = pop.querySelector('form');
		if (form) {
			const ta = form.querySelector('textarea');
			if (keep) ta.value = keep;
			this.wireMentions(ta, form.querySelector('.tws-co-mentions'));
			form.onsubmit = (ev) => {
				ev.preventDefault();
				const body = ta.value.trim();
				if (!body) return;
				ta.value = '';
				this.reply(id, body);
			};
			form.querySelector('[data-resolve]').onclick = () => this.setResolved(id, !c.resolved);
			form.querySelector('[data-delete]').onclick = () => {
				this.closeThread();
				this.remove(id);
			};
			if (!refresh) ta.focus();
		}
		this.placePopoverAtPin();
	}

	closeThread() {
		this.openId = null;
		this.pop?.remove();
		this.pop = null;
	}

	wireMentions(ta, box) {
		const update = () => {
			const m = /@([\w .-]*)$/.exec(ta.value.slice(0, ta.selectionStart));
			if (!m) return void (box.hidden = true);
			const q = m[1].toLowerCase();
			const names = this.ctx.names().filter((n) => n.toLowerCase().startsWith(q));
			box.hidden = names.length === 0;
			box.innerHTML = names.map((n) => `<button type="button" class="tws-co-btn" data-name="${esc(n)}">@${esc(n)}</button>`).join('');
		};
		ta.addEventListener('input', update);
		box.addEventListener('click', (e) => {
			const b = e.target.closest('[data-name]');
			if (!b) return;
			const before = ta.value.slice(0, ta.selectionStart).replace(/@([\w .-]*)$/, `@${b.dataset.name} `);
			ta.value = before + ta.value.slice(ta.selectionStart);
			box.hidden = true;
			ta.focus();
		});
	}

	focusComment(id) {
		const c = plain(this.map.get(id));
		if (!c) return;
		const o = this.editor.objectByUuid(c.object);
		if (o) this.editor.focus(o);
		requestAnimationFrame(() => this.openThread(id));
	}

	destroy() {
		this.map.unobserveDeep(this.observer);
		this.editor.signals.sceneRendered.remove(this.onRender);
		this.viewport?.removeEventListener('click', this.onClick, true);
		document.removeEventListener('pointerdown', this.onDoc);
		this.closeThread();
		this.layer.remove();
		this.viewport?.classList.remove('tws-co-placing');
	}
}

function plain(y) {
	if (!y) return null;
	const j = y.toJSON();
	return { ...j, replies: j.replies || [] };
}

function mentionHtml(body, mentions = []) {
	let out = esc(body);
	for (const name of mentions) out = out.replaceAll(`@${esc(name)}`, `<mark>@${esc(name)}</mark>`);
	return out;
}
