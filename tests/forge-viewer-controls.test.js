// Viewer controls on /forge (src/forge-viewer/viewer-controls.js), measured on
// 2026-12-07: there was no way back to the starting view once a model had been
// orbited, zoomed or panned (model-viewer has no reset key), a model with
// animation clips stood frozen in its bind pose with no way to play one, and a
// flat model opened edge-on because the starting orbit ignored its shape.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { attachViewerControls, homePolarFor } from '../src/forge-viewer/viewer-controls.js';

function mount({ dims = { x: 1, y: 1, z: 1 }, clips = [] } = {}) {
	const dom = new JSDOM(
		`<!doctype html><div class="viewer-shell" id="viewer-shell"><model-viewer id="viewer" camera-controls></model-viewer></div>`,
		{ url: 'https://three.ws/forge', pretendToBeVisual: true },
	);
	const doc = dom.window.document;
	const viewer = doc.getElementById('viewer');
	const fake = { dims, clips };
	viewer.getDimensions = () => ({ ...fake.dims });
	Object.defineProperty(viewer, 'availableAnimations', { get: () => fake.clips.slice() });
	viewer.cameraOrbit = '0deg 75deg 105%';
	viewer.cameraTarget = 'auto auto auto';
	viewer.fieldOfView = 'auto';
	viewer.animationName = undefined;
	viewer.paused = true;
	viewer.jumpCameraToGoal = vi.fn();
	viewer.resetTurntableRotation = vi.fn();
	viewer.play = vi.fn(() => {
		viewer.paused = false;
		viewer.dispatchEvent(new dom.window.Event('play'));
	});
	viewer.pause = vi.fn(() => {
		viewer.paused = true;
		viewer.dispatchEvent(new dom.window.Event('pause'));
	});
	return { dom, doc, win: dom.window, viewer, shell: doc.getElementById('viewer-shell'), fake };
}

