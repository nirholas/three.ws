// <agent-3d voice-provider="grok"> speech lane (src/runtime/grok-tts.js): with
// no Grok voice on the server it speaks on the browser voice, says so through
// onLane, and stops asking the server for the rest of the session; a one-off
// failure falls back for that line only. The factory registers the lane
// without changing any other provider.

import { describe, it, expect, vi, beforeEach } from 'vitest';

let GrokTTS;
let createTTS;
beforeEach(async () => {
	globalThis.requestAnimationFrame ??= (fn) => setTimeout(() => fn(), 0);
	globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);
	({ GrokTTS } = await import('../src/runtime/grok-tts.js'));
	({ createTTS } = await import('../src/runtime/speech.js'));
});

function fallbackVoice() {
	return { spoken: [], speaking: false, onStart: null, onEnd: null, speak: vi.fn(async function (text) { this.spoken.push(text); }), cancel: vi.fn() };
}

const reply = (status, body) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('GrokTTS fallback', () => {
	it('falls back to the browser voice for the session on 503 and reports the lane once', async () => {
		const fetchMock = vi.fn().mockResolvedValue(reply(503, { error: 'grok_tts_unavailable', fallback: '/api/tts/speak' }));
		globalThis.fetch = fetchMock;
		const fallback = fallbackVoice();
		const tts = new GrokTTS({ apiOrigin: 'https://three.ws', fallback });
		const lanes = [];
		tts.onLane = (info) => lanes.push(info);

		await tts.speak('Hello world.');
		await tts.speak('Second line.');

		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(fetchMock.mock.calls[0][0]).toBe('https://three.ws/api/tts/grok');
		expect(fallback.spoken).toEqual(['Hello world.', 'Second line.']);
		expect(tts.lane).toBe('browser');
		expect(lanes[0]).toMatchObject({ lane: 'browser', reason: 'The Grok voice is not available on this server' });
		expect(tts.analyserNode).toBeNull();
	});

	it('treats a server without the route (404) as unavailable too', async () => {
		globalThis.fetch = vi.fn().mockResolvedValue(reply(404, { error: 'not_found' }));
		const fallback = fallbackVoice();
		const tts = new GrokTTS({ fallback });
		await tts.speak('Hi.');
		await tts.speak('Again.');
		expect(globalThis.fetch).toHaveBeenCalledTimes(1);
		expect(fallback.spoken).toHaveLength(2);
	});

	it('falls back for one line only on a transient failure', async () => {
		globalThis.fetch = vi.fn().mockResolvedValue(reply(502, { error: 'grok_tts_upstream', error_description: 'busy' }));
		const fallback = fallbackVoice();
		const tts = new GrokTTS({ fallback });
		await tts.speak('One.');
		await tts.speak('Two.');
		expect(globalThis.fetch).toHaveBeenCalledTimes(2);
		expect(fallback.spoken).toEqual(['One.', 'Two.']);
	});

	it('forwards the host start and end hooks through the fallback voice', () => {
		const fallback = fallbackVoice();
		const tts = new GrokTTS({ fallback });
		const seen = [];
		tts.onStart = () => seen.push('start');
		tts.onEnd = () => seen.push('end');
		fallback.onStart();
		fallback.onEnd();
		expect(seen).toEqual(['start', 'end']);
	});
});

describe('createTTS', () => {
	it('builds the Grok lane with a browser voice behind it, and leaves the other lanes alone', () => {
		const grok = createTTS({ provider: 'grok', voiceId: 'Ara', apiOrigin: 'https://three.ws' });
		expect(grok).toBeInstanceOf(GrokTTS);
		expect(grok.voiceId).toBe('Ara');
		expect(grok.endpoint).toBe('https://three.ws/api/tts/grok');
		expect(grok.fallback.constructor.name).toBe('BrowserTTS');
		expect(createTTS({ provider: 'browser' }).constructor.name).toBe('BrowserTTS');
		expect(createTTS({ provider: 'none' })).toBeNull();
	});
});
