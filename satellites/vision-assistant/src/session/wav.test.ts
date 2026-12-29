import { describe, expect, it } from 'vitest';
import { SPEECH_RATE, concat, downsample, encodeWav, rms } from './wav';

describe('wav', () => {
  it('averages 48 kHz down to the speech rate', () => {
    const samples = new Float32Array([0.3, 0.3, 0.3, -0.6, -0.6, -0.6, 0.9]);
    expect(Array.from(downsample(samples, 48_000, SPEECH_RATE))).toEqual([
      expect.closeTo(0.3),
      expect.closeTo(-0.6),
    ]);
  });

  it('keeps a rate already at or below the speech rate', () => {
    const samples = new Float32Array([0.1, 0.2]);
    expect(downsample(samples, 16_000, SPEECH_RATE)).toBe(samples);
    expect(downsample(samples, 8_000, SPEECH_RATE)).toBe(samples);
  });

  it('joins chunks in order', () => {
    expect(
      Array.from(concat([new Float32Array([1, 2]), new Float32Array([]), new Float32Array([3])])),
    ).toEqual([1, 2, 3]);
  });

  it('writes a mono 16-bit PCM WAV file that a decoder can read', () => {
    const bytes = encodeWav(new Float32Array([0, 1, -1, 2, -0.5]), SPEECH_RATE);
    const view = new DataView(bytes.buffer);
    const text = (offset: number) => new TextDecoder().decode(bytes.slice(offset, offset + 4));
    expect(bytes.byteLength).toBe(44 + 10);
    expect([text(0), text(8), text(12), text(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(view.getUint32(4, true)).toBe(36 + 10);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint32(28, true)).toBe(32_000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(10);
    // Out-of-range samples clip instead of wrapping.
    expect([0, 1, 2, 3, 4].map((i) => view.getInt16(44 + i * 2, true))).toEqual([
      0, 32767, -32768, 32767, -16384,
    ]);
  });

  it('measures loudness as root mean square', () => {
    expect(rms(new Float32Array([]))).toBe(0);
    expect(rms(new Float32Array([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5);
  });
});
