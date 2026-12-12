// src/bodycam/rec-lamp.js: the lamp on the chest of anyone, or any agent,
// wearing a recording bodycam. A small red bead with a halo that blinks at 1 Hz,
// so a crowd can see at a glance who is filming. Used by the walk world (peers
// recording) and the Agora (every agent citizen, whose camera is always on).

import { Mesh, MeshBasicMaterial, SphereGeometry } from 'three';

// Chest height as a share of body height, and how far in front of the body.
const CHEST_RATIO = 0.72;
const FORWARD_M = 0.17;

/**
 * The lamp peers see on someone who is recording: a small emissive red bead on
 * the chest that blinks at 1 Hz. The caller parents `object` to the remote
 * rig (local +Z is the way the avatar faces) and calls `tick` each frame.
 */
export function createRecLamp({ height = 1.8 } = {}) {
	const mat = new MeshBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 1, depthWrite: false });
	const bead = new Mesh(new SphereGeometry(0.035, 12, 8), mat);
	const halo = new Mesh(
		new SphereGeometry(0.07, 12, 8),
		new MeshBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 0.25, depthWrite: false }),
	);
	bead.add(halo);
	bead.renderOrder = 10;
	bead.position.set(0, height * CHEST_RATIO, FORWARD_M * (height / 1.8));
	bead.visible = false;
	let t = 0;
	return {
		object: bead,
		setOn(on) {
			bead.visible = !!on;
		},
		setHeight(h) {
			bead.position.set(0, h * CHEST_RATIO, FORWARD_M * (h / 1.8));
		},
		tick(dt) {
			if (!bead.visible) return;
			t += dt;
			const on = Math.floor(t * 2) % 2 === 0;
			mat.opacity = on ? 1 : 0.15;
			halo.visible = on;
		},
		dispose() {
			bead.geometry.dispose();
			mat.dispose();
			halo.geometry.dispose();
			halo.material.dispose();
		},
	};
}
