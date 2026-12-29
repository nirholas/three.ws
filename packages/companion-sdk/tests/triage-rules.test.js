import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scoreByRules, defaultLine, decide, inQuietHours, shorten, LANE_BASELINE } from '../src/triage-rules.js';

const NOW = Date.parse('2025-03-10T12:00:00.000Z');
const inMinutes = (n) => new Date(NOW + n * 60_000).toISOString();
const meeting = (n) => ({ source_kind: 'calendar', title: 'Standup', occurs_at: inMinutes(n) });

describe('scoreByRules', () => {
	it('reports which signals fired, not just a number', () => {
		const verdict = scoreByRules({ source_kind: 'telegram', sender: 'Sarah', title: 'can you call me, it is urgent' });
		assert.ok(verdict.signals.includes('urgent_language'));
		assert.ok(verdict.signals.includes('direct_request'));
		assert.ok(verdict.importance > LANE_BASELINE.telegram);
	});

	it('interrupts for a one-time code from an unknown sender', () => {
		const verdict = scoreByRules({
			source_kind: 'email',
			sender_id: 'security@bank.example',
			title: 'Your verification code is 220913',
		});
		assert.equal(verdict.importance, 70);
	});

	it('keeps marketing below the floor even when it shouts', () => {
		const verdict = scoreByRules({
			source_kind: 'email',
			sender_id: 'noreply@deals.example',
			title: 'URGENT: limited time offer, sale ends tonight',
			body: 'Unsubscribe at any time.',
		});
		assert.ok(verdict.importance < 40);
	});

	it('gives each signal its own weight', () => {
		const email = (fields) => ({ source_kind: 'email', title: 'hello', ...fields });
		for (const [event, signal, importance] of [
			[email({}), undefined, 30],
			[email({ title: 'security code 1' }), 'security_code', 70],
			[email({ title: 'urgent' }), 'urgent_language', 52],
			[email({ title: 'call me' }), 'direct_request', 48],
			[email({ title: 'invoice' }), 'money', 44],
			[email({ title: 'your flight' }), 'logistics', 42],
			[email({ title: 'hello?' }), 'question', 36],
			[email({ title: 'webinar' }), 'bulk', 2],
			[email({ sender_id: 'noreply@example.test' }), 'unattended_sender', 10],
			[email({ priority_hint: 'high' }), 'device_high', 50],
			[email({ priority_hint: 'low' }), 'device_low', 10],
		]) {
			const verdict = scoreByRules(event);
			assert.deepEqual([verdict.signals, verdict.importance], [signal ? [signal] : [], importance], signal);
		}
	});

	it('gives an unknown lane the default baseline', () => {
		for (const lane of ['carrier-pigeon', 'constructor', undefined]) {
			assert.equal(scoreByRules({ source_kind: lane, title: 'hello' }).importance, 40);
		}
	});

	it('ranks a meeting by how close it is', () => {
		const score = (n) => scoreByRules(meeting(n), null, { now: NOW }).importance;
		assert.ok(score(3) > score(45));
		assert.ok(score(45) > score(1500));
	});

	it('does not announce a meeting that began long ago as starting now', () => {
		const old = scoreByRules(meeting(-1500), null, { now: NOW });
		assert.deepEqual(old.signals, []);
		assert.equal(old.line, 'Heads up, Standup is already under way or over.');
		assert.match(scoreByRules(meeting(-2), null, { now: NOW }).line, /starting now/);
	});

	it('recognises every form of reschedule', () => {
		for (const word of ['reschedule', 'reschedules', 'rescheduled', 'rescheduling']) {
			assert.deepEqual(scoreByRules({ title: `Please note: ${word}` }).signals, ['logistics'], word);
		}
	});

	it('adds a priority boost that was stored as text as a number', () => {
		const contact = { display_name: 'Sarah', priority_boost: '-20' };
		assert.equal(scoreByRules({ source_kind: 'telegram', title: 'hello' }, contact).importance, 40);
	});
});

