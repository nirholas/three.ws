// Tests for Wonder's read-aloud (src/wonder/speech.js). The rule that
// matters most: a voice that runs on a remote server is never used, because
// Wonder promises that nothing a child does leaves the device.

import { describe, it, expect, vi } from 'vitest';
import { pickLocalVoice, questionSpeech, createReader } from '../src/wonder/speech.js';

const voice = (name, lang, localService, extra = {}) => ({ name, lang, localService, ...extra });

function fakeSynth(voices) {
	const listeners = new Set();
	return {
		voices,
		spoken: [],
		cancel: vi.fn(),
		speak(u) {
			this.spoken.push(u);
		},
		getVoices() {
			return this.voices;
		},
		addEventListener(type, fn) {
			if (type === 'voiceschanged') listeners.add(fn);
		},
		removeEventListener(type, fn) {
			listeners.delete(fn);
		},
		fire() {
			for (const fn of listeners) fn();
		},
		listenerCount: () => listeners.size,
	};
}

class FakeUtterance {
	constructor(text) {
		this.text = text;
	}
}

describe('pickLocalVoice', () => {
	it('never picks a remote voice, even when it is the only English one', () => {
		expect(pickLocalVoice([voice('Google US English', 'en-US', false), voice('Thomas', 'fr-FR', true)])).toBeNull();
	});

	it('prefers an exact language match, then the default voice of the same language', () => {
		const voices = [voice('Daniel', 'en-GB', true), voice('Samantha', 'en-US', true, { default: true }), voice('Google US English', 'en-US', false)];
		expect(pickLocalVoice(voices, 'en-US').name).toBe('Samantha');
		expect(pickLocalVoice(voices, 'en').name).toBe('Samantha');
		expect(pickLocalVoice([voice('Daniel', 'en_GB', true)], 'en-GB').name).toBe('Daniel');
	});

	it('handles no voices at all', () => {
		expect(pickLocalVoice([])).toBeNull();
		expect(pickLocalVoice(undefined)).toBeNull();
	});
});

describe('questionSpeech', () => {
	it('reads the question and every choice', () => {
		expect(questionSpeech('Which way does the gas go?', ['Down', 'Up', 'Sideways'])).toBe('Which way does the gas go? Is it: Down, Up, or Sideways?');
		expect(questionSpeech('Ready?', ['Yes'])).toBe('Ready? Is it: Yes?');
		expect(questionSpeech('Just a question', [])).toBe('Just a question');
	});
});

describe('createReader', () => {
	it('is unavailable with only remote voices, and speaks nothing', () => {
		const synth = fakeSynth([voice('Google US English', 'en-US', false)]);
		const reader = createReader({ synth, Utterance: FakeUtterance });
		expect(reader.available).toBe(false);
		expect(reader.speak('Hello')).toBe(false);
		expect(synth.spoken).toEqual([]);
	});

	it('speaks with the on-device voice and cancels what was playing first', () => {
		const local = voice('Samantha', 'en-US', true);
		const synth = fakeSynth([voice('Google US English', 'en-US', false), local]);
		const reader = createReader({ synth, Utterance: FakeUtterance });
		expect(reader.speak('  Push down,\n go up  ')).toBe(true);
		expect(synth.cancel).toHaveBeenCalled();
		expect(synth.spoken).toHaveLength(1);
		expect(synth.spoken[0].text).toBe('Push down, go up');
		expect(synth.spoken[0].voice).toBe(local);
		expect(reader.speak('   ')).toBe(false);
	});

	it('reports a voice that loads later, and stops listening when disposed', () => {
		const synth = fakeSynth([]);
		const onChange = vi.fn();
		const reader = createReader({ synth, Utterance: FakeUtterance, onChange });
		expect(reader.available).toBe(false);
		synth.voices = [voice('Samantha', 'en-US', true)];
		synth.fire();
		expect(onChange).toHaveBeenLastCalledWith(true);
		expect(reader.available).toBe(true);
		reader.dispose();
		expect(synth.listenerCount()).toBe(0);
	});

	it('works in a browser with no speech support at all', () => {
		const reader = createReader({ synth: undefined, Utterance: undefined });
		expect(reader.available).toBe(false);
		expect(reader.speak('Hi')).toBe(false);
		expect(() => reader.stop()).not.toThrow();
	});
});
