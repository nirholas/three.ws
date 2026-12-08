// The streamed digital-human line takes our own Audio2Face-3D worker when the
// hosted session fails or is skipped (api/_lib/digital-human-stream.js `rescue`).
//
// Pinned:
//   1. Hosted session fails: the whole line's 16 kHz audio goes to our worker
//      after synthesis, its track is emitted as `header` + `frames`, and the
//      browser never sees `degraded`.
//   2. Hosted lane already marked down (animate false): no hosted session is
//      opened at all, ours animates the line.
//   3. Ours fails too: `degraded` names both, exactly once.
//   4. No rescue configured: the events are what they always were.
// The stand-ins follow the real call order of the NVIDIA transports and the
// worker; the live round trip is scripts/nvidia-a2f-selfhost-eval.mjs.

import { describe, it, expect } from 'vitest';
import { streamSpeechAnimation } from '../api/_lib/digital-human-stream.js';
import { HOSTED_A2F_NAMES } from '../api/_lib/a2f-selfhost.js';

function chunk(samples, value = 1000) {
	const b = Buffer.alloc(samples * 2);
	for (let i = 0; i < samples; i++) b.writeInt16LE(value, i * 2);
	return b;
}

// Magpie stand-in: n chunks of 0.1 s at 22.05 kHz.
function fakeTts(n = 10) {
	return async ({ onChunk }) => {
		for (let i = 0; i < n; i++) {
			onChunk(chunk(2205));
			await new Promise((r) => setImmediate(r));
		}
		return { voiceName: 'Magpie-Multilingual.EN-US.Aria', sampleRateHz: 22050 };
	};
}

const failingOpen = (log) => async () => {
	log.push('hosted:open');
	throw Object.assign(new Error('NOT_FOUND'), { code: 'function_not_found' });
};

// rescueWithSelfhost stand-in: answers a hosted-shape track for the clip.
function fakeRescue(log, { ok = true } = {}) {
	return async ({ mono16k, durationSec, emotion }) => {
		log.push({ samples: mono16k.length, durationSec, emotion });
		if (!ok) return { ok: false, code: 'timeout', message: 'no answer', ms: 30000 };
		const frames = [];
		for (let i = 0; i < Math.round(durationSec * 30); i++) frames.push({ t: i / 30, w: HOSTED_A2F_NAMES.map(() => 0.25) });
		const v = [0, 0, 0, 0, 0, 0, 0.3, 0, 0, 0];
		return {
			ok: true,
			ms: 412,
			animation: {
				fps: 30,
				blendShapeNames: HOSTED_A2F_NAMES.slice(),
				frames,
				emotion: {
					names: ['amazement', 'anger', 'cheekiness', 'disgust', 'fear', 'grief', 'joy', 'outofbreath', 'pain', 'sadness'],
					frames: [{ t: 0, v }, { t: durationSec, v }],
					input: { joy: 0.5 },
					a2e: null,
					mean: { joy: 0.3 },
					peak: { joy: 0.3 },
					dominant: 'joy',
				},
			},
		};
	};
}

function collect() {
	const events = [];
	return { events, emit: (type, data) => events.push({ type, data }) };
}
const types = (events) => events.map((e) => e.type);

