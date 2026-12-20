#!/usr/bin/env node
// Grok voiceover: narrate a silent demo edit with Grok, end to end.
//
//   watch    ffmpeg samples frames; Grok looks at them and writes a timed script
//   voice    Grok text to speech says each line, measured to 0.01 s;
//            a line that overruns its slot is sped up a little or rewritten
//   mix      every line lands at its time in one voice track as long as the
//            video, optional music ducks under it, and the picture is copied in
//   captions an .srt built from the exact per-character speech timings
//   post     (optional) a draft X post from the script
//
// Runs on your own machine with your own xAI key (XAI_API_KEY or GROK_API_KEY).
// Nothing is uploaded except the frames and the text sent to the xAI API.
// Docs: docs/grok-voiceover.md. Tutorial: docs/tutorials/grok-demo-voiceover.md.
//
// Usage:
//   node scripts/grok-voiceover.mjs <draft.mp4> [options]
//   node scripts/grok-voiceover.mjs --list-voices
//
// Options:
//   --brief "..."        what the demo shows and what a viewer should take away
//   --brief-file <f>     the same, read from a file
//   --style "..."        how the narration should sound (default: clear, friendly, concrete)
//   --voice <id>         built-in voice (eve, ara, leo, ...; --list-voices prints all) or your custom voice id (default eve)
//   --language <code>    BCP-47 code or auto (default en)
//   --say "a=b"          pronounce written text a as b; repeat for more (e.g. --say "three.ws=three dot W S")
//   --script <f>         skip watching: voice an edited script.json from an earlier run
//   --music <f>          lay a music bed under the voice, ducked while it speaks
//   --music-level <lufs> loudness of the music before ducking (default -30; the voice is -16)
//   --every <s>          seconds between frames Grok sees (default 1)
//   --max-frames <n>     most frames sent (default 60)
//   --max-speed <n>      fastest speed before a line is rewritten instead (default 1.2, max 1.5)
//   --gap <s>            silence between lines (default 0.35)
//   --model <id>         Grok model for watching and rewriting (default grok-4.7; grok-4.3 is faster and cheaper)
//   --effort <level>     how hard Grok thinks while watching: low, medium, high (default low)
//   --post [link]        also draft an X post, ending with link if given
//   --reencode           re-encode the picture to H.264 (X's recommended codec) instead of copying it
//   --out <dir>          output folder (default <draft>.voiceover next to the draft)
//   --dry-run            sample frames and write the watch request; no key needed, no spend

import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
	DEFAULT_MODEL, DEFAULT_VOICE, DEFAULT_GAP, DEFAULT_MUSIC_LUFS, DEFAULT_MAX_FRAMES, DEFAULT_MAX_SPEED, TTS_SPEED_MAX, TTS_PRICE_PER_CHAR,
	SCRIPT_SCHEMA, frameTimes, buildWatchMessages, normalizeScript, segmentWindows, fitDecision, shortenPrompt, acceptShortened,
	layoutClips, voiceMixArgs, finalMixArgs, wordsFromTimestamps, captionCues, toSrt, parseReplacements, applyLocalReplacements, parseSse, restoreWritten, spokenEnd, ttsBody,
	chatCost, wordCount, xLength, postPrompt, round2,
} from './lib/grok-voiceover.mjs';

const API = (process.env.XAI_API_BASE || 'https://api.x.ai/v1').replace(/\/$/, '');

function parseArgs(argv) {
	const o = { say: [], every: 1, maxFrames: DEFAULT_MAX_FRAMES, maxSpeed: DEFAULT_MAX_SPEED, gap: DEFAULT_GAP, voice: DEFAULT_VOICE, language: 'en', model: DEFAULT_MODEL, effort: 'low', musicLevel: DEFAULT_MUSIC_LUFS };
	const num = (v, flag) => {
		const n = Number(v);
		if (!Number.isFinite(n)) throw new Error(`${flag} needs a number, got "${v}"`);
		return n;
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const next = () => {
			if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
			return argv[++i];
		};
		switch (a) {
			case '--brief': o.brief = next(); break;
			case '--brief-file': o.briefFile = next(); break;
			case '--style': o.style = next(); break;
			case '--voice': o.voice = next(); break;
			case '--language': o.language = next(); break;
			case '--say': o.say.push(next()); break;
			case '--script': o.script = next(); break;
			case '--music': o.music = next(); break;
			case '--music-level': o.musicLevel = num(next(), a); break;
			case '--every': o.every = num(next(), a); break;
			case '--max-frames': o.maxFrames = num(next(), a); break;
			case '--max-speed': o.maxSpeed = Math.min(TTS_SPEED_MAX, num(next(), a)); break;
			case '--gap': o.gap = num(next(), a); break;
			case '--model': o.model = next(); break;
			case '--effort': o.effort = next(); break;
			case '--out': o.out = next(); break;
			case '--post': o.post = true; if (argv[i + 1] && !argv[i + 1].startsWith('--')) o.postLink = argv[++i]; break;
			case '--dry-run': o.dryRun = true; break;
			case '--reencode': o.reencode = true; break;
			case '--list-voices': o.listVoices = true; break;
			case '-h': case '--help': o.help = true; break;
			default:
				if (a.startsWith('--')) throw new Error(`unknown option ${a} (see --help)`);
				if (o.video) throw new Error(`one video at a time; got "${o.video}" and "${a}"`);
				o.video = a;
		}
	}
	return o;
}

