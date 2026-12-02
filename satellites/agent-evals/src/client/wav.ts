/** The rate three.ws's recognizer works at. */
export const SPEECH_RATE = 16_000;

export interface DecodedWav {
	/** Mono samples, each -1 to 1. */
	samples: Float32Array;
	sampleRate: number;
}

/** Reads a PCM (16-bit, 24-bit, 32-bit) or float32 WAV file and mixes it down to mono. */
export function decodeWav(bytes: Uint8Array): DecodedWav {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const tag = (offset: number): string =>
		String.fromCharCode(
			view.getUint8(offset),
			view.getUint8(offset + 1),
			view.getUint8(offset + 2),
			view.getUint8(offset + 3),
		);
	if (bytes.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') {
		throw new Error('not a WAV file: missing RIFF/WAVE header');
	}
	let format: { code: number; channels: number; rate: number; bits: number } | null = null;
	let data: { offset: number; length: number } | null = null;
	let offset = 12;
	while (offset + 8 <= bytes.byteLength) {
		const id = tag(offset);
		const declared = view.getUint32(offset + 4, true);
		const body = offset + 8;
		const size = Math.min(declared, bytes.byteLength - body);
		if (id === 'fmt ') {
			let code = view.getUint16(body, true);
			if (code === 0xfffe && size >= 26) code = view.getUint16(body + 24, true);
			format = {
				code,
				channels: view.getUint16(body + 2, true),
				rate: view.getUint32(body + 4, true),
				bits: view.getUint16(body + 14, true),
			};
		} else if (id === 'data') {
			data = { offset: body, length: size };
			break;
		}
		offset = body + size + (size % 2);
	}
	if (!format) throw new Error('not a WAV file: no fmt chunk');
	if (!data) throw new Error('not a WAV file: no data chunk');
	const { code, channels, rate, bits } = format;
	const bytesPerSample = bits / 8;
	const isPcm = code === 1 && (bits === 16 || bits === 24 || bits === 32);
	const isFloat = code === 3 && bits === 32;
	if (!isPcm && !isFloat)
		throw new Error(`unsupported WAV encoding: format ${String(code)}, ${String(bits)} bits`);
	if (channels < 1) throw new Error('not a WAV file: zero channels');
	const frames = Math.floor(data.length / (bytesPerSample * channels));
	const samples = new Float32Array(frames);
	const read = (at: number): number => {
		if (isFloat) return view.getFloat32(at, true);
		if (bits === 16) return view.getInt16(at, true) / 0x8000;
		if (bits === 24) {
			const v = view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getInt8(at + 2) << 16);
			return v / 0x800000;
		}
		return view.getInt32(at, true) / 0x80000000;
	};
	for (let frame = 0; frame < frames; frame += 1) {
		let sum = 0;
		for (let channel = 0; channel < channels; channel += 1) {
			sum += read(data.offset + (frame * channels + channel) * bytesPerSample);
		}
		samples[frame] = sum / channels;
	}
	return { samples, sampleRate: rate };
}

/** Averages `samples` from `fromRate` down to `toRate`; a rate at or below `toRate` is kept. */
export function downsample(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
	if (fromRate <= toRate) return samples;
	const ratio = fromRate / toRate;
	const length = Math.floor(samples.length / ratio);
	const out = new Float32Array(length);
	for (let i = 0; i < length; i += 1) {
		const start = Math.floor(i * ratio);
		const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
		let sum = 0;
		for (let j = start; j < end; j += 1) sum += samples[j] ?? 0;
		out[i] = end > start ? sum / (end - start) : 0;
	}
	return out;
}

/** A mono 16-bit PCM WAV file of `samples` (each -1 to 1) at `sampleRate`. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
	const bytes = new Uint8Array(44 + samples.length * 2);
	const view = new DataView(bytes.buffer);
	const ascii = (offset: number, text: string): void => {
		for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
	};
	ascii(0, 'RIFF');
	view.setUint32(4, 36 + samples.length * 2, true);
	ascii(8, 'WAVE');
	ascii(12, 'fmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	ascii(36, 'data');
	view.setUint32(40, samples.length * 2, true);
	for (let i = 0; i < samples.length; i += 1) {
		const sample = Math.max(-1, Math.min(1, samples[i] ?? 0));
		view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
	}
	return bytes;
}

/** Any supported WAV, as the 16 kHz mono 16-bit file /api/asr expects. */
export function toSpeechWav(bytes: Uint8Array): Uint8Array {
	const { samples, sampleRate } = decodeWav(bytes);
	return encodeWav(downsample(samples, sampleRate, SPEECH_RATE), Math.min(sampleRate, SPEECH_RATE));
}