const load = (m, src = 'https://three.ws/cdn/a.glb') => {
	m.viewer.setAttribute('src', src);
	m.viewer.dispatchEvent(new m.win.Event('load'));
};
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('attachViewerControls', () => {
	let m;
	afterEach(() => m?.dom.window.close());

	const tools = () => m.shell.querySelector('.viewer-tools');
	const reset = () => m.shell.querySelector('.viewer-tool-reset');
	const anim = () => m.shell.querySelector('.viewer-anim');
	const toggle = () => m.shell.querySelector('.viewer-anim-toggle');
	const clip = () => m.shell.querySelector('.viewer-anim-clip');

	it('shows the tools only once a model has loaded', () => {
		m = mount();
		attachViewerControls({ viewer: m.viewer, shell: m.shell, win: m.win, reducedMotion: false });
		expect(tools().hidden).toBe(true);
		load(m);
		expect(tools().hidden).toBe(false);
		expect(reset().getAttribute('aria-label')).toMatch(/reset/i);
	});

	it('opens a flat model looking down at its face, and leaves an ordinary one alone', () => {
		m = mount({ dims: { x: 1, y: 0.01, z: 1 } });
		attachViewerControls({ viewer: m.viewer, shell: m.shell, win: m.win, reducedMotion: false });
		load(m);
		expect(m.viewer.cameraOrbit).toBe('0deg 45deg 105%');
		expect(m.viewer.jumpCameraToGoal).toHaveBeenCalled();

		m.dom.window.close();
		m = mount({ dims: { x: 1, y: 1.8, z: 0.4 } });
		attachViewerControls({ viewer: m.viewer, shell: m.shell, win: m.win, reducedMotion: false });
		m.viewer.cameraOrbit = 'untouched';
		load(m);
		expect(m.viewer.cameraOrbit).toBe('untouched');
	});

	it('puts the camera back where the model opened, from the button', () => {
		m = mount({ dims: { x: 1, y: 0.05, z: 1 } });
		attachViewerControls({ viewer: m.viewer, shell: m.shell, win: m.win, reducedMotion: false });
		load(m);
		const home = m.viewer.cameraOrbit;
		m.viewer.cameraOrbit = '120deg 20deg 3m';
		m.viewer.cameraTarget = '1m 2m 3m';
		m.viewer.fieldOfView = '10deg';
		reset().click();
		expect(m.viewer.cameraOrbit).toBe(home);
		expect(m.viewer.cameraTarget).toBe('auto auto auto');
		expect(m.viewer.fieldOfView).toBe('auto');
		expect(m.viewer.resetTurntableRotation).toHaveBeenCalled();
	});

	it('resets from the keyboard with 0 or Home, and leaves R to the page (R opens Reel)', () => {
		m = mount();
		attachViewerControls({ viewer: m.viewer, shell: m.shell, win: m.win, reducedMotion: false });
		load(m);
		for (const key of ['0', 'Home']) {
			m.viewer.cameraOrbit = '90deg 10deg 1m';
			const ev = new m.win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
			m.viewer.dispatchEvent(ev);
			expect(m.viewer.cameraOrbit, key).toBe('0deg 75deg 105%');
			expect(ev.defaultPrevented, key).toBe(true);
		}
		// R is the page's Reel shortcut (src/forge-reel.js): resetting on it too
		// moved the camera and opened the Reel dialog in one press.
		for (const key of ['r', 'R']) {
			m.viewer.cameraOrbit = '90deg 10deg 1m';
			const ev = new m.win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
			m.viewer.dispatchEvent(ev);
			expect(m.viewer.cameraOrbit, key).toBe('90deg 10deg 1m');
			expect(ev.defaultPrevented, key).toBe(false);
		}
		// Browser shortcuts stay the browser's.
		m.viewer.dispatchEvent(new m.win.KeyboardEvent('keydown', { key: '0', ctrlKey: true, bubbles: true, cancelable: true }));
		expect(m.viewer.cameraOrbit).toBe('90deg 10deg 1m');
		expect(reset().title).toMatch(/\(0\)/);
	});

	it('shares the page\'s own control row and Reset view button instead of stacking a second one on it', () => {
		m = mount({ dims: { x: 1, y: 0.02, z: 1 } });
		// The row src/forge-a11y.js adds on /forge: its Reset view goes to the
		// default orbit, which is edge-on for a flat model.
		const row = m.doc.createElement('div');
		row.className = 'viewer-controls';
		row.innerHTML = '<button type="button" id="viewer-reset">Reset view</button><p class="viewer-keys">Keys</p>';
		m.shell.appendChild(row);
		const pageReset = row.querySelector('#viewer-reset');
		pageReset.addEventListener('click', () => {
			m.viewer.cameraOrbit = '0deg 75deg 105%';
		});
		m.viewer.addEventListener('keydown', (e) => {
			if (e.key === '0') m.viewer.cameraOrbit = '0deg 75deg 105%';
		});
		m.fake.clips = ['Idle'];
		attachViewerControls({ viewer: m.viewer, shell: m.shell, win: m.win, reducedMotion: false });
		load(m);
		expect(tools().parentElement).toBe(row);
		expect(tools().nextElementSibling.className).toBe('viewer-keys');
		expect(reset().hidden).toBe(true);
		expect(anim().hidden).toBe(false);

		m.viewer.cameraOrbit = '120deg 20deg 3m';
		pageReset.click();
		expect(m.viewer.cameraOrbit).toBe('0deg 45deg 105%');
		m.viewer.cameraOrbit = '120deg 20deg 3m';
		m.viewer.dispatchEvent(new m.win.KeyboardEvent('keydown', { key: '0', bubbles: true, cancelable: true }));
		expect(m.viewer.cameraOrbit).toBe('0deg 45deg 105%');
	});

	it('keeps an empty tool row out of the way when the page has its own reset and the model has no clips', () => {
		m = mount();
		const row = m.doc.createElement('div');
		row.className = 'viewer-controls';
		row.innerHTML = '<button type="button" id="viewer-reset">Reset view</button>';
		m.shell.appendChild(row);
		attachViewerControls({ viewer: m.viewer, shell: m.shell, win: m.win, reducedMotion: false });
		load(m);
		expect(tools().hidden).toBe(true);
	});

	it('hides the animation controls for a model without clips', () => {
		m = mount({ clips: [] });
		attachViewerControls({ viewer: m.viewer, shell: m.shell, win: m.win, reducedMotion: false });
		load(m);
		expect(anim().hidden).toBe(true);
		expect(m.viewer.play).not.toHaveBeenCalled();
	});

	it('plays a single clip with a play/pause toggle and no chooser', () => {
		m = mount({ clips: ['Dance'] });
		attachViewerControls({ viewer: m.viewer, shell: m.shell, win: m.win, reducedMotion: false });
		load(m);
		expect(anim().hidden).toBe(false);
		expect(clip().hidden).toBe(true);
		expect(m.viewer.animationName).toBe('Dance');
		expect(m.viewer.play).toHaveBeenCalled();
		expect(toggle().getAttribute('aria-pressed')).toBe('true');
		toggle().click();
		expect(m.viewer.pause).toHaveBeenCalled();
		expect(toggle().getAttribute('aria-pressed')).toBe('false');
		expect(toggle().getAttribute('aria-label')).toMatch(/play/i);
		toggle().click();
		expect(m.viewer.paused).toBe(false);
		expect(toggle().getAttribute('aria-label')).toMatch(/pause/i);
	});

	it('lists every clip, starts on an idle one, and switches on choice', () => {
		m = mount({ clips: ['Run', 'Idle_Breathing', 'Wave'] });
		attachViewerControls({ viewer: m.viewer, shell: m.shell, win: m.win, reducedMotion: false });
		load(m);
		expect(clip().hidden).toBe(false);
		expect([...clip().options].map((o) => o.value)).toEqual(['Run', 'Idle_Breathing', 'Wave']);
		expect(clip().value).toBe('Idle_Breathing');
		expect(m.viewer.animationName).toBe('Idle_Breathing');
		m.viewer.play.mockClear();
		clip().value = 'Wave';
		clip().dispatchEvent(new m.win.Event('change', { bubbles: true }));
		expect(m.viewer.animationName).toBe('Wave');
		expect(m.viewer.play).toHaveBeenCalled();
	});

	it('does not start motion on its own under reduced motion', () => {
		m = mount({ clips: ['Idle'] });
		attachViewerControls({ viewer: m.viewer, shell: m.shell, win: m.win, reducedMotion: true });
		load(m);
		expect(anim().hidden).toBe(false);
		expect(m.viewer.play).not.toHaveBeenCalled();
		expect(toggle().getAttribute('aria-pressed')).toBe('false');
	});

	it('clears the previous model\'s tools when the next model starts loading', async () => {
		m = mount({ clips: ['A', 'B'] });
		attachViewerControls({ viewer: m.viewer, shell: m.shell, win: m.win, reducedMotion: false });
		load(m);
		expect(anim().hidden).toBe(false);
		m.fake.clips = [];
		m.viewer.setAttribute('src', 'https://three.ws/cdn/b.glb');
		await flush();
		expect(tools().hidden).toBe(true);
		m.viewer.dispatchEvent(new m.win.Event('load'));
		expect(tools().hidden).toBe(false);
		expect(anim().hidden).toBe(true);
	});
});

describe('homePolarFor', () => {
	it('keeps the reveal\'s hand-off angle for an ordinary model and the framed one for a flat model', () => {
		const m = mount({ dims: { x: 1, y: 0.01, z: 1 } });
		attachViewerControls({ viewer: m.viewer, shell: m.shell, win: m.win, reducedMotion: false });
		expect(homePolarFor(m.viewer, 69)).toBe(69);
		load(m);
		expect(homePolarFor(m.viewer, 69)).toBe(45);
		m.dom.window.close();

		const n = mount({ dims: { x: 1, y: 1, z: 1 } });
		attachViewerControls({ viewer: n.viewer, shell: n.shell, win: n.win, reducedMotion: false });
		load(n);
		expect(homePolarFor(n.viewer, 69)).toBe(69);
		n.dom.window.close();
	});
});
