import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	frameTimes, buildWatchMessages, normalizeScript, segmentWindows, fitDecision, acceptShortened, layoutClips,
	voiceMixArgs, finalMixArgs, wordsFromTimestamps, captionCues, toSrt, srtTime, parseReplacements,
	ttsBody, chatCost, xLength, spokenText, wordCount, SCRIPT_SCHEMA, applyLocalReplacements, restoreWritten, spokenEnd,
} from '../scripts/lib/grok-voiceover.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/xai/tts-with-timestamps.json', import.meta.url), 'utf8'));

describe('frameTimes', () => {
	it('samples one frame a second from 0 for a short video', () => {
		expect(frameTimes(4.5)).toEqual([0, 1, 2, 3, 4]);
	});
	it('widens the step so a long video never sends more than maxFrames', () => {
		const t = frameTimes(300, { every: 1, maxFrames: 60 });
		expect(t).toHaveLength(60);
		expect(t[1]).toBe(5);
		expect(t.at(-1)).toBeLessThan(300);
	});
	it('refuses a zero duration', () => {
		expect(() => frameTimes(0)).toThrow(/duration/);
	});
});

describe('watch request', () => {
	it('labels every frame with its time before the image', () => {
		const msgs = buildWatchMessages({ duration: 10, frames: [{ t: 0, dataUrl: 'data:image/jpeg;base64,AA' }, { t: 2, dataUrl: 'data:image/jpeg;base64,BB' }], brief: 'Voice demo' });
		expect(msgs[0].content).toMatch(/10 seconds long/);
		const parts = msgs[1].content;
		expect(parts[0].text).toMatch(/Voice demo/);
		expect(parts[1]).toEqual({ type: 'text', text: 't=0.00s' });
		expect(parts[2].image_url.url).toBe('data:image/jpeg;base64,AA');
		expect(parts[3].text).toBe('t=2.00s');
	});
	it('the schema requires start, text and shows on every segment', () => {
		expect(SCRIPT_SCHEMA.properties.segments.items.required).toEqual(['start', 'text', 'shows']);
	});
});

describe('normalizeScript', () => {
	it('sorts, clamps, drops empty and tag-only lines, and reads fenced JSON', () => {
		const raw = '```json\n{"title":"T","segments":[{"start":5,"text":"Second.","shows":"b"},{"start":-1,"text":"  First  line. ","shows":"a"},{"start":3,"text":"[pause]","shows":""},{"start":99,"text":"Last.","shows":"c"}]}\n```';
		const s = normalizeScript(raw, 20);
		expect(s.segments.map((x) => x.start)).toEqual([0, 5, 19.5]);
		expect(s.segments[0].text).toBe('First line.');
	});
	it('throws on a script with nothing to say', () => {
		expect(() => normalizeScript({ segments: [] }, 10)).toThrow(/no spoken lines/);
		expect(() => normalizeScript({ segments: [{ text: 'x' }] }, 10)).toThrow(/numeric start/);
	});
});

describe('timing', () => {
	const segs = [{ start: 0 }, { start: 4 }, { start: 9 }];
	it('gives each line the time until the next one, minus the gap', () => {
		expect(segmentWindows(segs, 12, 0.35)).toEqual([3.65, 4.65, 2.75]);
	});
	it('keeps a line that fits', () => {
		expect(fitDecision({ measured: 3, window: 3.65 })).toEqual({ action: 'ok', speed: 1 });
	});
	it('speeds a line up when a small change makes it fit', () => {
		const d = fitDecision({ measured: 4, window: 3.65, maxSpeed: 1.2 });
		expect(d.action).toBe('speed');
		expect(d.speed).toBeGreaterThan(1.09);
		expect(d.speed).toBeLessThanOrEqual(1.2);
	});
	it('asks for a rewrite with a word budget when speeding up would sound rushed', () => {
		const d = fitDecision({ measured: 6, window: 3, maxSpeed: 1.2, words: 15 });
		expect(d.action).toBe('shorten');
		expect(d.targetWords).toBeGreaterThan(0);
		expect(d.targetWords).toBeLessThan(15);
	});
	it('starts a line late only when the one before it still runs, and records the shift', () => {
		const placed = layoutClips([{ start: 0, duration: 5 }, { start: 4, duration: 1 }, { start: 9, duration: 1 }], 0.35);
		expect(placed.map((c) => [c.at, c.shift])).toEqual([[0, 0], [5.35, 1.35], [9, 0]]);
	});
});

