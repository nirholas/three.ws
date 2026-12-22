// Tests for the "Browse" agent picker on the /club walk-in: the modal has to
// open on top of the full-screen walk-in canvas, and only offer agents that
// have an avatar the visitor can actually wear.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AgentPicker } from '../src/agent-picker.js';

const read = (p) => readFileSync(resolve(__dirname, '..', p), 'utf8');
const clubHtml = read('pages/club.html');
const pickerCss = read('src/agent-picker.css');

function declaredZ(css, selector) {
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const block = css.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
	return block.match(/z-index:\s*([^;]+);/)?.[1].trim();
}

// The overlay's z-index on /club, following a var() to the page's own value.
function overlayZOnClub() {
	const raw = declaredZ(pickerCss, '.apk-overlay');
	const viaVar = raw.match(/^var\((--[\w-]+)\s*,\s*(\d+)\)$/);
	if (!viaVar) return Number(raw);
	const set = clubHtml.match(new RegExp(`${viaVar[1]}:\\s*(\\d+)\\s*;`));
	return Number(set ? set[1] : viaVar[2]);
}

describe('/club agent picker layering', () => {
	it.each(['.club-door-canvas', '.club-loader', '.club-hud-stack'])(
		'opens above %s',
		(selector) => {
			const layer = Number(declaredZ(clubHtml, selector));
			expect(layer).toBeGreaterThan(0);
			expect(overlayZOnClub()).toBeGreaterThan(layer);
		},
	);
});

describe('AgentPicker avatarOnly', () => {
	afterEach(() => vi.unstubAllGlobals());

	async function requestedUrl(opts) {
		const fetchMock = vi.fn(async () => ({ ok: false, status: 503 }));
		vi.stubGlobal('fetch', fetchMock);
		vi.stubGlobal('document', { createElement: () => ({}) });
		const picker = new AgentPicker(opts);
		picker._els = { grid: { innerHTML: '', appendChild() {} } };
		await picker._loadPage();
		return new URL(fetchMock.mock.calls[0][0], 'https://example.test');
	}

	it('asks the API only for agents with a wearable avatar', async () => {
		expect((await requestedUrl({ avatarOnly: true })).searchParams.get('avatar')).toBe('1');
	});

	it('lists every agent by default', async () => {
		expect((await requestedUrl({})).searchParams.has('avatar')).toBe(false);
	});

	it('is switched on for the club walk-in', () => {
		const call = read('src/club-entrance.js').match(/await openAgentPicker\(\{([\s\S]*?)\}\)/)?.[1];
		expect(call).toMatch(/avatarOnly:\s*true/);
	});
});
