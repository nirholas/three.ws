// @vitest-environment jsdom
// The /app share popover builds a link to the model on stage. Opening it must
// not crash, and the house default avatar must not be baked into the link
// (every visitor already gets it), while a user's own model must be.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../src/account.js', () => ({
	getMe: vi.fn(async () => null),
	readAuthHint: vi.fn(() => null),
	saveRemoteGlbToAccount: vi.fn(),
}));

const errors = [];
const onError = (e) => errors.push(e.error || e.message);

beforeAll(async () => {
	window.addEventListener('error', onError);
	document.body.innerHTML = `
		<button id="nxt-share-btn" aria-expanded="false">Share</button>
		<div id="nxt-share-popover" hidden>
			<button id="nxt-share-close">Close</button>
			<input id="nxt-share-url" />
			<textarea id="nxt-share-embed"></textarea>
		</div>`;
	window.history.replaceState({}, '', '/app');
	await import('../src/app-next-overlay.js');
	document.dispatchEvent(new Event('DOMContentLoaded'));
});

afterAll(() => window.removeEventListener('error', onError));

function openShare() {
	const pop = document.getElementById('nxt-share-popover');
	if (!pop.hidden) document.getElementById('nxt-share-close').click();
	document.getElementById('nxt-share-btn').click();
	return document.getElementById('nxt-share-url').value;
}

describe('/app share popover', () => {
	it('leaves the house default avatar out of the share link', async () => {
		const { DEFAULT_STAGE_AVATAR_URL } = await import('../src/default-stage-avatar.js');
		window.VIEWER = { app: { _currentModelUrl: DEFAULT_STAGE_AVATAR_URL } };
		const url = openShare();
		expect(errors).toEqual([]);
		expect(url).toBe(`${location.origin}/app`);
	});

	it("puts the visitor's own model in the share link", () => {
		window.VIEWER = { app: { _currentModelUrl: 'https://three.ws/cdn/my-model.glb' } };
		const url = openShare();
		expect(errors).toEqual([]);
		expect(url).toBe(`${location.origin}/app?model=${encodeURIComponent('https://three.ws/cdn/my-model.glb')}`);
	});
});
