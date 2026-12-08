import { describe, expect, it, vi } from 'vitest';

import { buildColumnExtractors, extractRow, schemaUrl, requestBody, parseRecognition, MODES, SignInput, defaultMaxSeconds } from '../src/sign-input.js';

describe('buildColumnExtractors', () => {
	it('parses the worker column naming', () => {
		const ex = buildColumnExtractors(['x_face_61', 'y_left_hand_4', 'z_pose_17', 'x_right_hand_0']);
		expect(ex[0]).toEqual({ field: 'faceLandmarks', coord: 'x', idx: 61 });
		expect(ex[1]).toEqual({ field: 'leftHandLandmarks', coord: 'y', idx: 4 });
		expect(ex[2]).toEqual({ field: 'poseLandmarks', coord: 'z', idx: 17 });
		expect(ex[3]).toEqual({ field: 'rightHandLandmarks', coord: 'x', idx: 0 });
	});

	it('rejects unknown columns', () => {
		expect(() => buildColumnExtractors(['x_torso_3'])).toThrow();
	});

	it('parses the real 390-column schema', async () => {
		const { readFileSync } = await import('node:fs');
		const args = JSON.parse(
			readFileSync('workers/model-asl-recognition/inference_args.json', 'utf8'),
		);
		const ex = buildColumnExtractors(args.selected_columns);
		expect(ex).toHaveLength(390);
	});
});

describe('extractRow', () => {
	const ex = buildColumnExtractors(['x_pose_0', 'y_left_hand_2', 'z_face_1']);

	it('reads coordinates and nulls missing groups', () => {
		const result = {
			poseLandmarks: [[{ x: 0.5, y: 0.2, z: -0.1 }]],
			faceLandmarks: [[{ x: 0, y: 0, z: 0 }, { x: 0.1, y: 0.2, z: 0.3 }]],
			// no hands detected
		};
		expect(extractRow(result, ex)).toEqual([0.5, null, 0.3]);
	});

	it('nulls everything on an empty result', () => {
		expect(extractRow({}, ex)).toEqual([null, null, null]);
		expect(extractRow(null, ex)).toEqual([null, null, null]);
	});
});

describe('recognition modes', () => {
	it('keeps the fingerspelling request exactly as it was', () => {
		expect(schemaUrl('/api/asl-recognition', 'fingerspelling')).toBe('/api/asl-recognition');
		expect(requestBody([[1]], 'fingerspelling')).toEqual({ frames: [[1]] });
	});
	it('addresses the word-level route in signs mode', () => {
		expect(schemaUrl('/api/asl-recognition', 'signs')).toBe('/api/asl-recognition?mode=signs');
		expect(requestBody([[1]], 'signs')).toEqual({ mode: 'signs', frames: [[1]] });
		expect(MODES).toEqual(['fingerspelling', 'signs']);
	});
	it('parses a ranked signs response with the best guess as text', () => {
		const r = parseRecognition({ signs: [{ sign: 'hello', probability: 0.8 }, { sign: 'yes', probability: 0.1 }], confidence: 0.8, ms: 9 }, 'signs');
		expect(r).toMatchObject({ mode: 'signs', text: 'hello', confidence: 0.8, cleaned: false, ms: 9 });
		expect(r.signs).toHaveLength(2);
	});
	it('parses an empty signs response without throwing', () => {
		expect(parseRecognition({}, 'signs')).toMatchObject({ text: '', signs: [], confidence: null });
	});
	it('parses a fingerspelling response unchanged', () => {
		expect(parseRecognition({ text: 'hi', raw: 'h i', confidence: 0.7, cleaned: true }, 'fingerspelling')).toEqual({
			mode: 'fingerspelling', text: 'hi', raw: 'h i', confidence: 0.7, cleaned: true, ms: undefined,
		});
	});
});

describe('SignInput mode option', () => {
	it('defaults to fingerspelling with the long capture cap', () => {
		const input = new SignInput();
		expect(input.mode).toBe('fingerspelling');
		expect(input.maxSeconds).toBe(20);
	});
	it('takes signs mode with a short cap, and ignores an unknown mode', () => {
		expect(new SignInput({ mode: 'signs' }).maxSeconds).toBe(defaultMaxSeconds('signs'));
		expect(new SignInput({ mode: 'gestures' }).mode).toBe('fingerspelling');
	});
	it('switches mode between captures and re-reads that mode\'s schema', () => {
		const input = new SignInput();
		input._extractors = buildColumnExtractors(['x_face_0']);
		input.setMode('signs');
		expect(input.mode).toBe('signs');
		expect(input.maxSeconds).toBe(6);
		expect(input._extractors).toBeNull();
	});
	it('keeps a caller-chosen cap across a mode switch', () => {
		const input = new SignInput({ maxSeconds: 10 });
		input.setMode('signs');
		expect(input.maxSeconds).toBe(10);
	});
	it('refuses to switch mid-capture', () => {
		const input = new SignInput();
		input.capturing = true;
		expect(() => input.setMode('signs')).toThrow(/stop the capture/i);
	});
});

describe('SignInput stop after the capture cap', () => {
	// The frame loop's rAF handle is cancelled on stop; node has no rAF.
	globalThis.cancelAnimationFrame ??= () => {};
	it('hands the auto-stopped recognition to the caller instead of dropping it', async () => {
		const realFetch = globalThis.fetch;
		globalThis.fetch = vi.fn(async () => ({
			ok: true,
			json: async () => ({ signs: [{ sign: 'hello', probability: 0.9 }], confidence: 0.9 }),
		}));
		try {
			const input = new SignInput({ mode: 'signs' });
			input._minFrames = 1;
			input.capturing = true;
			input._frames = [[0], [0], [0]];
			const auto = input.stop(); // what the frame loop does at maxSeconds
			const user = await input.stop(); // the user then presses stop
			expect(user).toEqual(await auto);
			expect(user.frames).toBe(3);
			expect(globalThis.fetch).toHaveBeenCalledTimes(1);
		} finally {
			globalThis.fetch = realFetch;
		}
	});
	it('says which upstream error ended a recognition', async () => {
		const realFetch = globalThis.fetch;
		globalThis.fetch = vi.fn(async () => ({
			ok: false,
			status: 503,
			json: async () => ({ error: 'worker_unavailable', message: 'Sign recognition is briefly unavailable.' }),
		}));
		try {
			const input = new SignInput({ mode: 'signs' });
			input._minFrames = 1;
			input.capturing = true;
			input._frames = [[0]];
			await expect(input.stop()).rejects.toMatchObject({ code: 'worker_unavailable', status: 503 });
		} finally {
			globalThis.fetch = realFetch;
		}
	});
});
