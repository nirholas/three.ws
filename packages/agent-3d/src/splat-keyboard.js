// splat-keyboard: orbit, pan, zoom and reset a splat stage from the keyboard.
//
// OrbitControls covers mouse and touch (drag to orbit, right-drag or two
// fingers to pan, wheel or pinch to zoom), but its own key support only pans,
// and only once a page wires it to a focusable element. The stage canvas was
// not focusable at all, so a keyboard user could load a scene and never turn
// it. This makes the canvas a focus stop and maps:
//
//   Arrow keys            orbit around the target
//   Shift + arrow keys    pan
//   + / = / PageUp        zoom in      - / PageDown   zoom out
//   R, 0 or Home          reset to the framed view
//
// The moves write the camera and target directly; OrbitControls re-reads both
// on its next update(), so damping and the mouse keep working alongside.

import { Spherical, Vector3 } from 'three';

export const ORBIT_STEP = Math.PI / 24; // 7.5 degrees a press
export const PAN_STEP = 0.06; // of the camera-to-target distance
export const ZOOM_STEP = 1.15;
const POLAR_MARGIN = 0.05; // never flip over the poles

export const KEYBOARD_HELP = 'Arrow keys orbit, Shift and arrows pan, plus and minus zoom, R resets the view.';

/**
 * Apply one key to a camera orbiting `target`. Pure apart from mutating the two
 * vectors, so it is testable without a renderer.
 *
 * @returns {'orbit'|'pan'|'zoom'|'reset'|null} what happened, null for an unmapped key
 */
export function applySplatKey({ key, shiftKey = false }, camera, target, { minDistance = 0, maxDistance = Infinity } = {}) {
	const offset = new Vector3().subVectors(camera.position, target);
	const distance = offset.length() || 1;
	if (['r', 'R', '0', 'Home'].includes(key)) return 'reset';

	if (key.startsWith('Arrow') && shiftKey) {
		camera.updateMatrixWorld();
		const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
		const up = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
		const move = new Vector3();
		const step = distance * PAN_STEP;
		if (key === 'ArrowLeft') move.addScaledVector(right, -step);
		else if (key === 'ArrowRight') move.addScaledVector(right, step);
		else if (key === 'ArrowUp') move.addScaledVector(up, step);
		else if (key === 'ArrowDown') move.addScaledVector(up, -step);
		else return null;
		camera.position.add(move);
		target.add(move);
		return 'pan';
	}

	if (key.startsWith('Arrow')) {
		const s = new Spherical().setFromVector3(offset);
		if (key === 'ArrowLeft') s.theta -= ORBIT_STEP;
		else if (key === 'ArrowRight') s.theta += ORBIT_STEP;
		else if (key === 'ArrowUp') s.phi -= ORBIT_STEP;
		else if (key === 'ArrowDown') s.phi += ORBIT_STEP;
		else return null;
		s.phi = Math.min(Math.PI - POLAR_MARGIN, Math.max(POLAR_MARGIN, s.phi));
		camera.position.copy(target).add(new Vector3().setFromSpherical(s));
		camera.lookAt(target);
		return 'orbit';
	}

	let factor = 0;
	if (key === '+' || key === '=' || key === 'PageUp') factor = 1 / ZOOM_STEP;
	else if (key === '-' || key === '_' || key === 'PageDown') factor = ZOOM_STEP;
	if (!factor) return null;
	const next = Math.min(maxDistance, Math.max(minDistance, distance * factor));
	camera.position.copy(target).addScaledVector(offset.normalize(), next);
	return 'zoom';
}

/**
 * Make `canvas` a keyboard-operable scene.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {{ camera: import('three').PerspectiveCamera, controls: { target: Vector3, update(): void, minDistance?: number, maxDistance?: number }, recenter: () => void, label?: string }} opts
 * @returns {() => void} detach
 */
export function attachSplatKeyboard(canvas, { camera, controls, recenter, label = 'Gaussian splat scene' }) {
	canvas.tabIndex = 0;
	canvas.setAttribute('role', 'application');
	canvas.setAttribute('aria-roledescription', '3D scene');
	canvas.setAttribute('aria-label', `${label}. ${KEYBOARD_HELP}`);
	const onKey = (e) => {
		if (e.altKey || e.ctrlKey || e.metaKey) return;
		const done = applySplatKey(e, camera, controls.target, {
			minDistance: controls.minDistance ?? 0,
			maxDistance: controls.maxDistance ?? Infinity,
		});
		if (!done) return;
		e.preventDefault();
		if (done === 'reset') recenter();
		else controls.update();
	};
	canvas.addEventListener('keydown', onKey);
	return () => canvas.removeEventListener('keydown', onKey);
}