describe('a streamed line rescued by our own Audio2Face-3D worker', () => {
	it('animates from our worker when the hosted session cannot open, without degrading', async () => {
		const log = [];
		const calls = [];
		const { events, emit } = collect();
		const out = await streamSpeechAnimation(
			{ text: 'Hello there.', emit, rescue: fakeRescue(calls) },
			{ synthesize: fakeTts(10), openSession: failingOpen(log) },
		);
		expect(log).toEqual(['hosted:open']);
		expect(types(events)).not.toContain('degraded');
		// The whole second of speech, resampled to 16 kHz, went to our worker.
		expect(calls).toHaveLength(1);
		expect(Math.abs(calls[0].samples - 16000)).toBeLessThanOrEqual(2);
		expect(calls[0].durationSec).toBeCloseTo(1, 2);
		const header = events.find((e) => e.type === 'header').data;
		expect(header).toEqual({ blendShapeNames: HOSTED_A2F_NAMES, fps: 30, source: 'selfhost' });
		const frames = events.filter((e) => e.type === 'frames').flatMap((e) => e.data.frames);
		expect(frames).toHaveLength(30);
		// Audio was never held back for the face.
		expect(types(events).indexOf('audio')).toBeLessThan(types(events).indexOf('header'));
		expect(out.degraded).toBe(null);
		expect(out.lane).toBe('selfhost');
		expect(out.hostedFailed).toBe('function_not_found');
		expect(out.frameCount).toBe(30);
		expect(out.timings.selfhostMs).toBe(412);
		expect(out.emotion).toMatchObject({ dominant: 'joy', frameCount: 2 });
		expect(events.find((e) => e.type === 'emotion').data.frames).toHaveLength(2);
	});

	it('never opens a hosted session when the hosted lane is already marked down', async () => {
		const log = [];
		const calls = [];
		const { events, emit } = collect();
		const out = await streamSpeechAnimation(
			{ text: 'Hi.', emit, animate: false, rescue: fakeRescue(calls) },
			{ synthesize: fakeTts(4), openSession: failingOpen(log) },
		);
		expect(log).toEqual([]);
		expect(calls).toHaveLength(1);
		expect(types(events)).not.toContain('degraded');
		expect(out.lane).toBe('selfhost');
		expect(out.hostedFailed).toBe('skipped');
	});

	it('degrades once, naming both lanes, when our worker fails too', async () => {
		const { events, emit } = collect();
		const out = await streamSpeechAnimation(
			{ text: 'Hi.', emit, rescue: fakeRescue([], { ok: false }) },
			{ synthesize: fakeTts(4), openSession: failingOpen([]) },
		);
		const degraded = events.filter((e) => e.type === 'degraded');
		expect(degraded).toHaveLength(1);
		expect(degraded[0].data).toMatchObject({ stage: 'a2f', code: 'function_not_found', selfhost: 'timeout' });
		expect(types(events)).not.toContain('header');
		expect(out.degraded).toBe('function_not_found');
		expect(out.lane).toBe(null);
		expect(events.filter((e) => e.type === 'audio')).toHaveLength(4);
	});

	it('leaves a healthy hosted line alone: ours is never called', async () => {
		const calls = [];
		const { events, emit } = collect();
		const openSession = async ({ onHeader, onFrames }) => ({
			write(a) {
				onHeader(['JawOpen']);
				onFrames([{ t: a.length / 16000, w: [0.4] }]);
			},
			end() {},
			cancel() {},
			done: Promise.resolve({ functionId: 'fn-active', healedFrom: null }),
		});
		const out = await streamSpeechAnimation(
			{ text: 'Hi.', emit, rescue: fakeRescue(calls) },
			{ synthesize: fakeTts(4), openSession },
		);
		expect(calls).toHaveLength(0);
		expect(out.lane).toBe('hosted');
		expect(out.hostedFailed).toBe(null);
		expect(out.functionId).toBe('fn-active');
		expect(events.find((e) => e.type === 'header').data).toEqual({ blendShapeNames: ['JawOpen'], fps: 30 });
	});

	it('keeps the summary exactly as before when no rescue is configured', async () => {
		const { events, emit } = collect();
		const out = await streamSpeechAnimation(
			{ text: 'Hi.', emit },
			{ synthesize: fakeTts(4), openSession: failingOpen([]) },
		);
		expect(Object.keys(out).sort()).toEqual(
			['audioBytes', 'audioSeconds', 'degraded', 'emotion', 'frameCount', 'functionId', 'healedFrom', 'timings', 'voiceName'].sort(),
		);
		expect(Object.keys(out.timings).sort()).toEqual(['a2fEndMs', 'a2fFirstMs', 'totalMs', 'ttsEndMs', 'ttsFirstMs']);
		expect(events.filter((e) => e.type === 'degraded')).toHaveLength(1);
	});
});
