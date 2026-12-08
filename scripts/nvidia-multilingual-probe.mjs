#!/usr/bin/env node
// Live probe for the multilingual talking avatar (docs/multilingual-avatar.md).
//
//   node scripts/nvidia-multilingual-probe.mjs           # print the table and JSON
//   node scripts/nvidia-multilingual-probe.mjs --json    # JSON only
//
// For every language the Magpie lane maps (api/_lib/tts-nvidia.js):
//   1. reads the voices the live model reports (Riva GetRivaSynthesisConfig),
//   2. synthesizes one short native sentence with the language's own voice,
//   3. transcribes that audio back through an NVIDIA Riva ASR function that
//      hears the language (api/_lib/asr-nvidia.js), and scores the transcript
//      against the sentence with chrF so "it answered" also means "it is
//      intelligible". The recognizer is looked up by NAME in the account's live
//      NVCF function list (ids rotate): the Parakeet multilingual model for
//      most languages, and Whisper large v3 (fed 16 kHz audio) for Mandarin and
//      Vietnamese, which the Parakeet multilingual model rejects and whose
//      dedicated Parakeet CTC functions answer offline requests with
//      INVALID_ARGUMENT.
// The supported set in api/_lib/speak-languages.js is copied from this output,
// with the probe date. Needs NVIDIA_API_KEY in the environment or .env.local;
// read the production value with `node scripts/read-service-env.mjs '^NAME$' --raw`.

import { config as dotenv } from 'dotenv';
import { createRequire } from 'node:module';

dotenv({ path: new URL('../.env.local', import.meta.url) });

const jsonOnly = process.argv.includes('--json');
if (!process.env.NVIDIA_API_KEY) {
	console.error('[probe] NVIDIA_API_KEY missing: cannot probe the live lane');
	process.exit(1);
}

const require = createRequire(import.meta.url);
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const { default: rivaDescriptor } = await import('../api/_lib/riva-protos/descriptor.js');
const { synthesizeNvidiaTts, MAGPIE_FUNCTION_ID, NVIDIA_TTS_HOST } = await import('../api/_lib/tts-nvidia.js');
const { transcribeNvidiaAsr, parseWav } = await import('../api/_lib/asr-nvidia.js');
const { PROBE_SENTENCES, magpieVoiceFor } = await import('../api/_lib/speak-languages.js');
const { chrfScore } = await import('../api/_lib/translation-check.js');

