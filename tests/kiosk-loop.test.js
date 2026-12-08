// The kiosk clock behind /audio2face?kiosk=1: attract lines when the booth is
// quiet, and a reset that clears the last visitor's conversation. The 2026-12-08
// soak found the reset never fired: every attract line ended in the page's
// settle step, which counted as booth activity, so with a line every 45 s the
// quiet never reached 75 s. The re-run found it again for replayed attract
// lines: the speech player's last "not speaking" report lands after the page
// clears its attract flag.
import { describe, it, expect } from 'vitest';
import { createKioskLoop, KIOSK_TIMING } from '../src/voice/kiosk-loop.js';

const ATTRACT_LINE_MS = 5_000;

// Drive the loop a second at a time the way the page does. The speech player
// reports "speaking" when an attract line starts, "not speaking" when its audio
// ends (the attract flag still set), and "not speaking" once more a frame later
// when the mouth rests, by which time the page has cleared the attract flag.
function simulate({ seconds, turnEndsAt = 10_000 }) {
	const loop = createKioskLoop();
	loop.start(0);
	let hasConversation = false;
	let attracting = false;
	let speakingUntil = 0;
	let restAt = 0;
	const events = [];
	for (let now = 1000; now <= seconds * 1000; now += 1000) {
		if (now === turnEndsAt) {
			hasConversation = true;
			loop.activity(now);
		}
		if (speakingUntil && now === speakingUntil) {
			loop.speech(now, { speaking: false, attracting });
			attracting = false;
			speakingUntil = 0;
			restAt = now + 1000;
		}
		if (restAt && now === restAt) {
			loop.speech(now, { speaking: false, attracting });
			restAt = 0;
		}
		const speaking = now < speakingUntil;
		for (const a of loop.tick(now, { busy: speaking, attracting, hasConversation })) {
			events.push([a, now]);
			if (a === 'reset') hasConversation = false;
			if (a === 'attract') {
				attracting = true;
				loop.speech(now, { speaking: true, attracting });
				speakingUntil = now + ATTRACT_LINE_MS;
			}
		}
	}
	return events;
}

describe('kiosk loop', () => {
	it('speaks the first attract line after 30 s of quiet', () => {
		const events = simulate({ seconds: 60, turnEndsAt: 10_000 });
		expect(events[0]).toEqual(['attract', 10_000 + KIOSK_TIMING.attractAfterMs + 1000]);
	});

	it('clears the last visitor even while attract lines keep playing', () => {
		const events = simulate({ seconds: 200, turnEndsAt: 10_000 });
		const resets = events.filter(([a]) => a === 'reset');
		expect(resets).toHaveLength(1);
		// Within one attract line of the 75 s mark (a speaking avatar defers it).
		expect(resets[0][1]).toBeGreaterThan(10_000 + KIOSK_TIMING.resetAfterMs);
		expect(resets[0][1]).toBeLessThanOrEqual(10_000 + KIOSK_TIMING.resetAfterMs + ATTRACT_LINE_MS + 1000);
	});

	it('keeps attracting every 45 s after the reset', () => {
		const attracts = simulate({ seconds: 300 }).filter(([a]) => a === 'attract').map(([, t]) => t);
		expect(attracts.length).toBeGreaterThanOrEqual(5);
		for (let i = 1; i < attracts.length; i++) expect(attracts[i] - attracts[i - 1]).toBeGreaterThan(KIOSK_TIMING.attractEveryMs);
	});

	it('a visitor press restarts the quiet clock', () => {
		const loop = createKioskLoop();
		loop.start(0);
		loop.activity(10_000);
		loop.activity(70_000);
		expect(loop.tick(99_000, { hasConversation: true })).toEqual([]);
		expect(loop.tick(101_000, { hasConversation: true })).toEqual(['attract']);
		expect(loop.tick(147_000, { hasConversation: true })).toEqual(['reset', 'attract']);
	});

	it('the end of a visitor reply restarts the quiet clock; repeated silent reports do not', () => {
		const loop = createKioskLoop();
		loop.start(0);
		expect(loop.speech(5_000, { speaking: true })).toBe(false);
		expect(loop.speech(20_000, { speaking: false })).toBe(true);
		expect(loop.speech(40_000, { speaking: false })).toBe(false);
		expect(loop.tick(50_000, { hasConversation: true })).toEqual([]);
		expect(loop.tick(51_000, { hasConversation: true })).toEqual(['attract']);
		expect(loop.tick(97_000, { hasConversation: true })).toEqual(['reset', 'attract']);
	});

	it('does nothing while a turn runs or the avatar speaks', () => {
		const loop = createKioskLoop();
		loop.start(0);
		expect(loop.tick(500_000, { busy: true, hasConversation: true })).toEqual([]);
	});
});
