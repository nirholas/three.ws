// @vitest-environment jsdom
//
// Scene Studio's Assets tab lists the visitor's team workspaces as the studio
// opens. /scene is open to everyone, so for a signed-out visitor that list
// answers 401. The tab has a designed state for it ("Sign in to use your team
// library."), but it asked through apiFetch without allowAnonymous, and
// apiFetch answers any other 401 by sending the whole page to /login. So once
// /api/workspaces was reachable (api/workspaces/index.js), opening the studio
// signed out would have thrown the visitor off the page they came for. A
// signed-out visitor stays on /scene and the tab offers a sign-in link instead.
//
// The only stub is the network boundary (a real 401 body from the v1 router)
// and the location object, so the redirect is observable.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';

const UNAUTHORIZED = {
	error: { code: 'unauthorized', message: 'Authenticate with a three.ws API key or sign in.', details: null },
	meta: { requestId: '00000000-0000-4000-8000-000000000002' },
};

function editorStub() {
	const signal = () => ({ add() {} });
	return { scene: new THREE.Scene(), signals: { sceneGraphChanged: signal(), objectChanged: signal() } };
}

describe('Scene Studio Assets tab, signed out', () => {
	let loc;

	beforeEach(() => {
		loc = { pathname: '/scene', search: '', hash: '', href: 'http://localhost/scene', origin: 'http://localhost' };
		vi.stubGlobal('location', loc);
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response(JSON.stringify(UNAUTHORIZED), { status: 401, headers: { 'content-type': 'application/json' } })),
		);
		vi.useFakeTimers({ toFake: ['setInterval'] });
		vi.resetModules();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('stays on the page and offers a sign-in link that returns here', async () => {
		const { createAssetsPanel } = await import('../src/scene-studio/assets-tab.js');
		const { panel } = createAssetsPanel(editorStub());
		document.body.replaceChildren(panel.dom);

		await vi.waitFor(() => expect(panel.dom.querySelector('.tws-as-empty.is-error')).not.toBeNull());

		expect(loc.href).toBe('http://localhost/scene');
		const empty = panel.dom.querySelector('.tws-as-empty.is-error');
		expect(empty.textContent).toContain('Sign in to use your team library.');
		const link = empty.querySelector('a');
		expect(link?.getAttribute('href')).toBe('/login?next=%2Fscene');
		expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/api/workspaces'), expect.anything());
	});
});
