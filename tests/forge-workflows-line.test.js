// When the shared image step is saturated, /api/forge answers a text request
// with a place in line (429 forge_queued) instead of a job. The main Forge page
// keeps that place (src/forge-line-wait.js) and resubmits the moment it is the
// person's turn. A workflow's Generate step must do the same: treating the
// place in line as a refusal gave up on a generation that would have started
// within seconds (seen live on 2026-12-07: "You're next", eta 24s, abandoned).

import { describe, it, expect } from 'vitest';
import { submitHoldingPlace } from '../src/forge-workflows/line.js';

const queued = (over = {}) => ({
	res: { status: 429, ok: false },
	data: { error: 'forge_queued', limit: 'provider_busy', queued: true, position: 1, ahead: 0, depth: 1, eta_seconds: 24, interval_seconds: 24, retry_after: 15, check_again_seconds: 15, ...over },
});
const started = { res: { status: 202, ok: true }, data: { job_id: 'job_1', status: 'queued' } };

function harness({ submits, checkIns = [] }) {
	const calls = { submit: 0, checkIn: 0, leave: 0, slept: [], labels: [] };
	return {
		calls,
		submit: async () => submits[calls.submit++],
		checkIn: async () => {
			const next = checkIns[calls.checkIn++];
			if (next instanceof Error) throw next;
			return next;
		},
		leave: () => {
			calls.leave += 1;
		},
		sleep: async (ms) => {
			calls.slept.push(ms);
		},
		progress: (p) => calls.labels.push(p.label),
	};
}

describe('a Generate step that is given a place in line keeps it', () => {
	it('checks in as often as the server asks and resubmits on its turn', async () => {
		const h = harness({ submits: [queued(), started], checkIns: [{ body: { in_line: true, your_turn: true } }] });
		const out = await submitHoldingPlace({ ...h, signal: new AbortController().signal });
		expect(out).toBe(started);
		expect(h.calls.submit).toBe(2);
		expect(h.calls.checkIn).toBe(1);
		expect(h.calls.slept[0]).toBe(15000);
		expect(h.calls.leave).toBe(0);
	});

	it('shows the position and the server wait on the card, never a refusal', async () => {
		const h = harness({
			submits: [queued({ position: 3, ahead: 2, eta_seconds: 70 }), started],
			checkIns: [{ body: { in_line: true, your_turn: false, position: 2, ahead: 1, eta_seconds: 40, check_again_seconds: 10 } }, { body: { in_line: true, your_turn: true } }],
		});
		await submitHoldingPlace({ ...h, signal: new AbortController().signal });
		expect(h.calls.labels[0]).toBe("You're number 3 in line. Starts in about a minute.");
		expect(h.calls.labels[1]).toBe("You're number 2 in line. Starts in about 40 seconds.");
		expect(h.calls.slept).toEqual([15000, 10000]);
		expect(h.calls.labels.join(' ')).not.toMatch(/busy|retry/i);
	});

	it('rejoins when the place lapsed, and stops rejoining after three lapses', async () => {
		const lapsed = { body: { in_line: false } };
		const h = harness({ submits: [queued(), started], checkIns: [lapsed] });
		expect(await submitHoldingPlace({ ...h, signal: new AbortController().signal })).toBe(started);

		const h2 = harness({ submits: [queued(), queued(), queued(), queued()], checkIns: [lapsed, lapsed, lapsed, lapsed] });
		await expect(submitHoldingPlace({ ...h2, signal: new AbortController().signal })).rejects.toMatchObject({ code: 'line_lapsed' });
		expect(h2.calls.submit).toBe(4);
	});

	it('hands the place to the next person when the run is cancelled', async () => {
		const ac = new AbortController();
		const h = harness({ submits: [queued()] });
		h.sleep = async () => {
			ac.abort();
		};
		await expect(submitHoldingPlace({ ...h, signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' });
		expect(h.calls.leave).toBe(1);
	});

	it('passes every other answer straight back, including a full line', async () => {
		const full = { res: { status: 503, ok: false }, data: { error: 'forge_full', retry_after: 60 } };
		for (const answer of [started, full, { res: { status: 429, ok: false }, data: { error: 'rate_limited', retry_after: 30 } }]) {
			const h = harness({ submits: [answer] });
			expect(await submitHoldingPlace({ ...h, signal: new AbortController().signal })).toBe(answer);
			expect(h.calls.checkIn).toBe(0);
		}
	});
});
