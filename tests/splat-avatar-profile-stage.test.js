// A saved splat avatar plays as the person's scan on its avatar page and on the
// page of every agent that wears it. Regression (2026-12-06): both pages showed
// it in <model-viewer>, which ignores the THREEWS_splat_avatar payload, so the
// owner saw the grey proxy body instead of their scan
// (scripts/splat-avatar-e2e.mjs screenshots 11-avatar-page and 12-agent-page).
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
	SPLAT_PROFILE_CLIPS,
	isSplatAvatarRecord,
	mountSplatStage,
	splatStageMarkup,
} from '../src/splat-avatar/profile-stage.js';

describe('isSplatAvatarRecord', () => {
	it('recognises the splat_avatar kind the API stores in source_meta', () => {
		expect(isSplatAvatarRecord({ source_meta: { kind: 'splat_avatar' } })).toBe(true);
	});
	it('leaves mesh avatars, bodyless agents and missing records on model-viewer', () => {
		expect(isSplatAvatarRecord({ source_meta: { kind: 'selfie' } })).toBe(false);
		expect(isSplatAvatarRecord({ source_meta: null })).toBe(false);
		expect(isSplatAvatarRecord(null)).toBe(false);
	});
});

describe('splatStageMarkup', () => {
	it('loads the GLB as an <agent-3d> body, without its chrome, playing idle', () => {
		const host = document.createElement('div');
		host.innerHTML = splatStageMarkup({ glbUrl: '/api/avatars/abc/glb', name: 'Ana "scan"' });
		const el = host.querySelector('agent-3d');
		expect(el.id).toBe('av-splat');
		// body=, not src=: the private-avatar proxy path ends in /glb, not .glb.
		expect(el.getAttribute('body')).toBe('/api/avatars/abc/glb');
		expect(el.hasAttribute('src')).toBe(false);
		expect(el.hasAttribute('kiosk')).toBe(true);
		expect(el.getAttribute('clip')).toBe('idle');
		expect(el.getAttribute('aria-label')).toBe('Ana "scan", a 3D scan avatar');
		expect(host.querySelector('model-viewer')).toBeNull();
	});
});

describe('mountSplatStage', () => {
	function stage() {
		document.body.innerHTML = `
			<div id="loading">Loading 3D model</div>
			<agent-3d id="av-splat"></agent-3d>
			<div id="bar"><button id="toggle"></button><div id="clips"></div></div>`;
		const element = document.getElementById('av-splat');
		const played = [];
		element.playClip = (name, opts) => played.push([name, opts]);
		return { element, played, bar: document.getElementById('bar'), clipsHost: document.getElementById('clips'), toggle: document.getElementById('toggle'), loading: document.getElementById('loading') };
	}

	it('offers the canonical clips and plays the one pressed', async () => {
		const s = stage();
		await mountSplatStage({ ...s, loadElement: async () => {} });
		const buttons = [...s.clipsHost.querySelectorAll('button[data-clip]')];
		expect(buttons.map((b) => b.dataset.clip)).toEqual(SPLAT_PROFILE_CLIPS.map(([id]) => id));
		expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false']);
		expect(s.toggle.hidden).toBe(true);
		buttons[2].click();
		expect(s.played).toEqual([['wave', { userInitiated: true }]]);
		expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true', 'false']);
	});

	it('clears the loading note and shows the clips once the scan is ready', async () => {
		const s = stage();
		await mountSplatStage({ ...s, loadElement: async () => {} });
		expect(s.bar.hasAttribute('data-visible')).toBe(false);
		s.element.dispatchEvent(new CustomEvent('agent:ready'));
		expect(s.loading.isConnected).toBe(false);
		expect(s.bar.getAttribute('data-visible')).toBe('1');
	});

	it('says why when the scan cannot load', async () => {
		const s = stage();
		await mountSplatStage({ ...s, loadElement: async () => {} });
		s.element.dispatchEvent(new CustomEvent('agent:error', { detail: { phase: 'boot', error: new Error('GLB fetch 403') } }));
		expect(s.loading.textContent).toBe("Couldn't load this scan avatar (GLB fetch 403). Reload the page to try again.");
	});

	it('leaves the stage alone when only a chat message failed to send', async () => {
		const s = stage();
		await mountSplatStage({ ...s, loadElement: async () => {} });
		s.element.dispatchEvent(new CustomEvent('agent:error', { detail: { phase: 'send', error: new Error('offline') } }));
		expect(s.loading.textContent).toBe('Loading 3D model');
	});

	it('says why when the viewer itself fails to load', async () => {
		const s = stage();
		await mountSplatStage({ ...s, loadElement: async () => { throw new Error('chunk failed'); } });
		expect(s.loading.textContent).toBe("Couldn't load the 3D viewer (chunk failed). Reload the page to try again.");
	});
});
