import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMING, SpeechDetector } from './speechDetector';

const CHUNK_MS = 40;

function run(detector: SpeechDetector, level: number, ms: number) {
  const events = [];
  for (let at = 0; at < ms; at += CHUNK_MS) {
    const event = detector.feed(level, CHUNK_MS);
    if (event) events.push(event);
  }
  return events;
}

describe('SpeechDetector', () => {
  it('starts after loud audio holds for the start time, and ends after the quiet time', () => {
    const detector = new SpeechDetector();
    expect(run(detector, 0.001, 400)).toEqual([]);
    expect(detector.feed(0.2, CHUNK_MS)).toBeNull();
    expect(detector.feed(0.2, CHUNK_MS)).toBeNull();
    expect(detector.feed(0.2, CHUNK_MS)).toBe('start');
    expect(detector.inSpeech).toBe(true);
    expect(run(detector, 0.2, 400)).toEqual([]);
    expect(run(detector, 0.001, DEFAULT_TIMING.endMs - CHUNK_MS)).toEqual([]);
    expect(detector.feed(0.001, CHUNK_MS)).toBe('end');
    expect(detector.inSpeech).toBe(false);
  });

  it('does not end on a short pause between words', () => {
    const detector = new SpeechDetector();
    run(detector, 0.2, 200);
    expect(run(detector, 0.001, 400)).toEqual([]);
    expect(run(detector, 0.2, 200)).toEqual([]);
    expect(detector.inSpeech).toBe(true);
  });

  it('ignores a click shorter than the start time', () => {
    const detector = new SpeechDetector();
    expect(run(detector, 0.3, 80)).toEqual([]);
    expect(run(detector, 0.001, 200)).toEqual([]);
    expect(detector.inSpeech).toBe(false);
  });

  it('learns a noisy room, so its hum is not speech but a voice over it is', () => {
    const detector = new SpeechDetector();
    // A steady hum just over the minimum threshold first counts as speech...
    expect(run(new SpeechDetector(), 0.02, 400)).toEqual(['start']);
    // ...but a detector that heard the room settle low, then the hum rise slowly, learns it.
    for (let level = 0.001; level < 0.02; level += 0.0005) run(detector, level, 200);
    expect(run(detector, 0.02, 400)).toEqual([]);
    expect(detector.threshold()).toBeGreaterThan(0.02);
    expect(run(detector, 0.2, 200)).toEqual(['start']);
  });

  it('ends a question that runs past the longest allowed, and hears talk that goes on as the next', () => {
    const detector = new SpeechDetector({ startMs: 40, endMs: 500, maxMs: 1000 });
    expect(run(detector, 0.2, 1000)).toEqual(['start', 'end']);
    expect(run(detector, 0.2, 80)).toEqual(['start']);
  });

  it('counts the speech so far, and forgets it on reset', () => {
    const detector = new SpeechDetector();
    run(detector, 0.2, 400);
    expect(detector.speechMs).toBe(400);
    detector.reset();
    expect(detector.inSpeech).toBe(false);
    expect(detector.speechMs).toBe(0);
  });
});
