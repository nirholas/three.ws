// Presence for a Scene Studio room, carried by the y-protocols awareness
// channel (never stored in the document): who is here, what each person has
// selected, and where their pointer is in the 3D view.
//
//   awareness state: { user: {name, color, role}, selection: [uuid], cursor: [x, y, z] | null }
//
// Remote selection is drawn as an outline in that person's color (a Box3Helper
// in the editor's helper scene); remote pointers are DOM labels projected from
// their world position, so they sit on the surface the other person is
// pointing at and follow the camera.
import * as THREE from 'three';

const CURSOR_HZ = 40;

export class Presence {
	/**
	 * @param {object} editor
	 * @param {import('y-protocols/awareness').Awareness} awareness
	 * @param {{ name: string, color: string, role: string }} user
	 * @param {(fn: () => void) => void} silently  runs fn without the scene sync reacting to signals
	 */
	constructor(editor, awareness, user, silently) {
		this.editor = editor;
		this.awareness = awareness;
		this.silently = silently;
		this.viewport = document.getElementById('viewport');
		this.layer = document.createElement('div');
		this.layer.className = 'tws-co-cursors';
		this.layer.setAttribute('aria-hidden', 'true');
		this.viewport?.appendChild(this.layer);
		this.cursorEls = new Map();
		this.outlines = new Map();
		this.raycaster = new THREE.Raycaster();
		this.ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
		this.lastSent = 0;
		this.listeners = new Set();

		awareness.setLocalState({ user, selection: editor.selected ? [editor.selected.uuid] : [], cursor: null });

		this.onSelect = (o) => awareness.setLocalStateField('selection', o ? [o.uuid] : []);
		editor.signals.objectSelected.add(this.onSelect);
		this.onRender = () => this.paint();
		editor.signals.sceneRendered.add(this.onRender);
		this.onAwareness = () => {
			this.paint();
			for (const fn of this.listeners) fn(this.participants());
		};
		awareness.on('change', this.onAwareness);

		this.onMove = (e) => this.sendCursor(e);
		this.onLeave = () => awareness.setLocalStateField('cursor', null);
		this.viewport?.addEventListener('pointermove', this.onMove);
		this.viewport?.addEventListener('pointerleave', this.onLeave);
	}

	onChange(fn) {
		this.listeners.add(fn);
		fn(this.participants());
		return () => this.listeners.delete(fn);
	}

	/** Everyone currently connected, this client first. */
	participants() {
		const out = [];
		this.awareness.getStates().forEach((state, clientId) => {
			if (!state.user) return;
			out.push({ clientId, self: clientId === this.awareness.clientID, ...state.user, selection: state.selection || [] });
		});
		out.sort((a, b) => Number(b.self) - Number(a.self) || a.name.localeCompare(b.name));
		return out;
	}

	setUser(patch) {
		const cur = this.awareness.getLocalState()?.user || {};
		this.awareness.setLocalStateField('user', { ...cur, ...patch });
	}

	sendCursor(e) {
		const now = performance.now();
		if (now - this.lastSent < 1000 / CURSOR_HZ) return;
		this.lastSent = now;
		const camera = this.editor.viewportCamera;
		const rect = this.viewport.getBoundingClientRect();
		const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
		this.raycaster.setFromCamera(ndc, camera);
		const hits = this.raycaster.intersectObjects(this.editor.scene.children, true);
		let point = hits.find((h) => h.object.visible)?.point;
		if (!point) {
			const p = new THREE.Vector3();
			point = this.raycaster.ray.intersectPlane(this.ground, p) ? p : this.raycaster.ray.at(8, p);
		}
		this.awareness.setLocalStateField('cursor', [round(point.x), round(point.y), round(point.z)]);
	}

	paint() {
		const camera = this.editor.viewportCamera;
		const rect = this.viewport?.getBoundingClientRect();
		if (!rect) return;
		const seen = new Set();
		this.awareness.getStates().forEach((state, clientId) => {
			if (clientId === this.awareness.clientID || !state.user) return;
			seen.add(clientId);
			let el = this.cursorEls.get(clientId);
			if (!el) {
				el = document.createElement('div');
				el.className = 'tws-co-cursor';
				el.innerHTML = '<svg width="14" height="18" viewBox="0 0 14 18"><path d="M1 1l11 8.5-5 .9L9.6 17 7 17.6 4.6 10.8 1 14z" fill="currentColor" stroke="#0a0a0f" stroke-width="1"/></svg><span></span>';
				this.layer.appendChild(el);
				this.cursorEls.set(clientId, el);
			}
			el.style.color = state.user.color;
			el.lastChild.textContent = state.user.name;
			el.lastChild.style.background = state.user.color;
			if (state.cursor) {
				const v = new THREE.Vector3(...state.cursor).project(camera);
				const visible = v.z > -1 && v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1;
				el.style.display = visible ? '' : 'none';
				el.style.transform = `translate(${((v.x + 1) / 2) * rect.width}px, ${((1 - v.y) / 2) * rect.height}px)`;
			} else {
				el.style.display = 'none';
			}
			this.paintOutlines(clientId, state);
		});
		for (const [id, el] of this.cursorEls) {
			if (!seen.has(id)) {
				el.remove();
				this.cursorEls.delete(id);
			}
		}
		for (const key of [...this.outlines.keys()]) {
			if (!seen.has(Number(key.split(':')[0]))) this.dropOutline(key);
		}
	}

	paintOutlines(clientId, state) {
		const wanted = new Set();
		for (const uuid of state.selection || []) {
			const object = this.editor.objectByUuid(uuid);
			if (!object) continue;
			const key = `${clientId}:${uuid}`;
			wanted.add(key);
			const box = new THREE.Box3().setFromObject(object);
			if (box.isEmpty()) continue;
			let helper = this.outlines.get(key);
			if (!helper) {
				helper = new THREE.Box3Helper(box, new THREE.Color(state.user.color));
				helper.userData.twsPresence = true;
				helper.material.depthTest = false;
				this.outlines.set(key, helper);
				this.silently(() => this.editor.sceneHelpers.add(helper));
				this.requestRender();
			}
			if (!helper.box.equals(box)) {
				helper.box.copy(box);
				this.requestRender();
			}
			helper.material.color.set(state.user.color);
		}
		for (const key of [...this.outlines.keys()]) {
			if (key.startsWith(`${clientId}:`) && !wanted.has(key)) this.dropOutline(key);
		}
	}

	dropOutline(key) {
		const helper = this.outlines.get(key);
		if (!helper) return;
		this.outlines.delete(key);
		this.silently(() => {
			this.editor.sceneHelpers.remove(helper);
			helper.geometry.dispose();
			helper.material.dispose();
		});
		this.requestRender();
	}

	/** The viewport only draws when a signal says something changed; helpers are not scene changes. */
	requestRender() {
		this.silently(() => this.editor.signals.cameraChanged.dispatch());
	}

	destroy() {
		this.editor.signals.objectSelected.remove(this.onSelect);
		this.editor.signals.sceneRendered.remove(this.onRender);
		this.awareness.off('change', this.onAwareness);
		this.viewport?.removeEventListener('pointermove', this.onMove);
		this.viewport?.removeEventListener('pointerleave', this.onLeave);
		for (const key of [...this.outlines.keys()]) this.dropOutline(key);
		this.layer.remove();
		this.awareness.setLocalState(null);
	}
}

function round(n) {
	return Math.round(n * 1000) / 1000;
}
