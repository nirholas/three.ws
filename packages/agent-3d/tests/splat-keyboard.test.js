// The splat canvas was not focusable, so a keyboard user could load a scene
// and never turn it. These pin the key map and its limits.
// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { applySplatKey, attachSplatKeyboard, ORBIT_STEP, ZOOM_STEP } from '../src/splat-keyboard.js';

function rig() {
	const camera = new PerspectiveCamera(50, 1, 0.01, 100);
	camera.position.set(0, 0, 4);
	const target = new Vector3();
	camera.lookAt(target);
	return { camera, target };
}

describe('applySplatKey', () => {
	it('orbits on the arrows and keeps the distance', () => {
		const { camera, target } = rig();
		expect(applySplatKey({ key: 'ArrowRight' }, camera, target)).toBe('orbit');
		expect(camera.position.distanceTo(target)).toBeCloseTo(4, 6);
		expect(Math.atan2(camera.position.x, camera.position.z)).toBeCloseTo(ORBIT_STEP, 6);
	});

	it('never orbits over the pole', () => {
		const { camera, target } = rig();
		for (let i = 0; i < 40; i++) applySplatKey({ key: 'ArrowUp' }, camera, target);
		expect(camera.position.y).toBeLessThan(4);
		expect(camera.position.y).toBeGreaterThan(3.9);
		expect(Math.hypot(camera.position.x, camera.position.z)).toBeGreaterThan(0.1);
	});

	it('pans camera and target together on shift and arrows', () => {
		const { camera, target } = rig();
		expect(applySplatKey({ key: 'ArrowRight', shiftKey: true }, camera, target)).toBe('pan');
		expect(target.x).toBeCloseTo(0.24, 6);
		expect(camera.position.x).toBeCloseTo(0.24, 6);
		expect(camera.position.distanceTo(target)).toBeCloseTo(4, 6);
	});

	it('zooms within the controls limits', () => {
		const { camera, target } = rig();
		expect(applySplatKey({ key: '+' }, camera, target)).toBe('zoom');
		expect(camera.position.z).toBeCloseTo(4 / ZOOM_STEP, 6);
		for (let i = 0; i < 30; i++) applySplatKey({ key: 'PageDown' }, camera, target, { maxDistance: 10 });
		expect(camera.position.z).toBeCloseTo(10, 6);
		for (let i = 0; i < 30; i++) applySplatKey({ key: '=' }, camera, target, { minDistance: 0.5 });
		expect(camera.position.z).toBeCloseTo(0.5, 6);
	});

	it('names reset and ignores unmapped keys', () => {
		const { camera, target } = rig();
		expect(applySplatKey({ key: 'r' }, camera, target)).toBe('reset');
		expect(applySplatKey({ key: 'Home' }, camera, target)).toBe('reset');
		expect(applySplatKey({ key: 'a' }, camera, target)).toBe(null);
		expect(camera.position.toArray()).toEqual([0, 0, 4]);
	});
});

describe('attachSplatKeyboard', () => {
	it('makes the canvas a labelled focus stop and routes keys to the controls', () => {
		const canvas = document.createElement('canvas');
		const { camera, target } = rig();
		const controls = { target, update: vi.fn(), minDistance: 0.1, maxDistance: 50 };
		const recenter = vi.fn();
		const detach = attachSplatKeyboard(canvas, { camera, controls, recenter, label: 'Garden' });
		expect(canvas.tabIndex).toBe(0);
		expect(canvas.getAttribute('role')).toBe('application');
		expect(canvas.getAttribute('aria-label')).toMatch(/^Garden\. Arrow keys orbit/);

		const left = new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true });
		canvas.dispatchEvent(left);
		expect(left.defaultPrevented).toBe(true);
		expect(controls.update).toHaveBeenCalledOnce();

		canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'R' }));
		expect(recenter).toHaveBeenCalledOnce();

		const typed = new KeyboardEvent('keydown', { key: 'r', ctrlKey: true, cancelable: true });
		canvas.dispatchEvent(typed);
		expect(typed.defaultPrevented).toBe(false);

		detach();
		canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
		expect(controls.update).toHaveBeenCalledOnce();
	});
});
