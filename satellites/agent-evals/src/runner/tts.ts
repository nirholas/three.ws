import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ThreeWsClient } from '../client/threeWs.ts';
import { toSpeechWav } from '../client/wav.ts';
import type { RunConfig, TestRow } from '../core/types.ts';

async function loadAudio(source: string, signal: AbortSignal | undefined): Promise<Uint8Array> {
	if (/^https?:\/\//i.test(source)) {
		const response = await fetch(source, { signal });
		if (!response.ok) throw new Error(`could not fetch ${source}: ${String(response.status)}`);
		return new Uint8Array(await response.arrayBuffer());
	}
	return new Uint8Array(await readFile(source));
}

/**
 * The 16 kHz mono WAV a voice turn sends to /api/asr. The row's own `audio_url` wins; otherwise the
 * provider makes it: `three-ws` speaks the line through /api/tts/speak, `file` reads
 * `<ttsDir>/<test_id>.wav`.
 */
export async function voiceTurnAudio(
	row: TestRow,
	client: ThreeWsClient,
	config: Pick<RunConfig, 'ttsProvider' | 'ttsVoice' | 'ttsDir'>,
	signal?: AbortSignal,
): Promise<Uint8Array> {
	if (row.audio_url) return toSpeechWav(await loadAudio(row.audio_url, signal));
	if (config.ttsProvider === 'file') {
		if (!config.ttsDir) throw new Error('the file TTS provider needs a ttsDir');
		return toSpeechWav(await loadAudio(join(config.ttsDir, `${row.test_id}.wav`), signal));
	}
	const spoken = await client.speak(row.input_text, config.ttsVoice, signal);
	return toSpeechWav(spoken.audio);
}