describe('defaultLine', () => {
	it('says an email subject once when there is no body', () => {
		assert.equal(defaultLine({ source_kind: 'email', sender: 'Sarah', title: 'Lunch' }), 'Sarah emailed you: Lunch.');
		assert.equal(defaultLine({ source_kind: 'email', sender: 'Sarah', title: 'Lunch?' }), 'Sarah emailed you: Lunch?');
		assert.equal(
			defaultLine({ source_kind: 'email', sender: 'Sarah', title: 'Lunch', body: 'At noon' }),
			'Sarah emailed you: Lunch. At noon',
		);
	});

	it('gives event times in the person\'s timezone', () => {
		const line = (timezone) => decide(meeting(120), { now: NOW, settings: { timezone } }).line;
		assert.match(line('Asia/Tokyo'), /at 11:00\sPM/);
		assert.match(line('Europe/London'), /at 2:00\sPM/);
		assert.match(line('Not/AZone'), /at \d+:00\s[AP]M/);
	});
});

describe('decide', () => {
	const settings = { quiet_start: 22, quiet_end: 7, timezone: 'UTC' };

	it('speaks when the score clears the threshold', () => {
		const verdict = decide({ source_kind: 'bridge', title: 'Sarah is at the door', priority_hint: 'high' }, { threshold: 60, now: NOW });
		assert.equal(verdict.speak, true);
		assert.equal(verdict.quiet, false);
	});

	it('stays silent during quiet hours no matter how loud the message is', () => {
		const verdict = decide(
			{ source_kind: 'bridge', title: 'URGENT: emergency, call me now', priority_hint: 'high' },
			{ threshold: 60, settings, now: Date.parse('2025-03-10T03:00:00.000Z') },
		);
		assert.ok(verdict.importance > 60);
		assert.equal(verdict.quiet, true);
		assert.equal(verdict.speak, false);
	});

	it('respects a raised threshold', () => {
		const event = { source_kind: 'email', sender: 'A colleague', title: 'quick question about the deck' };
		assert.equal(decide(event, { threshold: 20, now: NOW }).speak, true);
		assert.equal(decide(event, { threshold: 90, now: NOW }).speak, false);
	});
});

describe('inQuietHours', () => {
	const at = (time) => new Date(`2025-03-10T${time}Z`);

	it('handles a window inside one day', () => {
		const settings = { quiet_start: 9, quiet_end: 17, timezone: 'UTC' };
		assert.equal(inQuietHours(settings, at('12:00:00')), true);
		assert.equal(inQuietHours(settings, at('18:00:00')), false);
	});

	it('accepts hours stored as text, and needs both', () => {
		assert.equal(inQuietHours({ quiet_start: '22', quiet_end: '7' }, at('23:30:00')), true);
		assert.equal(inQuietHours({ quiet_start: '9', quiet_end: '17' }, at('18:00:00')), false);
		for (const missing of [null, undefined, '']) {
			assert.equal(inQuietHours({ quiet_start: missing, quiet_end: 7 }, at('03:00:00')), false);
		}
	});

	it('treats an identical start and end as always quiet', () => {
		assert.equal(inQuietHours({ quiet_start: 5, quiet_end: 5, timezone: 'UTC' }, at('18:00:00')), true);
	});

	it('includes the first hour of the day on engines that print midnight as 24', (t) => {
		// Node 20 does this for hour12: false; newer versions do not.
		const Real = Intl.DateTimeFormat;
		t.after(() => { Intl.DateTimeFormat = Real; });
		Intl.DateTimeFormat = function DateTimeFormat(locale, options) {
			const real = new Real(locale, options);
			return { format: (date) => (options.hour12 === false ? real.format(date).replace(/^00$/, '24') : real.format(date)) };
		};
		const settings = { quiet_start: 0, quiet_end: 6, timezone: 'UTC' };
		assert.equal(inQuietHours(settings, at('00:30:00')), true);
		assert.equal(inQuietHours(settings, at('06:00:00')), false);
	});
});

describe('shorten', () => {
	it('never returns more than the cap', () => {
		for (const text of ['a'.repeat(500), 'some words '.repeat(50)]) {
			for (const max of [1, 40, 100, 220]) assert.ok(shorten(text, max).length <= max, `${max}`);
		}
		assert.equal(shorten('short', 100), 'short');
	});

	it('does not cut an emoji in half', () => {
		assert.equal(shorten('😀'.repeat(10), 8), '😀😀😀…');
	});
});
