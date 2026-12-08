// The hourly digital human monitor: how one real turn is classified, when the
// judge alerts (and only then), and that the round trip carries the booth key
// and survives a dead stage or a hung turn without throwing.
import { describe, it, expect } from 'vitest';
import {
	classifyRun,
	judgeRun,
	inBackoff,
	runDigitalHumanCheck,
	questionAudio,
	MONITOR_THRESHOLDS,
} from '../api/_lib/digital-human-monitor.js';
import { DIGITAL_HUMAN_LLM, DIGITAL_HUMAN_PERSONA } from '../src/voice/digital-human-pipeline.js';

const healthyTurn = (over = {}) => ({
	transcript: 'what can you do',
	reply: 'I can talk.',
	timings: { asrText: 600, llmFirstToken: 1200, ttsFirstAudio: 2100, a2fFirstFrame: 2300, a2fTotal: 4000, total: 4000 },
	lanes: ['stream'],
	degraded: null,
	errors: [],
	...over,
});

const judgeSeq = (runs) => {
	let state;
	let last;
	for (const r of runs) {
		last = judgeRun(classifyRun(r), state);
		state = last.state;
	}
	return last;
};

describe('classifyRun', () => {
	it('reads a healthy streamed turn as healthy', () => {
		const c = classifyRun(healthyTurn());
		expect(c).toMatchObject({ failed: null, firstAudioMs: 2100, faceDown: false, voiceFallback: false, brainFallback: false });
	});

	it('treats an ASR failure, an all-LLM apology and a silent turn as failures', () => {
		expect(classifyRun({ timings: {}, lanes: [], errors: [{ stage: 'asr', code: 'upstream' }], failedStage: 'asr' }).failed).toBe('asr');
		expect(classifyRun(healthyTurn({ degraded: 'llm' })).failed).toBe('llm');
		expect(classifyRun(healthyTurn({ lanes: [], degraded: 'tts:text', timings: { asrText: 500 } })).failed).toBe('voice');
	});

	it('flags a face, voice and brain fallback without calling the turn failed', () => {
		const c = classifyRun(
			healthyTurn({
				lanes: ['clip'],
				degraded: 'llm:model',
				timings: { asrText: 500, llmFirstToken: 1500, ttsFirstAudio: 2500, total: 5000 },
				errors: [
					{ stage: 'llm', lane: 'pinned', code: 'upstream' },
					{ stage: 'tts', lane: 'stream', code: 'provider_error' },
				],
			}),
		);
		expect(c).toMatchObject({ failed: null, faceDown: true, voiceFallback: true, brainFallback: true, error: 'llm:upstream' });
	});
});