describe('ffmpeg graphs', () => {
	it('delays each clip to its time and trims the mix to the video length', () => {
		const args = voiceMixArgs({ clips: [{ file: 'a.wav', at: 0 }, { file: 'b.wav', at: 4.2 }], duration: 12.5, out: 'v.wav' });
		const graph = args[args.indexOf('-filter_complex') + 1];
		expect(graph).toContain('[1:a]aresample=48000,aformat=channel_layouts=mono,adelay=4200:all=1[a1]');
		expect(graph).toContain('amix=inputs=2:normalize=0');
		expect(graph).toContain('atrim=0:12.5');
		expect(args.at(-1)).toBe('v.wav');
	});
	it('uses a pass-through for a single clip', () => {
		const args = voiceMixArgs({ clips: [{ file: 'a.wav', at: 1 }], duration: 5, out: 'v.wav' });
		expect(args[args.indexOf('-filter_complex') + 1]).toContain('[a0]anull[m]');
	});
	it('copies the picture and ducks looped music under the voice', () => {
		const args = finalMixArgs({ video: 'd.mp4', voice: 'v.wav', music: 'm.mp3', duration: 30, out: 'o.mp4' });
		expect(args).toEqual(expect.arrayContaining(['-stream_loop', '-1', '-c:v', 'copy', '-movflags', '+faststart']));
		const graph = args[args.indexOf('-filter_complex') + 1];
		expect(graph).toContain('sidechaincompress');
		expect(graph).toContain('afade=t=out:st=28:d=2');
		expect(graph).toContain('loudnorm=I=-30:TP=-3');
	});
	it('re-encodes to H.264 when asked', () => {
		const args = finalMixArgs({ video: 'd.mov', voice: 'v.wav', duration: 10, out: 'o.mp4', copyVideo: false });
		expect(args).toEqual(expect.arrayContaining(['-c:v', 'libx264', '-pix_fmt', 'yuv420p']));
		expect(args).not.toContain('-stream_loop');
	});
});

describe('captions from xAI timestamps', () => {
	const { response } = fixture;
	it('reads words and their times from the documented response', () => {
		const { words, estimated } = wordsFromTimestamps({ text: 'Hello world.', timestamps: response.audio_timestamps, duration: response.duration });
		expect(estimated).toBe(false);
		expect(words).toEqual([{ text: 'Hello', start: 0, end: 0.34 }, { text: 'world.', start: 0.4, end: 0.78 }]);
	});
	it('drops speech tags from caption words', () => {
		const chars = [...'Hi [pause] there'];
		const times = chars.map((_, i) => [i * 0.1, i * 0.1 + 0.1]);
		const { words } = wordsFromTimestamps({ text: 'Hi [pause] there', timestamps: { graph_chars: chars, graph_times: times } });
		expect(words.map((w) => w.text)).toEqual(['Hi', 'there']);
	});
	it('spreads words over the clip and says so when timestamps are missing', () => {
		const { words, estimated } = wordsFromTimestamps({ text: 'one two', timestamps: null, duration: 1 });
		expect(estimated).toBe(true);
		expect(words[0].start).toBe(0);
		expect(words[1].end).toBeCloseTo(1, 2);
	});
	it('offsets cues by the clip position and writes valid SRT', () => {
		const { words } = wordsFromTimestamps({ text: 'Hello world.', timestamps: response.audio_timestamps, duration: response.duration });
		const cues = captionCues([{ at: 10, words }]);
		expect(cues).toEqual([{ start: 10, end: 10.8, text: 'Hello world.' }]);
		expect(toSrt(cues)).toBe('1\n00:00:10,000 --> 00:00:10,800\nHello world.\n');
	});
	it('breaks long lines and never overlaps the next cue', () => {
		const words = 'This is a long narration line that must break into more than one caption cue.'.split(' ').map((w, i) => ({ text: w, start: i * 0.3, end: i * 0.3 + 0.25 }));
		const cues = captionCues([{ at: 0, words }], { maxChars: 30 });
		expect(cues.length).toBeGreaterThan(1);
		for (const c of cues) expect(c.text.length).toBeLessThanOrEqual(30);
		for (let i = 1; i < cues.length; i++) expect(cues[i - 1].end).toBeLessThan(cues[i].start);
	});
	it('splits a sentence into even lines instead of leaving a one-word orphan', () => {
		const words = 'You talk to a 3D avatar, speech to speech.'.split(' ').map((w, i) => ({ text: w, start: i * 0.3, end: i * 0.3 + 0.25 }));
		expect(captionCues([{ at: 0, words }]).map((c) => c.text)).toEqual(['You talk to a 3D avatar, speech to speech.']);
		const long = 'This page shows Grok Voice talking to a lip synced avatar in real time.'.split(' ').map((w, i) => ({ text: w, start: i * 0.3, end: i * 0.3 + 0.25 }));
		const lines = captionCues([{ at: 0, words: long }]).map((c) => c.text);
		expect(lines).toEqual(['This page shows Grok Voice talking', 'to a lip synced avatar in real time.']);
	});
	it('starts a new cue at each sentence', () => {
		const words = ['Open', 'it.', 'Talk', 'now.'].map((t, i) => ({ text: t, start: i, end: i + 0.5 }));
		expect(captionCues([{ at: 0, words }]).map((c) => c.text)).toEqual(['Open it.', 'Talk now.']);
	});
	it('measures a line by its last spoken character, not the padded file', () => {
		expect(spokenEnd(fixture.response.audio_timestamps)).toBe(0.9);
		expect(spokenEnd(null)).toBe(0);
	});
	it('formats hours, minutes and milliseconds', () => {
		expect(srtTime(3723.4567)).toBe('01:02:03,457');
	});
});