function run(cmd, args) {
	return new Promise((resolve, reject) => {
		const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
		const out = [];
		const err = [];
		p.stdout.on('data', (d) => out.push(d));
		p.stderr.on('data', (d) => err.push(d));
		p.on('error', (e) => reject(e.code === 'ENOENT' ? new Error(`${cmd} is not installed. Install ffmpeg (it includes ffprobe): https://ffmpeg.org/download.html`) : e));
		p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`${cmd} failed (${code}): ${Buffer.concat(err).toString().trim().slice(-800)}`))));
	});
}

async function probe(file) {
	const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height', '-of', 'json', file]);
	const j = JSON.parse(out.toString());
	const v = (j.streams || []).find((s) => s.codec_type === 'video');
	if (!v) throw new Error(`${file} has no video stream`);
	const duration = Number(j.format?.duration);
	if (!(duration > 0)) throw new Error(`could not read the duration of ${file}`);
	return { duration, width: v.width, height: v.height, codec: v.codec_name };
}

async function extractFrames(video, times, dir) {
	await mkdir(dir, { recursive: true });
	const frames = [];
	for (let i = 0; i < times.length; i += 4) {
		const batch = times.slice(i, i + 4).map(async (t, j) => {
			const file = path.join(dir, `frame-${String(i + j + 1).padStart(3, '0')}-${t.toFixed(2)}s.jpg`);
			await run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', video, '-frames:v', '1', '-vf', 'scale=1280:-2', '-q:v', '4', file]);
			return { t, file };
		});
		frames.push(...(await Promise.all(batch)));
	}
	for (const f of frames) f.dataUrl = `data:image/jpeg;base64,${(await readFile(f.file)).toString('base64')}`;
	return frames;
}

function apiKey() {
	const key = process.env.XAI_API_KEY || process.env.GROK_API_KEY;
	if (!key) throw new Error('Set XAI_API_KEY to your xAI key (console.x.ai, API keys). Run with --dry-run to try the frame step without one.');
	return key;
}

