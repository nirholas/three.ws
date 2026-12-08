// @vitest-environment jsdom
// A signed-out visitor saving a workflow result to their library gets the
// server's 401. The node card must offer a Sign in action that returns them
// to this page, not crash with a ReferenceError.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXECUTORS } from '../src/forge-workflows/executors.js';
import { StepError } from '../src/forge-workflows/runner.js';

afterEach(() => vi.unstubAllGlobals());

describe('forge workflow save step, signed out', () => {
	it('turns a 401 into a Sign in step error that returns to the page', async () => {
		window.history.replaceState({}, '', '/workbench?graph=abc');
		const fetchMock = vi.fn(async (url) => {
			expect(String(url)).toBe('/api/avatars/from-forge');
			return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: { 'content-type': 'application/json' } });
		});
		vi.stubGlobal('fetch', fetchMock);

		const err = await EXECUTORS.save({
			params: { name: 'Chair' },
			inputs: { mesh: { publicUrl: 'https://three.ws/cdn/chair.glb', prompt: 'a chair' } },
			signal: new AbortController().signal,
			progress() {},
		}).catch((e) => e);

		expect(err).toBeInstanceOf(StepError);
		expect(err.code).toBe('auth');
		expect(err.message).toBe('Sign in to save models to your library, then retry this step.');
		expect(err.actions).toEqual([{ label: 'Sign in', href: '/login?next=%2Fworkbench%3Fgraph%3Dabc' }]);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});
