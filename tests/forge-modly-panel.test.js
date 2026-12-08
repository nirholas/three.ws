// @vitest-environment jsdom
// The /forge "Use your GPU" panel (src/forge-modly.js createModlyPanel) driven
// through the real transport in src/modly-local.js, with only fetch stubbed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createModlyPanel } from '../src/forge-modly.js';

function mountPanel() {
	document.body.innerHTML = `
		<section id="modly-panel" data-state="idle">
			<button type="button" id="modly-connect"><span id="modly-connect-label">Connect</span></button>
			<button type="button" id="modly-disconnect" hidden>Disconnect</button>
			<p id="modly-status" role="status"></p>
			<input id="modly-origin" /><button type="button" id="modly-origin-save">Save</button>
			<p id="modly-origin-msg"></p>
		</section>`;
	const states = [];
	const panel = createModlyPanel({ root: document.getElementById('modly-panel'), onChange: (s) => states.push(s.status) });
	return { panel, states, status: () => document.getElementById('modly-status').textContent };
}

beforeEach(() => {
	vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Firefox/140.0' });
});

afterEach(() => {
	vi.unstubAllGlobals();
	document.body.innerHTML = '';
});

describe('createModlyPanel when nothing usable is on the port', () => {
	it('tells the person to install Modly when nothing is listening', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
		const { panel, states, status } = mountPanel();
		await panel.connect();
		expect(states).toEqual(['probing', 'not-running']);
		expect(status()).toMatch(/Modly isn't running/);
		expect(document.getElementById('modly-connect-label').textContent).toBe('Retry');
	});

	it('names the local app that holds the port and refuses web pages instead of claiming nothing runs', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url, init) => {
				if (init?.mode === 'no-cors' && String(url).startsWith('http://127.0.0.1:8765')) return { type: 'opaque', ok: false, status: 0 };
				throw new TypeError('Failed to fetch');
			}),
		);
		const { panel, status } = mountPanel();
		await panel.connect();
		expect(panel.state).toMatchObject({ status: 'not-running', reason: 'refused' });
		expect(status()).not.toMatch(/Modly isn't running/);
		expect(status()).toMatch(/127\.0\.0\.1:8765/);
		expect(status()).toMatch(/Forge for desktop/);
		const link = document.querySelector('#modly-status a[href="/forge-desktop"]');
		expect(link).not.toBeNull();
		expect(panel.readyModels()).toEqual([]);
	});
});