async function xaiFetch(pathname, body, { method = 'POST', timeoutMs = 180_000 } = {}) {
	const key = apiKey();
	let res;
	try {
		res = await fetch(`${API}${pathname}`, {
			method,
			headers: { authorization: `Bearer ${key}`, ...(body ? { 'content-type': 'application/json' } : {}) },
			body: body ? JSON.stringify(body) : undefined,
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch (e) {
		if (e.name === 'TimeoutError') throw new Error(`xAI did not answer ${pathname} within ${timeoutMs / 1000} s; rerun, or try --effort low or --every 2`, { cause: e });
		throw new Error(`could not reach xAI (${pathname}): ${e.cause?.message || e.message}`, { cause: e });
	}
	if (!res.ok) {
		const text = await res.text();
		let msg = text.slice(0, 500);
		try {
			const j = JSON.parse(text);
			msg = j.error?.message || j.error || j.code || msg;
		} catch { /* not JSON: keep the raw text */ }
		const hint = res.status === 401 || res.status === 403 ? ' (check XAI_API_KEY)' : res.status === 404 && pathname === '/tts' ? ' (unknown voice id? run --list-voices)' : res.status === 429 ? ' (rate limited: wait a minute and rerun)' : '';
		throw new Error(`xAI ${method} ${pathname} answered ${res.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}${hint}`);
	}
	return res;
}

async function xai(pathname, body, opts) {
	return (await xaiFetch(pathname, body, opts)).json();
}

/**
 * One chat completion, streamed: the headers arrive at once (a long vision
 * call otherwise outlasts fetch's five-minute wait for them) and a progress
 * line shows Grok is working.
 */
async function chat(model, messages, extra = {}, { timeoutMs = 180_000, label = '' } = {}) {
	const res = await xaiFetch('/chat/completions', { model, messages, ...extra, stream: true, stream_options: { include_usage: true } }, { timeoutMs });
	const decoder = new TextDecoder();
	const t0 = Date.now();
	let buf = '';
	let text = '';
	let usage = null;
	let chunks = 0;
	let lastTick = 0;
	const tty = Boolean(label) && process.stderr.isTTY;
	try {
		for await (const piece of res.body) {
			const parsed = parseSse(buf + decoder.decode(piece, { stream: true }));
			buf = parsed.rest;
			for (const ev of parsed.events) {
				const delta = ev.choices?.[0]?.delta;
				if (delta?.content) text += delta.content;
				if (delta?.content || delta?.reasoning_content) chunks++;
				if (ev.usage) usage = ev.usage;
			}
			if (tty && Date.now() - lastTick > 1000) {
				lastTick = Date.now();
				process.stderr.write(`\r       ${label}: ${Math.round((Date.now() - t0) / 1000)} s, ${chunks} chunks`);
			}
		}
	} catch (e) {
		if (e.name === 'TimeoutError' || e.name === 'AbortError') throw new Error(`Grok did not finish within ${timeoutMs / 1000} s; rerun, or try --effort low or --every 2`, { cause: e });
		throw e;
	} finally {
		if (tty) process.stderr.write('\r\x1b[K');
	}
	return { text, cost: chatCost(model, usage), usage, seconds: (Date.now() - t0) / 1000 };
}

async function speak(line, opts, file) {
	const spokenForm = applyLocalReplacements(line.text, opts.replace.local);
	const body = ttsBody({ text: spokenForm, voice: opts.voice, language: opts.language, speed: line.speed, replace: opts.replace.api });
	const j = await xai('/tts', body);
	if (!j.audio) throw new Error('xAI text to speech answered without audio');
	await writeFile(file, Buffer.from(j.audio, 'base64'));
	// xAI pads a clip with trailing silence to a fixed length, so the time the
	// line takes is the end of its last spoken character, not the file length.
	const fileSeconds = Number(j.duration) || (await audioDuration(file));
	const measured = spokenEnd(j.audio_timestamps) || fileSeconds;
	return { measured, timestamps: j.audio_timestamps || null, chars: spokenForm.length, spokenForm };
}

async function audioDuration(file) {
	const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
	return Number(out.toString().trim()) || 0;
}

const log = (...a) => console.log(...a);

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	if (opts.help) {
		const src = await readFile(new URL(import.meta.url), 'utf8');
		log(src.split('\n').filter((l) => l.startsWith('//')).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
		return;
	}
	if (opts.listVoices) {
		const j = await xai('/tts/voices', null, { method: 'GET' });
		for (const v of j.voices || []) log(`${(v.voice_id || v.id || '').padEnd(10)} ${v.name || ''}${v.description ? `  ${v.description}` : ''}`);
		log('\nCustom voices you cloned in the xAI console are not listed here; pass their voice id to --voice.');
		return;
	}
	if (!opts.video) throw new Error('give the draft video: node scripts/grok-voiceover.mjs draft.mp4 --brief "..."');
	if (!existsSync(opts.video)) throw new Error(`no such file: ${opts.video}`);
	if (opts.music && !existsSync(opts.music)) throw new Error(`no such music file: ${opts.music}`);
	opts.replace = parseReplacements(opts.say);
	const brief = opts.briefFile ? await readFile(opts.briefFile, 'utf8') : opts.brief || '';
	const out = path.resolve(opts.out || `${opts.video.replace(/\.[^.]+$/, '')}.voiceover`);
	await mkdir(out, { recursive: true });
	const spend = { chat: 0, tts: 0 };

	const info = await probe(opts.video);
	log(`draft  ${path.basename(opts.video)}  ${round2(info.duration)} s  ${info.width}x${info.height} ${info.codec}`);

	// 1. watch
	let script;
	if (opts.script) {
		script = normalizeScript(await readFile(opts.script, 'utf8'), info.duration);
		log(`script ${opts.script}  ${script.segments.length} lines (edited, not re-watched)`);
	} else {
		const times = frameTimes(info.duration, { every: opts.every, maxFrames: opts.maxFrames });
		const frames = await extractFrames(opts.video, times, path.join(out, 'frames'));
		log(`watch  ${frames.length} frames, one every ${round2(times[1] - times[0] || info.duration)} s`);
		const messages = buildWatchMessages({ duration: info.duration, frames, brief, style: opts.style, gap: opts.gap });
		const request = { model: opts.model, messages, reasoning_effort: opts.effort, response_format: { type: 'json_schema', json_schema: { name: 'voiceover_script', schema: SCRIPT_SCHEMA, strict: true } } };
		if (opts.dryRun) {
			const preview = JSON.parse(JSON.stringify(request), (k, v) => (typeof v === 'string' && v.startsWith('data:image/') ? `${v.slice(0, 40)}... (${v.length} chars)` : v));
			await writeFile(path.join(out, 'watch-request.json'), JSON.stringify(preview, null, 2));
			log(`dry run: frames in ${path.join(out, 'frames')}, request in ${path.join(out, 'watch-request.json')}. Nothing was sent.`);
			return;
		}
		const r = await chat(opts.model, messages, { reasoning_effort: opts.effort, response_format: request.response_format }, { timeoutMs: 900_000, label: 'Grok is watching' });
		spend.chat += r.cost;
		script = normalizeScript(r.text, info.duration);
		await writeFile(path.join(out, 'script.json'), `${JSON.stringify(script, null, 2)}\n`);
		log(`       Grok wrote ${script.segments.length} lines in ${Math.round(r.seconds)} s: "${script.title}"`);
		log(`       saved to script.json; rerun with --script ${path.join(out, 'script.json')} to skip this step`);
	}
	if (opts.dryRun) {
		log('dry run: the script is valid. Nothing was sent.');
		return;
	}

	// 2. voice, fitting each line to its slot
	const windows = segmentWindows(script.segments, info.duration, opts.gap);
	const clipsDir = path.join(out, 'clips');
	await rm(clipsDir, { recursive: true, force: true });
	await mkdir(clipsDir, { recursive: true });
	const clips = [];
	for (let i = 0; i < script.segments.length; i++) {
		const seg = script.segments[i];
		const line = { text: seg.text, speed: 1 };
		const file = path.join(clipsDir, `line-${String(i + 1).padStart(2, '0')}.wav`);
		let res;
		let note = '';
		for (let attempt = 0; attempt < 4; attempt++) {
			res = await speak(line, opts, file);
			spend.tts += res.chars * TTS_PRICE_PER_CHAR;
			const d = fitDecision({ measured: res.measured, window: windows[i], speed: line.speed, maxSpeed: opts.maxSpeed, words: wordCount(line.text) });
			if (d.action === 'ok') break;
			if (attempt === 3) {
				note = `still ${round2(res.measured - windows[i])} s long after 3 tries; later lines shift`;
				break;
			}
			if (d.action === 'speed') {
				line.speed = d.speed;
				note = `sped to ${d.speed}x`;
				continue;
			}
			// A script passed with --script was written or edited by a person: speak it as
			// written, at the fastest allowed speed, and let it start late rather than reword it.
			const keepAsWritten = () => {
				if (line.speed >= d.speed) return false;
				line.speed = d.speed;
				note = `kept as written, sped to ${d.speed}x`;
				return true;
			};
			if (opts.script) {
				if (keepAsWritten()) continue;
				break;
			}
			const r = await chat(opts.model, [{ role: 'user', content: shortenPrompt({ text: line.text, targetWords: d.targetWords, shows: seg.shows }) }], { reasoning_effort: 'low' });
			spend.chat += r.cost;
			const shorter = r.text.trim().replace(/^["']|["']$/g, '');
			if (!acceptShortened(line.text, shorter, d.targetWords)) {
				log(`voice  ${String(i + 1).padStart(2)}  Grok's shorter line was not usable, keeping the original: ${JSON.stringify(shorter.slice(0, 80))}`);
				if (keepAsWritten()) continue;
				break;
			}
			line.text = shorter;
			line.speed = 1;
			note = `rewritten to ${wordCount(shorter)} words`;
		}
		seg.text = line.text;
		const timed = wordsFromTimestamps({ text: res.spokenForm, timestamps: res.timestamps, duration: res.measured });
		const words = restoreWritten(timed.words, opts.replace.local);
		clips.push({ file, start: seg.start, duration: res.measured, speed: line.speed, words, estimated: timed.estimated, window: windows[i], note });
		log(`voice  ${String(i + 1).padStart(2)}  ${seg.start.toFixed(2)}s  ${res.measured.toFixed(2)}/${windows[i].toFixed(2)} s${note ? `  (${note})` : ''}`);
	}

	// 3. mix
	const placed = layoutClips(clips, opts.gap);
	const voiceFile = path.join(out, 'voiceover.wav');
	await run('ffmpeg', voiceMixArgs({ clips: placed, duration: info.duration, out: voiceFile }));
	const finalFile = path.join(out, 'narrated.mp4');
	if (!opts.reencode && info.codec !== 'h264') log(`mix    the draft is ${info.codec}; copying it as is (add --reencode for H.264, the codec X recommends)`);
	try {
		await run('ffmpeg', finalMixArgs({ video: opts.video, voice: voiceFile, music: opts.music, musicLevel: opts.musicLevel, duration: info.duration, out: finalFile, copyVideo: !opts.reencode }));
	} catch {
		log(`mix    the draft's ${info.codec} picture cannot be copied into an MP4; re-encoding to H.264`);
		await run('ffmpeg', finalMixArgs({ video: opts.video, voice: voiceFile, music: opts.music, musicLevel: opts.musicLevel, duration: info.duration, out: finalFile, copyVideo: false }));
	}

	// 4. captions and the edited script
	const cues = captionCues(placed);
	await writeFile(path.join(out, 'captions.srt'), toSrt(cues));
	await writeFile(path.join(out, 'script.json'), `${JSON.stringify(script, null, 2)}\n`);
	await writeFile(
		path.join(out, 'script.md'),
		[`# ${script.title || 'Voiceover script'}`, '', '| At | Line | On screen |', '| --- | --- | --- |', ...placed.map((c, i) => `| ${c.at.toFixed(2)} s | ${script.segments[i].text.replace(/\|/g, '/')} | ${script.segments[i].shows.replace(/\|/g, '/')} |`), ''].join('\n'),
	);

	// 5. post (optional)
	if (opts.post) {
		const r = await chat(opts.model, [{ role: 'user', content: postPrompt({ title: script.title, script: script.segments, brief, link: opts.postLink }) }], { reasoning_effort: 'low', response_format: { type: 'json_object' } });
		spend.chat += r.cost;
		const p = normalizePost(r.text);
		await writeFile(path.join(out, 'post.md'), `# X post draft\n\nPost (${xLength(p.post)} of 280 characters, URLs counted as 23):\n\n> ${p.post.replace(/\n/g, '\n> ')}\n\nReply (${xLength(p.reply)} of 280):\n\n> ${p.reply.replace(/\n/g, '\n> ')}\n\nA draft: read it against the video before you post.\n`);
	}

	const shifted = placed.filter((c) => c.shift > 0);
	const report = {
		video: path.resolve(opts.video), duration: round2(info.duration), voice: opts.voice, model: opts.model,
		lines: placed.map((c, i) => ({ at: c.at, planned: c.start, shift: c.shift, seconds: round2(c.duration), window: c.window, speed: c.speed, timing: c.estimated ? 'estimated' : 'exact', note: c.note || undefined, text: script.segments[i].text })),
		spend_usd: { chat: round4(spend.chat), tts: round4(spend.tts), total: round4(spend.chat + spend.tts) },
	};
	await writeFile(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);

	log('');
	log(`done   ${out}`);
	log(`       narrated.mp4    the draft with the voice${opts.music ? ' and ducked music' : ''}, ready to post`);
	log('       voiceover.wav   the voice alone, full length: drop it at 0:00 in your editor');
	log('       captions.srt    captions from the exact speech timings');
	log('       script.json     edit a line, then rerun with --script to re-voice without re-watching');
	if (opts.post) log('       post.md         a draft X post');
	if (shifted.length) log(`note   ${shifted.length} line(s) could not fit and start late: ${shifted.map((c) => `${c.start}s +${c.shift}s`).join(', ')}. Edit script.json and rerun with --script.`);
	log(`spend  about $${report.spend_usd.total.toFixed(4)} (Grok $${report.spend_usd.chat.toFixed(4)}, speech $${report.spend_usd.tts.toFixed(4)})`);
}

function normalizePost(text) {
	let j;
	try {
		j = JSON.parse(text);
	} catch {
		j = { post: text, reply: '' };
	}
	const clean = (s) => String(s || '').replace(/[\u2013\u2014]/g, ',').trim();
	return { post: clean(j.post), reply: clean(j.reply) };
}

function round4(n) {
	return Math.round(n * 10000) / 10000;
}

main().catch((e) => {
	console.error(`grok-voiceover: ${e.message}`);
	process.exit(1);
});
