// src/sign-guesses.js: how word-level sign guesses read to a person, when one
// is too weak to trust, what a camera failure says, and when the signs mode
// switch appears at all (only when the proxy serves the signs schema).

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
	LOW_CONFIDENCE,
	SIGN_ATTRIBUTION,
	_resetProbes,
	describeCaptureError,
	displaySign,
	insertText,
	isLowConfidence,
	probeSignsMode,
	topGuesses,
} from '../src/sign-guesses.js';

describe('displaySign / insertText', () => {
	it('reads run-together PopSign glosses as words', () => {
		expect(displaySign('thankyou')).toBe('thank you');
		expect(displaySign('callonphone')).toBe('call on phone');
		expect(displaySign('hesheit')).toBe('he / she / it');
		expect(displaySign('TV')).toBe('TV');
	});
	it('passes plain words through unchanged', () => {
		expect(displaySign('hello')).toBe('hello');
		expect(displaySign(undefined)).toBe('');
	});
	it('inserts the first reading of a combined gloss', () => {
		expect(insertText('minemy')).toBe('mine');
		expect(insertText('weus')).toBe('we');
		expect(insertText('icecream')).toBe('ice cream');
	});
});

describe('topGuesses', () => {
	const signs = [
		{ sign: 'yes', probability: 0.05 },
		{ sign: 'hello', probability: 0.81 },
		{ sign: 'thankyou', probability: 0.1 },
		{ sign: 'bye', probability: 0.03 },
		{ sign: 'no', probability: 0.01 },
	];
	it('ranks by probability and keeps the top three', () => {
		const g = topGuesses(signs);
		expect(g.map((x) => x.sign)).toEqual(['hello', 'thankyou', 'yes']);
		expect(g[0]).toMatchObject({ label: 'hello', text: 'hello', percent: 81 });
		expect(g[1]).toMatchObject({ label: 'thank you', percent: 10 });
	});
	it('handles an empty or malformed response', () => {
		expect(topGuesses(undefined)).toEqual([]);
		expect(topGuesses([{ sign: 'x' }, null, { sign: 'ok', probability: 0.5 }])).toHaveLength(1);
	});
	it('clamps the percent to 0..100', () => {
		expect(topGuesses([{ sign: 'a', probability: 1.2 }])[0].percent).toBe(100);
	});
});

describe('isLowConfidence', () => {
	it('flags weak and missing confidence', () => {
		expect(isLowConfidence(LOW_CONFIDENCE - 0.01)).toBe(true);
		expect(isLowConfidence(null)).toBe(true);
		expect(isLowConfidence(0.9)).toBe(false);
	});
});

describe('describeCaptureError', () => {
	it('tells a user who blocked the camera how to allow it', () => {
		const r = describeCaptureError(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }));
		expect(r.kind).toBe('denied');
		expect(r.message).toMatch(/allow the camera/i);
	});
	it('separates a missing camera from one in use', () => {
		expect(describeCaptureError({ name: 'NotFoundError' }).kind).toBe('no-camera');
		expect(describeCaptureError({ name: 'NotReadableError' }).kind).toBe('busy');
	});
	it('never shows a visitor the operator setup message', () => {
		const r = describeCaptureError(
			Object.assign(new Error('Set GCP_ASL_RECOGNITION_URL on the API service.'), { code: 'unconfigured', status: 503 }),
		);
		expect(r.kind).toBe('offline');
		expect(r.message).not.toMatch(/GCP_|API service/);
	});
	it('asks for a retry while the worker is waking', () => {
		expect(describeCaptureError({ code: 'worker_unavailable', status: 503 }).message).toMatch(/30 seconds/);
	});
	it('keeps a server message for anything else', () => {
		expect(describeCaptureError(new Error('Sign recognition is briefly unavailable.')).message).toBe(
			'Sign recognition is briefly unavailable.',
		);
	});
});

describe('probeSignsMode', () => {
	beforeEach(() => _resetProbes());
	const ok = (body) => ({ ok: true, json: async () => body });

	it('is true only when the signs schema is served', async () => {
		const f = vi.fn(async () => ok({ columns: ['x_face_0'], labels: ['hello'] }));
		expect(await probeSignsMode('/api/asl-recognition', f)).toBe(true);
		expect(f.mock.calls[0][0]).toBe('/api/asl-recognition?mode=signs');
	});
	it('is false while the worker has no word model (503)', async () => {
		const f = vi.fn(async () => ({ ok: false, status: 503, json: async () => ({ error: 'signs_unavailable' }) }));
		expect(await probeSignsMode('/api/asl-recognition', f)).toBe(false);
	});
	it('is false when the schema reports no word labels', async () => {
		const f = vi.fn(async () => ok({ columns: ['x_face_0'], labels: 0 }));
		expect(await probeSignsMode('/api/asl-recognition', f)).toBe(false);
	});
	it('accepts the worker\'s label count', async () => {
		const f = vi.fn(async () => ok({ columns: ['x_face_0'], labels: 250 }));
		expect(await probeSignsMode('/api/asl-recognition', f)).toBe(true);
	});
	it('asks once per page', async () => {
		const f = vi.fn(async () => ok({ columns: ['x'], labels: 250 }));
		await probeSignsMode('/a', f);
		await probeSignsMode('/a', f);
		expect(f).toHaveBeenCalledTimes(1);
	});
	it('retries after a network failure instead of caching it', async () => {
		const f = vi.fn().mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(ok({ columns: ['x'], labels: 250 }));
		expect(await probeSignsMode('/b', f)).toBe(false);
		expect(await probeSignsMode('/b', f)).toBe(true);
	});
});

describe('attribution', () => {
	it('credits PopSign ASL and its licence', () => {
		expect(SIGN_ATTRIBUTION).toMatch(/PopSign ASL v1\.0/);
		expect(SIGN_ATTRIBUTION).toMatch(/CC BY 4\.0/);
	});
});
