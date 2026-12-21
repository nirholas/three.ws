// Tour video export (src/anatomy/recorder.js): the pure pieces that decide the
// file format, how the spoken text is cut into subtitle cards, and how long a
// step without narration is held.

import { describe, it, expect } from 'vitest';
import {
	pickVideoType,
	subtitleCards,
	cardAt,
	readingTime,
	planTour,
	silentStepsNote,
} from '../src/anatomy/recorder.js';

const measure = (t) => t.length * 10; // 10 px per character

describe('pickVideoType', () => {
	it('prefers H.264 MP4 with in-band parameter sets (avc3) and AAC', () => {
		expect(pickVideoType((t) => t.startsWith('video/mp4'))).toEqual({
			mime: 'video/mp4;codecs=avc3.640028,mp4a.40.2',
			ext: 'mp4',
		});
	});
	it('takes avc3 with Opus where AAC is missing (Chromium)', () => {
		expect(pickVideoType((t) => /opus|webm/.test(t))).toEqual({
			mime: 'video/mp4;codecs=avc3.640028,opus',
			ext: 'mp4',
		});
	});
	it('falls back to avc1 where avc3 is not offered', () => {
		expect(pickVideoType((t) => t.startsWith('video/mp4;codecs=avc1'))).toEqual({
			mime: 'video/mp4;codecs=avc1.640028,mp4a.40.2',
			ext: 'mp4',
		});
	});
	it('prefers WebM over a bare video/mp4 of unknown codecs', () => {
		expect(pickVideoType((t) => t === 'video/mp4' || t.startsWith('video/webm'))).toEqual({
			mime: 'video/webm;codecs=vp9,opus',
			ext: 'webm',
		});
	});
	it('uses a bare video/mp4 when it is all there is (Safari)', () => {
		expect(pickVideoType((t) => t === 'video/mp4')).toEqual({ mime: 'video/mp4', ext: 'mp4' });
	});
	it('falls back to WebM with Opus audio', () => {
		expect(pickVideoType((t) => t === 'video/webm;codecs=vp9,opus')).toEqual({
			mime: 'video/webm;codecs=vp9,opus',
			ext: 'webm',
		});
	});
	it('returns null when nothing is recordable, even if the check throws', () => {
		expect(pickVideoType(() => false)).toBeNull();
		expect(
			pickVideoType(() => {
				throw new Error('nope');
			}),
		).toBeNull();
	});
});

describe('subtitleCards', () => {
	it('keeps every word, in order, within the width and line limit', () => {
		const text =
			'Liquid oxygen and methane enter the preburners, where a small part of each burns to drive the turbopumps. The rest flows to the main chamber. Both sides burn fully, so nothing is dumped overboard.';
		const cards = subtitleCards(text, measure, 300, 2);
		expect(cards.flatMap((c) => c.lines).join(' ')).toBe(text);
		for (const c of cards) {
			expect(c.lines.length).toBeLessThanOrEqual(2);
			for (const l of c.lines) expect(measure(l)).toBeLessThanOrEqual(300);
			expect(c.weight).toBe(c.lines.join(' ').length);
		}
	});
	it('starts a new card after a sentence of real length', () => {
		const cards = subtitleCards(
			'The turbopump spins up to full speed in under a second. Then fuel flows.',
			measure,
			600,
			2,
		);
		expect(cards.map((c) => c.lines.join(' '))).toEqual([
			'The turbopump spins up to full speed in under a second.',
			'Then fuel flows.',
		]);
	});
	it('lets a short sentence share a card with the next', () => {
		const cards = subtitleCards('It burns. Then fuel flows.', measure, 600, 2);
		expect(cards.map((c) => c.lines.join(' '))).toEqual(['It burns. Then fuel flows.']);
	});
	it('handles empty text', () => {
		expect(subtitleCards('', measure, 300)).toEqual([]);
		expect(subtitleCards(null, measure, 300)).toEqual([]);
	});
});

describe('cardAt', () => {
	const cards = [
		{ lines: ['a'], weight: 10 },
		{ lines: ['b'], weight: 30 },
	];
	it('times cards by their share of the text', () => {
		expect(cardAt(cards, 0, 4).lines[0]).toBe('a');
		expect(cardAt(cards, 0.9, 4).lines[0]).toBe('a');
		expect(cardAt(cards, 1.1, 4).lines[0]).toBe('b');
		expect(cardAt(cards, 99, 4).lines[0]).toBe('b');
		expect(cardAt(cards, -1, 4).lines[0]).toBe('a');
	});
	it('returns null without cards', () => {
		expect(cardAt([], 1, 4)).toBeNull();
	});
});

describe('readingTime', () => {
	it('holds short steps long enough to read and caps long ones', () => {
		expect(readingTime('Two words')).toBe(3.5);
		expect(readingTime(Array(26).fill('w').join(' '))).toBeCloseTo(10);
		expect(readingTime(Array(400).fill('w').join(' '))).toBe(14);
	});
});

describe('planTour', () => {
	it('lays the intro, each step and the outro end to end', () => {
		const { segments, total } = planTour([{ seconds: 2 }, { seconds: 5 }], {
			intro: 1,
			lead: 0.5,
			tail: 0.25,
			outro: 2,
		});
		expect(segments).toEqual([
			{ kind: 'intro', start: 0, end: 1 },
			{ kind: 'step', step: 0, start: 1, speech: 1.5, seconds: 2, end: 3.75 },
			{ kind: 'step', step: 1, start: 3.75, speech: 4.25, seconds: 5, end: 9.5 },
			{ kind: 'outro', start: 9.5, end: 11.5 },
		]);
		expect(total).toBe(11.5);
	});
	it('still has an intro and outro without steps', () => {
		expect(planTour([], { intro: 1, outro: 2 }).total).toBe(3);
	});
});

describe('silentStepsNote', () => {
	it('says nothing when every step was narrated', () => {
		expect(silentStepsNote([], 5)).toBe('');
	});
	it('names the steps that are silent', () => {
		expect(silentStepsNote([2], 5)).toBe(' Narration failed for step 3, so it is silent.');
		expect(silentStepsNote([0, 3], 5)).toBe(' Narration failed for steps 1, 4, so they are silent.');
	});
	it('says the video has no voice when no step was narrated', () => {
		expect(silentStepsNote([0, 1, 2], 3)).toMatch(/subtitles and no voice/);
	});
});