function listVoices() {
	const def = protoLoader.fromJSON(rivaDescriptor, { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
	const pkg = grpc.loadPackageDefinition(def);
	const client = new pkg.nvidia.riva.tts.RivaSpeechSynthesis(NVIDIA_TTS_HOST, grpc.credentials.createSsl());
	const md = new grpc.Metadata();
	md.set('function-id', MAGPIE_FUNCTION_ID);
	md.set('authorization', `Bearer ${process.env.NVIDIA_API_KEY}`);
	return new Promise((resolve, reject) => {
		client.getRivaSynthesisConfig({}, md, { deadline: new Date(Date.now() + 20_000) }, (err, res) => {
			client.close();
			if (err) return reject(err);
			const voices = new Set();
			for (const m of res?.model_config || []) {
				const p = m.parameters || {};
				const sub = String(p.subvoices || '')
					.split(',')
					.map((s) => s.split(':')[0].trim())
					.filter(Boolean);
				for (const s of sub) voices.add(`${p.voice_name}.${s}`);
			}
			resolve([...voices].sort());
		});
	});
}

// Recognizer per language, by NVCF function name, and the language code it takes.
const ASR_BY_LANGUAGE = {
	'zh-CN': { name: 'ai-whisper-large-v3', language: 'zh', sampleRateHz: 16000 },
	'vi-VN': { name: 'ai-whisper-large-v3', language: 'vi', sampleRateHz: 16000 },
	'es-US': { name: 'ai-parakeet-1_1b-rnnt-multilingual-asr', language: 'es-ES' },
};
const ASR_DEFAULT = 'ai-parakeet-1_1b-rnnt-multilingual-asr';
const ASR_ENGLISH = 'ai-parakeet-ctc-1_1b-asr';

async function nvcfFunctions() {
	const res = await fetch('https://api.nvcf.nvidia.com/v2/nvcf/functions', {
		headers: { authorization: `Bearer ${process.env.NVIDIA_API_KEY}` },
		signal: AbortSignal.timeout(20_000),
	});
	if (!res.ok) throw new Error(`NVCF function list answered ${res.status}`);
	const body = await res.json();
	const byName = new Map();
	for (const f of body.functions || []) {
		if (f.status === 'ACTIVE' && !byName.has(f.name)) byName.set(f.name, f.id);
	}
	return byName;
}

function asrFor(language, functions) {
	const pick = ASR_BY_LANGUAGE[language] || {
		name: language.startsWith('en') ? ASR_ENGLISH : ASR_DEFAULT,
		language,
	};
	const id = functions.get(pick.name);
	return id ? { ...pick, id } : null;
}

// Nearest-sample resample of 16-bit mono PCM, enough for a recognizer check.
function resample(pcm, fromHz, toHz) {
	if (!toHz || toHz === fromHz) return { pcm, sampleRateHz: fromHz };
	const n = pcm.length / 2;
	const ratio = fromHz / toHz;
	const m = Math.floor(n / ratio);
	const out = Buffer.alloc(m * 2);
	for (let i = 0; i < m; i++) out.writeInt16LE(pcm.readInt16LE(Math.min(n - 1, Math.floor(i * ratio)) * 2), i * 2);
	return { pcm: out, sampleRateHz: toHz };
}

const probedAt = new Date().toISOString();
let functions = new Map();
try {
	functions = await nvcfFunctions();
} catch (e) {
	console.error(`[probe] ${e.message}: transcript check skipped`);
}
let voices = [];
try {
	voices = await listVoices();
} catch (e) {
	console.error(`[probe] voice list failed: gRPC ${e.code} ${e.details || e.message}`);
}

const rows = [];
for (const [language, sentence] of Object.entries(PROBE_SENTENCES)) {
	const voiceName = magpieVoiceFor(language);
	const row = { language, voiceName, voiceListed: voices.length ? voices.includes(voiceName) : null, sentence };
	const t0 = Date.now();
	try {
		const out = await synthesizeNvidiaTts({ text: sentence, voice: voiceName, language, format: 'wav', timeoutMs: 30_000 });
		row.ttsMs = Date.now() - t0;
		row.audioSec = Number(((out.audio.length - 44) / (out.sampleRateHz * 2)).toFixed(2));
		row.tts = 'ok';
		const asr = asrFor(language, functions);
		if (asr) {
			row.asrModel = asr.name;
			try {
				const wav = parseWav(out.audio);
				const heard = await transcribeNvidiaAsr({
					audio: wav.pcm,
					encoding: 'LINEAR_PCM',
					sampleRateHz: wav.sampleRateHz,
					language: asr.language,
					functionId: asr.id,
				});
				row.transcript = heard.text;
				row.transcriptChrF = Number(chrfScore(sentence, heard.text).toFixed(1));
			} catch (e) {
				row.transcript = null;
				row.asrError = e.code || e.message;
			}
		} else {
			row.transcript = null;
			row.asrError = 'no_recognizer_for_language';
		}
	} catch (e) {
		row.ttsMs = Date.now() - t0;
		row.tts = 'error';
		row.error = `${e.code || 'error'}: ${e.message}`;
	}
	rows.push(row);
}

const result = { probedAt, model: 'magpie-tts-multilingual', functionId: MAGPIE_FUNCTION_ID, voices, rows };
if (!jsonOnly) {
	console.log(`Magpie multilingual probe, ${probedAt}`);
	console.log(`Voices reported by the live model: ${voices.length}`);
	for (const r of rows) {
		console.log(
			`${r.language.padEnd(6)} ${r.tts.padEnd(5)} ${String(r.ttsMs).padStart(5)} ms ${String(r.audioSec ?? '-').padStart(5)} s  voice ${r.voiceName}${r.voiceListed === false ? ' (NOT LISTED)' : ''}  ` +
				(r.transcript != null ? `asr chrF ${r.transcriptChrF}: "${r.transcript}"` : `asr: ${r.asrError || r.error}`),
		);
	}
}
console.log(JSON.stringify(result, null, jsonOnly ? 2 : 0));
process.exit(rows.every((r) => r.tts === 'ok') ? 0 : 2);
