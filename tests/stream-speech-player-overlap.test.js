/**
 * StreamSpeechPlayer keeps a sentence's late Audio2Face frames when the next
 * sentence is already streaming.
 *
 * Order 866 starts sentence N+1's stream as soon as sentence N's audio is
 * complete (its `audio_end` event) instead of waiting for N's last A2F frame.
 * N's tail frames can then arrive after N+1's first frames. The player used to
 * append frames only in time order and dropped anything earlier than the last
 * frame it held, so N's mouth would freeze for the rest of the sentence. Late
 * frames must land at their own time, with the rest frames between sentences
 * still in place.
 */
import { describe, it, expect, beforeAll } from 'vitest';

function fakeCtx() {
	const node = () => ({ connect: (to) => to, disconnect() {} });
	return {
		currentTime: 0,
		outputLatency: 0,
		baseLatency: 0,
		destination: node(),
		createGain: () => ({ ...node(), gain: { value: 1 } }),
		createAnalyser: () => ({
			...node(),
			frequencyBinCount: 128,
			getByteFrequencyData(b) {
				b.fill(0);
			},
		}),
		createDelay: () => ({ ...node(), delayTime: { value: 0 } }),
		createBuffer: (ch, len, rate) => ({ duration: len / rate, copyToChannel() {} }),
		createBufferSource: () => ({ ...node(), start() {}, stop() {} }),
	};
}

// One second of s16le silence at 16 kHz, base64.
const SECOND = Buffer.alloc(16000 * 2).toString('base64');

let StreamSpeechPlayer;
beforeAll(async () => {
	globalThis.requestAnimationFrame ??= () => 1;
	globalThis.cancelAnimationFrame ??= () => {};
	({ StreamSpeechPlayer } = await import('../src/voice/stream-speech-player.js'));
});

function player() {
	let track = null;
	const a2f = {
		reset() {},
		setTrack(t) {
			track = t;
		},
		setEmotionTrack() {},
	};
	const p = new StreamSpeechPlayer({ ctx: fakeCtx(), a2f, mouth: { setMouthShape() {} } });
	return { p, frames: () => track.frames };
}

const frame = (t, w = 0.5) => ({ t, w: [w] });

describe('overlapped sentences', () => {
	it('keeps sentence 0 frames that arrive after sentence 1 frames', () => {
		const { p, frames } = player();
		for (const i of [0, 1]) {
			p.line(i, 'meta', { sampleRateHz: 16000 });
			p.line(i, 'audio', { seq: 0, pcm: SECOND });
		}
		p.line(0, 'header', { blendShapeNames: ['JawOpen'], fps: 30 });
		p.line(0, 'frames', { frames: [frame(0), frame(0.1)] });
		// Sentence 1 starts animating before sentence 0's tail has arrived.
		p.line(1, 'frames', { frames: [frame(0.0, 0.7), frame(0.1, 0.7)] });
		p.line(0, 'frames', { frames: [frame(0.5, 0.9), frame(0.9, 0.9)] });

		const ts = frames().map((f) => +f.t.toFixed(3));
		const sorted = [...ts].sort((a, b) => a - b);
		expect(ts).toEqual(sorted);
		const s0 = frames()[0].t; // nothing earlier than the start rest frame
		expect(s0).toBe(0);
		const t0 = frames().find((f) => f.w[0] === 0.9);
		expect(t0).toBeTruthy();
		// Sentence 0's late frame keeps its own place in sentence 0's audio,
		// before sentence 1 begins one second later.
		const late = frames().filter((f) => f.w[0] === 0.9).map((f) => f.t);
		const firstOfOne = frames().find((f) => f.w[0] === 0.7).t;
		expect(late.every((t) => t < firstOfOne)).toBe(true);
		expect(firstOfOne - late.at(-1)).toBeGreaterThan(0.05);
	});

	it('still appends in order when nothing overlaps', () => {
		const { p, frames } = player();
		p.line(0, 'meta', { sampleRateHz: 16000 });
		p.line(0, 'audio', { seq: 0, pcm: SECOND });
		p.line(0, 'header', { blendShapeNames: ['JawOpen'], fps: 30 });
		p.line(0, 'frames', { frames: [frame(0), frame(0.1), frame(0.2)] });
		const len = frames().length;
		p.line(0, 'frames', { frames: [frame(0.3)] });
		expect(frames()).toHaveLength(len + 1);
	});
});