describe('judgeRun', () => {
	it('pages critical on the first failed turn', () => {
		const { alerts, state } = judgeSeq([{ timings: {}, lanes: [], errors: [{ stage: 'asr', code: 'http_503' }], failedStage: 'asr' }]);
		expect(alerts).toHaveLength(1);
		expect(alerts[0]).toMatchObject({ severity: 'critical', signature: 'digital-human-monitor:failed:asr' });
		expect(state.failures).toBe(1);
	});

	it('says nothing on one slow run and warns on the second in a row', () => {
		const slow = healthyTurn({ timings: { ...healthyTurn().timings, ttsFirstAudio: MONITOR_THRESHOLDS.firstAudioMs + 1 } });
		expect(judgeSeq([slow]).alerts).toEqual([]);
		const two = judgeSeq([slow, slow]);
		expect(two.alerts.map((a) => a.signature)).toEqual(['digital-human-monitor:slow']);
		expect(two.alerts[0].severity).toBe('warn');
		expect(judgeSeq([slow, healthyTurn(), slow]).alerts.filter((a) => a.signature.endsWith(':slow'))).toEqual([]);
	});

	it('warns when Audio2Face is down three runs in a row, then posts one recovery note', () => {
		const noFace = healthyTurn({ degraded: 'a2f:timeout', timings: { asrText: 500, llmFirstToken: 900, ttsFirstAudio: 1500, total: 3000 } });
		expect(judgeSeq([noFace, noFace]).alerts).toEqual([]);
		const third = judgeSeq([noFace, noFace, noFace]);
		expect(third.alerts.map((a) => a.signature)).toEqual(['digital-human-monitor:face']);
		const back = judgeSeq([noFace, noFace, noFace, healthyTurn()]);
		expect(back.alerts).toHaveLength(1);
		expect(back.alerts[0]).toMatchObject({ severity: 'info', signature: 'digital-human-monitor:recovered' });
		expect(back.state.alerting).toEqual([]);
	});

	it('names the pinned model when it keeps failing over', () => {
		const fellBack = healthyTurn({ errors: [{ stage: 'llm', lane: 'pinned', code: 'upstream' }], degraded: 'llm:model' });
		const { alerts } = judgeSeq([fellBack, fellBack, fellBack]);
		expect(alerts.map((a) => a.signature)).toEqual(['digital-human-monitor:brain']);
		expect(alerts[0].title).toContain(DIGITAL_HUMAN_LLM.label);
	});

	it('backs off on a rate limit instead of paging, and warns only when it repeats', () => {
		const limited = { timings: {}, lanes: [], errors: [{ stage: 'asr', code: 'rate_limited' }], failedStage: 'asr' };
		const at = '2026-12-08T12:00:00.000Z';
		const first = judgeRun(classifyRun(limited), undefined, MONITOR_THRESHOLDS, at);
		expect(first.alerts).toEqual([]);
		expect(first.state.failures).toBe(0);
		expect(first.state.backoffUntil).toBe('2026-12-08T13:00:00.000Z');
		expect(inBackoff(first.state, Date.parse('2026-12-08T12:30:00Z'))).toBe(true);
		expect(inBackoff(first.state, Date.parse('2026-12-08T13:00:01Z'))).toBe(false);
		const second = judgeRun(classifyRun(limited), first.state, MONITOR_THRESHOLDS, '2026-12-08T13:00:05.000Z');
		expect(second.alerts.map((a) => [a.severity, a.signature])).toEqual([['warn', 'digital-human-monitor:rate_limited']]);
		expect(second.state.backoffUntil).toBe('2026-12-08T15:00:05.000Z');
		const healthy = judgeRun(classifyRun(healthyTurn()), second.state);
		expect(healthy.state.backoffUntil).toBeNull();
		expect(inBackoff(healthy.state)).toBe(false);
	});

	it('keeps the last 24 runs in its history', () => {
		const runs = Array.from({ length: 30 }, () => healthyTurn());
		expect(judgeSeq(runs).state.history).toHaveLength(24);
	});
});

describe('runDigitalHumanCheck', () => {
	it('ships the recorded question as a 16 kHz WAV', () => {
		const wav = questionAudio();
		expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
		expect(new DataView(wav.buffer, wav.byteOffset).getUint32(24, true)).toBe(16000);
	});

	it('sends the booth key and origin, and turns a dead ASR into a failed result', async () => {
		const seen = [];
		const fetch = async (url, init) => {
			seen.push({ url, headers: init.headers });
			return new Response(JSON.stringify({ error: 'upstream_unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } });
		};
		const out = await runDigitalHumanCheck({ origin: 'https://three.ws', kioskKey: 'booth-key', fetch });
		expect(seen[0].url).toBe('https://three.ws/api/asr?language=en-US');
		expect(seen[0].headers).toMatchObject({ origin: 'https://three.ws', 'x-kiosk-key': 'booth-key' });
		expect(out.failedStage).toBe('asr');
		expect(classifyRun(out).failed).toBe('asr');
	});

	it("asks the model with the page's own persona, which knows how speech recognition spells Audio2Face", async () => {
		// The monitor's bare prompt let the model hear "audio two face" (Riva's
		// spelling of the product) as a music act on 2026-12-08; the page and
		// the monitor now share one persona, so the hourly run hears what a
		// visitor hears.
		let chatBody = null;
		const fetch = async (url, init) => {
			if (url.includes('/api/asr'))
				return new Response(JSON.stringify({ text: 'In one sentence, what does audio two face do?' }), { headers: { 'content-type': 'application/json' } });
			if (url.includes('/api/chat')) {
				chatBody = JSON.parse(init.body);
				return new Response(JSON.stringify({ error: 'stop_here' }), { status: 503, headers: { 'content-type': 'application/json' } });
			}
			return new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } });
		};
		await runDigitalHumanCheck({ origin: 'https://three.ws', fetch });
		expect(chatBody.system_prompt).toBe(DIGITAL_HUMAN_PERSONA);
		expect(DIGITAL_HUMAN_PERSONA).toMatch(/audio two face/i);
	});

	it('gives up on a hung turn at its timeout instead of hanging the cron', async () => {
		const fetch = (url, init) =>
			new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
		const out = await runDigitalHumanCheck({ origin: 'https://three.ws', fetch, timeoutMs: 50 });
		expect(out.failedStage).toBe('timeout');
		expect(out.errors[0].code).toBe('monitor_timeout');
		expect(classifyRun(out).failed).toBe('timeout');
	});
});
