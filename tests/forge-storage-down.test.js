// @vitest-environment jsdom
//
// The "storage is down" panel on /forge and /forge-studio. A build in the
// browser needs no storage, so that offer leads the panel, and it has to still
// be there when the wait on Try again runs out.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createLocalOffer } from '../src/forge-local-offer.js';
import { createRecoveryAction } from '../src/forge-recovery.js';

const read = (rel) => readFileSync(path.resolve(import.meta.dirname, '..', rel), 'utf8');

// Both page scripts boot a whole page on import, so the two functions under
// test are taken from the source and run against the real modules.
function functionSource(source, name) {
	const start = source.search(new RegExp(`^function ${name}\\(`, 'm'));
	expect(start, name).toBeGreaterThan(-1);
	return source.slice(start, source.indexOf('\n}\n', start) + 3);
}

function mountPanel(file, classes) {
	document.body.innerHTML = `<div id="panel">
		<h2 id="title"></h2><p id="message"></p>
		<div id="offer" hidden><a class="btn" href="/forge-local">Build here</a><p class="local-offer__note"></p></div>
		<div id="lanes"></div><button class="btn" id="retry">Try again</button>
	</div>`;
	const byId = (id) => document.getElementById(id);
	const host = byId('offer');
	const retry = byId('retry');
	const lanes = byId('lanes');
	const scope = {
		els: { retry, errorLanes: lanes, errorTitle: byId('title'), errorMessage: byId('message'), viewer: document.createElement('div') },
		localOffer: createLocalOffer({ host, retry, ...classes, readStatus: async () => null }),
		recovery: createRecoveryAction({ retry, lanes, ...classes }),
		throttlePanel: { stop() {} },
		timeline: { fail() {} },
		stopElapsed() {},
		showState() {},
		revealStage() {},
		announceForgeError() {},
		ft: (key, text) => text,
		formatSeconds: String,
		lastShownGlb: null,
		SCROLL_BEHAVIOR: 'auto',
	};
	const source = read(file);
	const showStorageDown = new Function(
		...Object.keys(scope),
		`let rateLimitTimer = null, storageDownTimer = null;
		${functionSource(source, 'stopRateLimitCountdown')}
		${functionSource(source, 'showStorageDown')}
		return showStorageDown;`,
	)(...Object.values(scope));
	return { showStorageDown, localOffer: scope.localOffer, host, retry };
}

describe('storage down', () => {
	afterEach(() => vi.useRealTimers());

	it.each([
		['src/forge.js', { primaryClass: 'btn--primary', secondaryClass: 'btn--ghost' }],
		['src/forge-studio/forge.js', { secondaryClass: 'btn-ghost' }],
	])('%s keeps the local build leading after the wait ends', async (file, classes) => {
		vi.useFakeTimers();
		const { showStorageDown, localOffer, host, retry } = mountPanel(file, classes);
		showStorageDown({ retryAfter: 2 });
		await localOffer.consider({ code: 'storage_unavailable' });
		expect(host.hidden).toBe(false);
		expect(retry.disabled).toBe(true);

		vi.advanceTimersByTime(3000);
		expect(retry.disabled).toBe(false);
		expect(host.hidden).toBe(false);
		expect(retry.classList.contains(classes.secondaryClass)).toBe(true);
		expect(vi.getTimerCount()).toBe(0);
	});
});
