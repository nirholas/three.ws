// @vitest-environment jsdom
//
// Every Forge failure names one next step that can work (src/forge-recovery.js).
// "Try again" used to be the main button for every error on /forge and
// /forge-studio, including the ones where the same request can only be refused.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRecoveryAction, emptyStageLabel, jobFromRecord, recoveryFor } from '../src/forge-recovery.js';
import { forgeErrorFromResponse, forgeJobFailedError } from '../src/forge-errors.js';
import { stillBeingMadeError } from '../src/forge-inflight.js';
import { regionRestrictedError } from '../src/forge-region.js';

const read = (p) => readFileSync(resolve(import.meta.dirname, '..', p), 'utf8');
const refused = (status, error, extra) => forgeErrorFromResponse(status, { error, ...extra });

describe('recoveryFor', () => {
	it.each([
		['a failed job', forgeJobFailedError('', 'generation_failed')],
		['a fault on our side', refused(500, 'internal_error')],
		['a dropped connection', new TypeError('Failed to fetch')],
		['a key to fix in the field the page just opened', refused(400, 'needs_key')],
		['a job that is still running', stillBeingMadeError()],
	])('retries %s', (_, err) => {
		expect(recoveryFor(err)).toBe('retry');
	});

	it('checks on a job that is still running even after a reload', () => {
		expect(recoveryFor(stillBeingMadeError(), { canRetry: false })).toBe('retry');
	});

	it.each([
		['content_refused', 'edit'],
		['image_not_usable', 'edit'],
		['lane_offline', 'engine'],
		['insufficient_credits', 'engine'],
		['no_engine_in_region', 'back'],
	])('%s: %s, because the same request cannot succeed', (code, kind) => {
		expect(recoveryFor(refused(422, code))).toBe(kind);
	});

	it('sends a region block to the engine picker, under its own title', () => {
		const err = regionRestrictedError({ error: 'region_restricted', backend: 'hunyuan3d' });
		expect(recoveryFor(err)).toBe('engine');
		expect(err.title).toBe('Not available in your region');
	});

	it('does not offer a retry when there is nothing to retry', () => {
		expect(recoveryFor(null, { canRetry: false })).toBe('back');
	});
});

describe('jobFromRecord', () => {
	it('rebuilds a job after a reload, without its single-use payment', () => {
		const body = { prompt: 'a brass owl', tier: 'draft', backend: 'nvidia', path: 'image', seed: 7, payment_id: 'p', ref_id: 'r' };
		expect(jobFromRecord({ body })).toEqual({ prompt: 'a brass owl', imageUrls: [], seed: 7 });
		expect(jobFromRecord({ body: { image_urls: ['https://x/y.png'] } })).toEqual({ prompt: '', imageUrls: ['https://x/y.png'] });
	});

	it('has nothing to rebuild from a drawing, an old record or an empty one', () => {
		expect(jobFromRecord({ body: { path: 'sketch', image_urls: ['https://x/y.png'] } })).toBeNull();
		expect(jobFromRecord({ jobId: 'j', body: null })).toBeNull();
		expect(jobFromRecord(null)).toBeNull();
	});
});

describe('the panel button', () => {
	let retry;
	let lanes;
	let handlers;
	let recovery;
	const primaries = () => [...document.querySelectorAll('.btn--primary')].map((b) => b.textContent);

	beforeEach(() => {
		document.body.innerHTML = `<div id="offer" hidden><a class="btn btn--primary">Local</a></div>
			<div id="lanes"><button class="btn btn-ghost">Try on X (free)</button></div>
			<button class="btn btn--primary" id="retry" data-i18n="forge.try_again">Try again</button>`;
		retry = document.getElementById('retry');
		lanes = document.getElementById('lanes');
		handlers = { onEdit: vi.fn(), onEngine: vi.fn(), onReload: vi.fn() };
		recovery = createRecoveryAction({ retry, lanes, primaryClass: 'btn--primary', secondaryClass: 'btn--ghost', ...handlers });
	});

	it('names the step for the input in use, does it, and turns back into Try again', () => {
		recovery.show('edit', 'image');
		expect(retry.textContent).toBe('Change the photo');
		// The page translator re-reads this on a language switch.
		expect(retry.dataset.i18n).toBe('forge.ui.recover_photo');
		expect(recovery.perform()).toBe(true);
		expect(handlers.onEdit).toHaveBeenCalledOnce();

		recovery.reset();
		expect(retry.textContent).toBe('Try again');
		expect(retry.dataset.i18n).toBe('forge.try_again');
		expect(recovery.perform()).toBe(false);
	});

	it('routes engine and reload to their own handlers', () => {
		recovery.show('engine', 'text');
		recovery.perform();
		recovery.show('reload', 'text');
		recovery.perform();
		expect(handlers.onEngine).toHaveBeenCalledOnce();
		expect(handlers.onReload).toHaveBeenCalledOnce();
	});

	it('keeps exactly one primary button', () => {
		const engine = lanes.querySelector('button');
		retry.focus();
		recovery.lead(engine);
		expect(primaries()).toEqual(['Local', 'Try on X (free)']); // Local is still hidden
		expect(document.activeElement).toBe(engine);

		// The offer to build on this computer outranks everything once it shows.
		const host = document.getElementById('offer');
		recovery.yieldTo(host);
		expect(primaries()).toContain('Try on X (free)');
		host.hidden = false;
		recovery.yieldTo(host);
		expect(primaries()).toEqual(['Local']);

		recovery.reset();
		expect(retry.classList.contains('btn--primary')).toBe(true);
	});
});

describe('the empty stage', () => {
	it('asks for what the open tab takes', () => {
		expect(emptyStageLabel('text').text).toBe('Enter a prompt to generate');
		expect(emptyStageLabel('image').text).toBe('Add a photo to generate');
		expect(emptyStageLabel('sketch').text).toBe('Add a drawing to generate');
	});
});

describe.each([
	['/forge', 'src/forge.js', 'pages/forge.html'],
	['/forge-studio', 'src/forge-studio/forge.js', 'pages/forge-studio.html'],
])('%s', (_, js, html) => {
	const code = read(js);

	it('Try again on a job still being made picks it back up, even after a reload', () => {
		const retryLastJob = code.match(/^function retryLastJob\(\) \{[\s\S]*?^\}/m)[0];
		// Comment lines between the check and the call are allowed.
		expect(retryLastJob).toMatch(/readInflight\(\)\)\s*\{\s*(?:\/\/[^\n]*\n\s*)*resumeInflight\(\)/);
	});

	it('asks the recovery step before replaying the job', () => {
		expect(code).toContain('if (recovery.perform()) return;');
		expect(code).toMatch(/recovery\.show\(/);
	});

	it('says what is wrong when no engine is set up, and keeps setup notes folded', () => {
		const doc = new DOMParser().parseFromString(read(html), 'text/html');
		const panel = doc.getElementById('state-unconfigured');
		const setup = panel.querySelector('details');
		expect(setup.open).toBe(false);
		expect(setup.textContent).toContain('NVIDIA_API_KEY');
		setup.remove();
		expect(panel.textContent).not.toMatch(/API_KEY|TOKEN/);
		expect(panel.querySelectorAll('a.btn, button')).toHaveLength(1);
	});
});
