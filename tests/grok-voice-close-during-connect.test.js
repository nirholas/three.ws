/**
 * Ending a Grok Voice session while it is still connecting must leave nothing
 * behind (found by review, 2026-12-19). connect() used to carry on after
 * close(): a fresh AudioContext, a new socket and a live microphone, owned by a
 * session the page had already dropped, so Grok kept listening and billing
 * with no End button left to stop it. MicCapture had the same hole: a stream
 * granted after dispose() kept the microphone on.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};

const { GrokRealtime } = await import('../src/voice/grok-realtime.js');
const { MicCapture } = await import('../src/voice/mic-capture.js');

class FakeWS {
	static all = [];
	static autoOpen = true;
	constructor() {
		this.readyState = 0;
		this.closed = false;
		FakeWS.all.push(this);
		if (FakeWS.autoOpen) queueMicrotask(() => this.open());
	}
	open() {
		if (this.closed) return;
		this.readyState = 1;
		this.onopen?.();
	}
	send() {}
	close() {
		this.closed = true;
		this.readyState = 3;
	}
}

function gate() {
	let open;
	const p = new Promise((r) => (open = r));
	return { p, open };
}

function fakeCtx() {
	const node = (extra = {}) => ({ connect: (to) => to, disconnect() {}, ...extra });
	return {
		currentTime: 0,
		outputLatency: 0,
		baseLatency: 0,
		state: 'running',
		destination: node(),
		createGain: () => node({ gain: { value: 1 } }),
		createDelay: () => node({ delayTime: { value: 0 } }),
		createAnalyser: () => node({ frequencyBinCount: 128, getByteFrequencyData: (b) => b.fill(0) }),
		createBuffer: (ch, len, rate) => ({ duration: len / rate, copyToChannel() {} }),
		createBufferSource: () => node({ start() {}, stop() {} }),
		resume: async () => {},
		close: async () => {},
	};
}

const session = () => ({ client_secret: 's', expires_at: Math.floor(Date.now() / 1000) + 300, ws_url: 'wss://api.x.ai/v1/realtime', model: 'grok-voice-latest', session: {} });

function make({ mintGate = null, micGate = null } = {}) {
	const mics = [];
	class GatedMic {
		constructor() {
			this.sampleRate = 48000;
			this.disposed = false;
			mics.push(this);
		}
		async start() {
			if (micGate) await micGate.p;
		}
		getLevel() {
			return 0;
		}
		dispose() {
			this.disposed = true;
		}
	}
	const fetchImpl = vi.fn(async () => {
		if (mintGate) await mintGate.p;
		return new Response(JSON.stringify(session()), { status: 200 });
	});
	const g = new GrokRealtime({ sessionUrl: '/s', ctx: fakeCtx(), fetchImpl, WebSocketImpl: FakeWS, MicImpl: GatedMic, mouth: null, now: () => 0 });
	const errors = [];
	g.addEventListener('error', (e) => errors.push(e.detail));
	return { g, mics, errors };
}

beforeEach(() => {
	FakeWS.all = [];
	FakeWS.autoOpen = true;
});

describe('GrokRealtime.close() while connecting', () => {
	it('opens no socket and no microphone when closed while the session is being minted', async () => {
		const mintGate = gate();
		const { g, mics, errors } = make({ mintGate });
		const done = g.connect().then(() => 'resolved', (e) => e.code);
		g.close();
		mintGate.open();
		expect(await done).toBe('closed');
		expect(FakeWS.all).toHaveLength(0);
		expect(mics).toHaveLength(0);
		expect(errors).toEqual([]);
		expect(g.state).toBe('closed');
	});

	it('settles instead of hanging when closed while the socket opens', async () => {
		FakeWS.autoOpen = false;
		const { g, mics } = make();
		const done = g.connect().then(() => 'resolved', (e) => e.code);
		// Let the mint resolve and the socket be created, then hang up before onopen.
		await vi.waitFor(() => expect(FakeWS.all).toHaveLength(1));
		g.close();
		expect(await done).toBe('closed');
		expect(FakeWS.all[0].closed).toBe(true);
		expect(mics).toHaveLength(0);
	});

	it('releases a microphone that is granted after the session was closed', async () => {
		const micGate = gate();
		const { g, mics, errors } = make({ micGate });
		const done = g.connect().then(() => 'resolved', (e) => e.code);
		await vi.waitFor(() => expect(mics).toHaveLength(1));
		g.close();
		micGate.open();
		expect(await done).toBe('closed');
		expect(mics[0].disposed).toBe(true);
		expect(g.micStream).toBeNull();
		expect(errors).toEqual([]);
		expect(g.state).toBe('closed');
	});
});

describe('MicCapture.dispose() during the permission prompt', () => {
	it('stops a stream that arrives after dispose and opens no audio context', async () => {
		const track = { stop: vi.fn() };
		let grant;
		const contexts = [];
		globalThis.navigator ??= {};
		const prevMedia = navigator.mediaDevices;
		const prevWindow = globalThis.window;
		Object.defineProperty(navigator, 'mediaDevices', {
			configurable: true,
			value: { getUserMedia: () => new Promise((r) => (grant = () => r({ getTracks: () => [track] }))) },
		});
		globalThis.window = {
			AudioContext: class {
				constructor() {
					contexts.push(this);
				}
			},
		};
		try {
			const mic = new MicCapture({});
			const started = mic.start().then(() => 'started', (e) => e.code);
			mic.dispose();
			grant();
			expect(await started).toBe('aborted');
			expect(track.stop).toHaveBeenCalled();
			expect(contexts).toHaveLength(0);
		} finally {
			Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: prevMedia });
			globalThis.window = prevWindow;
		}
	});
});