describe('requests and accounting', () => {
	it('builds the TTS body with timestamps, WAV output, clamped speed and replacements', () => {
		const body = ttsBody({ text: 'Open Grok', voice: 'rex', speed: 2, replace: parseReplacements(['Grok=Grock']).api });
		expect(body).toEqual({ text: 'Open Grok', voice_id: 'rex', language: 'en', with_timestamps: true, output_format: { codec: 'wav', sample_rate: 48000 }, speed: 1.5, replace: { Grok: 'Grock' } });
		expect(ttsBody({ text: 'x' })).not.toHaveProperty('speed');
	});
	it('sends only keys xAI accepts to replace and swaps punctuated ones locally', () => {
		const r = parseReplacements(['three.ws=three dot W S', "Nic's GLB=Nic's G L B"]);
		expect(r.api).toEqual({ "Nic's GLB": "Nic's G L B" });
		expect(r.local).toEqual([{ written: 'three.ws', spoken: 'three dot W S' }]);
		expect(applyLocalReplacements('Open Three.ws now, three.ws!', r.local)).toBe('Open three dot W S now, three dot W S!');
		expect(ttsBody({ text: 'x', replace: {} })).not.toHaveProperty('replace');
	});
	it('restores the written form in caption words, keeping trailing punctuation and times', () => {
		const local = [{ written: 'three.ws', spoken: 'three dot W S' }];
		const words = ['Open', 'three', 'dot', 'W', 'S.', 'Done'].map((t, i) => ({ text: t, start: i, end: i + 0.5 }));
		expect(restoreWritten(words, local)).toEqual([
			{ text: 'Open', start: 0, end: 0.5 },
			{ text: 'three.ws.', start: 1, end: 4.5 },
			{ text: 'Done', start: 5, end: 5.5 },
		]);
	});
	it('rejects a malformed --say', () => {
		expect(() => parseReplacements(['nothing'])).toThrow(/written=spoken/);
	});
	it("prefers xAI's own cost and falls back to the price table", () => {
		expect(chatCost('grok-4.7', { cost_in_usd_ticks: 250_000_000 })).toBe(0.025);
		expect(chatCost('grok-4.7', { prompt_tokens: 1_000_000, completion_tokens: 0 })).toBe(2);
		expect(chatCost('unknown', { prompt_tokens: 10 })).toBe(0);
	});
	it('counts a URL as 23 characters', () => {
		expect(xLength('Try it: https://three.ws/voice/grok/world')).toBe(8 + 23);
	});
	it('counts spoken words without tags', () => {
		expect(spokenText('Look <emphasis>here</emphasis> [pause] now')).toBe('Look here now');
		expect(wordCount('Look <emphasis>here</emphasis> [pause] now')).toBe(3);
	});
});

// 2026-12-20: shortening a launch-film line put Grok's remarks about the task
// into the voiceover ("I'll check which assistants are available and shorten
// the line in one call.", "Can't shorten it; the original line wasn't
// included."). A shortened line is used only if it is plainly the same line.
describe('acceptShortened', () => {
	const original = 'One MCP call turns a dance video into a 3D character, from Grok Bot, Claude or Cursor.';

	it('takes a real, shorter version of the line', () => {
		expect(acceptShortened(original, 'One MCP call turns a dance video into a 3D character.', 11)).toBe(true);
	});

	it('rejects a remark about the task instead of a line', () => {
		expect(acceptShortened(original, "I'll check which assistants are available and shorten the line in one call.", 11)).toBe(false);
		expect(acceptShortened(original, "Can't shorten it; the original line wasn't included.", 11)).toBe(false);
	});

	it('rejects a reply over the word budget, a longer reply and a multi-line reply', () => {
		expect(acceptShortened(original, 'One MCP call turns any dance video you have into an animated 3D character today.', 8)).toBe(false);
		expect(acceptShortened('A dance video goes in.', 'A dance video goes in, then a 3D character comes out.', 20)).toBe(false);
		expect(acceptShortened(original, 'One MCP call.\nA 3D character.', 11)).toBe(false);
	});

	it('rejects an empty reply', () => {
		expect(acceptShortened(original, '', 11)).toBe(false);
		expect(acceptShortened(original, '   ', 11)).toBe(false);
	});
});
