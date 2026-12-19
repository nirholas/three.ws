// Scene Studio Play runtime: what runs when the visitor presses Play.
//
// The vendored player (vendor/js/libs/app.js, APP.Player) calls the
// runtimeFactory option after it loads the scene, ticks it every frame and
// disposes it on Stop (see vendor/README.md). This factory builds the shared
// scene-component runtime (src/shared/scene-components/runtime.js), so every
// registered component in userData.components runs the same way here as in a
// published build, and adds click-to-walk: when the scene has an avatar (an
// object with userData.components.agent, or the first skinned model) and
// something to walk on, clicking the floor walks the avatar there along the
// navmesh (the one saved with the scene, else a bake made on Play).

import * as THREE from 'three';
import { createSceneRuntime } from '../shared/scene-components/runtime.js';
import { navigationService, savedNavmesh } from '../shared/navmesh/component.js';
import { findAvatar } from './navigation.js';

const CLICK_SLOP_PX = 6;

/**
 * A crossfading idle / walk machine over the avatar's own clips, the
 * fire('walk') / fire('walk-end') shape walkTo drives. Null when the model
 * has no clips.
 */
export function clipStateMachine(avatar) {
	const clips = avatar.animations || [];
	if (!clips.length) return null;
	const walkClip = clips.find((c) => /walk|run|locomot|move/i.test(c.name)) || null;
	const idleClip = clips.find((c) => /idle|stand|breath/i.test(c.name)) || (walkClip ? null : clips[0]);
	if (!walkClip && !idleClip) return null;
	const mixer = new THREE.AnimationMixer(avatar);
	const walk = walkClip ? mixer.clipAction(walkClip) : null;
	const idle = idleClip ? mixer.clipAction(idleClip) : null;
	let current = idle;
	current?.play();
	const to = (next) => {
		if (next === current) return;
		if (next) {
			next.reset().play();
			if (current) next.crossFadeFrom(current, 0.25, false);
		} else {
			current?.fadeOut(0.25);
		}
		current = next;
	};
	return {
		mixer,
		fire(event) {
			if (event === 'walk') to(walk || idle);
			else if (event === 'walk-end') to(idle);
		},
		update(dt) {
			mixer.update(dt);
		},
		dispose() {
			mixer.stopAllAction();
			mixer.uncacheRoot(avatar);
		},
	};
}

function hasNavigable(scene) {
	let found = false;
	scene.traverse((o) => {
		if (!found && o.userData?.components?.navigable) found = true;
	});
	return found;
}

function createHint(domElement) {
	const host = domElement?.parentElement;
	if (!host) return null;
	const el = document.createElement('p');
	el.className = 'tws-play-hint';
	el.setAttribute('role', 'status');
	el.style.cssText =
		'position:absolute;left:12px;bottom:12px;margin:0;padding:6px 10px;border-radius:8px;' +
		'background:rgba(10,10,15,0.78);color:#e8e8ec;font:500 12px/1.3 system-ui,sans-serif;pointer-events:none;z-index:2;max-width:70%';
	if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
	host.appendChild(el);
	return el;
}

function goalMarker() {
	const ring = new THREE.Mesh(
		new THREE.RingGeometry(0.18, 0.26, 32),
		new THREE.MeshBasicMaterial({ color: 0x6ee7b7, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }),
	);
	ring.rotation.x = -Math.PI / 2;
	ring.visible = false;
	ring.name = 'tws-walk-goal';
	ring.userData.components = { navigable: { mode: 'ignore' } };
	return ring;
}

/**
 * Click-to-walk for Play. Lives in runtime.services as 'studio-play' so the
 * runtime ticks it and disposes it with everything else.
 */
export class PlayWalk {
	constructor(ctx, avatar) {
		this.ctx = ctx;
		this.avatar = avatar;
		this.nav = navigationService(ctx);
		this.machine = clipStateMachine(avatar);
		this.hint = createHint(ctx.domElement);
		this.marker = goalMarker();
		ctx.scene.add(this.marker);
		this.raycaster = new THREE.Raycaster();
		this.down = null;
		this.onDown = (e) => {
			if (e.button === 0) this.down = { x: e.clientX, y: e.clientY };
		};
		this.onUp = (e) => {
			const d = this.down;
			this.down = null;
			if (!d || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_SLOP_PX) return;
			this.click(e.clientX, e.clientY);
		};
		ctx.domElement?.addEventListener('pointerdown', this.onDown);
		ctx.domElement?.addEventListener('pointerup', this.onUp);
		this.say('Getting the navmesh ready…');
		this.nav.ready().then(() => {
			if (this.disposed) return;
			if (this.nav.navmesh) this.say(`Click the floor to walk ${avatar.name || 'the avatar'} there.`);
			else this.say(`Nothing to walk on: ${this.nav.error?.message || 'bake a navmesh in the Navigation tab.'}`);
		});
	}

	say(text) {
		if (this.hint) this.hint.textContent = text;
	}

	/** World point under a client pixel, ignoring the avatar and the goal marker. */
	pick(clientX, clientY) {
		const { camera, domElement, scene } = this.ctx;
		if (!camera || !domElement) return null;
		const rect = domElement.getBoundingClientRect();
		const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
		this.raycaster.setFromCamera(ndc, camera);
		// The avatar and the marker sit directly in the scene: leave them out of
		// the cast instead of filtering hits (skinned raycasts are costly).
		const targets = scene.children.filter((c) => c !== this.avatar && c !== this.marker);
		const hidden = (o) => {
			for (let p = o; p; p = p.parent) if (p.visible === false) return true;
			return false;
		};
		const hit = this.raycaster.intersectObjects(targets, true).find((h) => h.object.isMesh && !hidden(h.object));
		return hit ? hit.point : null;
	}

	async click(clientX, clientY) {
		const point = this.pick(clientX, clientY);
		if (!point) return;
		this.marker.position.set(point.x, point.y + 0.02, point.z);
		this.marker.visible = true;
		this.say('Walking…');
		try {
			const res = await this.nav.walkTo(this.avatar, point, { speed: 1.4, maxSnap: 1.5, stateMachine: this.machine });
			if (this.disposed) return;
			this.marker.visible = false;
			this.say(`Arrived: ${res.distance_m} m in ${(res.ms / 1000).toFixed(1)} s. Click again to walk somewhere else.`);
		} catch (err) {
			if (this.disposed || err.code === 'cancelled') return;
			this.marker.visible = false;
			this.say(err.code === 'unreachable' ? "There's no way to walk there from here." : err.message);
		}
	}

	update(dt) {
		this.machine?.update(dt);
	}

	dispose() {
		this.disposed = true;
		this.ctx.domElement?.removeEventListener('pointerdown', this.onDown);
		this.ctx.domElement?.removeEventListener('pointerup', this.onUp);
		this.machine?.dispose();
		this.marker.removeFromParent();
		this.marker.geometry.dispose();
		this.marker.material.dispose();
		this.hint?.remove();
	}
}

/** APP.Player runtimeFactory: the scene-component runtime plus click-to-walk. */
export function createStudioPlayRuntime({ scene, camera, renderer, domElement }) {
	const runtime = createSceneRuntime({ scene, camera, renderer, domElement });
	const avatar = findAvatar(scene);
	if (avatar && (savedNavmesh(scene) || hasNavigable(scene) || scene.userData?.navmeshParams)) {
		runtime.services.set('studio-play', new PlayWalk(runtime.ctx, avatar));
	}
	return runtime;
}
