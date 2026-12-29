// Is this message worth interrupting a person for?
//
// Fixed rules only: no model, no key, no network. Scores are 0 to 100:
//    0-39  it can wait
//   40-69  worth a glance
//  70-100  interrupt the person now

const URGENT = /\b(urgent|asap|emergency|immediately|right now|deadline|overdue|final notice|action required|time sensitive)\b/i;
const PERSONAL = /\b(call me|text me|ring me|where are you|are you (there|around|free)|need you|help|i'?m outside|on my way|pick me up)\b/i;
const MONEY = /\b(payment|invoice|refund|charge|declined|fraud|unauthorized|wire|transfer|past due|receipt)\b/i;
const SECURITY = /\b(verification code|security code|one[- ]time|2fa|otp|password reset|sign[- ]?in attempt|suspicious login)\b/i;
const LOGISTICS = /\b(flight|gate|delayed|cancell?ed|reschedul(?:e|es|ed|ing)|boarding|delivery|arriving|appointment)\b/i;
const BULK = /\b(unsubscribe|newsletter|promotion|sale ends|% off|limited time offer|no[- ]reply|noreply|marketing|webinar|survey)\b/i;
const UNATTENDED = /^(no[- ]?reply|do[- ]?not[- ]?reply|notifications?|updates?|info|newsletter)@/i;

/**
 * Where each lane starts before any signal is read. A calendar entry is on the
 * person's own calendar, so it opens higher than a stranger's email, which
 * opens near the floor.
 */
export const LANE_BASELINE = {
	telegram: 42,
	email: 30,
	calendar: 55,
	bridge: 45,
	sms: 45,
	slack: 38,
	discord: 34,
	webhook: 40,
};

export const DEFAULT_BASELINE = 40;

export function clampScore(n) {
	return Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
}

/** Trim any message to something a person can hear in one breath. */
export function shorten(text, max = 220) {
	const flat = String(text || '').replace(/\s+/g, ' ').trim();
	if (flat.length <= max) return flat;
	// One character is kept for the ellipsis, and an emoji is never cut in half.
	const room = Math.max(0, max - 1);
	const cut = flat.slice(0, room).replace(/[\uD800-\uDBFF]$/, '');
	const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf(', '), cut.lastIndexOf(' '));
	return `${cut.slice(0, stop > 60 ? stop : room).trim()}…`;
}

export function minutesUntil(when, now = Date.now()) {
	if (!when) return null;
	const ts = when instanceof Date ? when.getTime() : Date.parse(when);
	if (Number.isNaN(ts)) return null;
	return (ts - now) / 60000;
}

// An event that began more than this many minutes ago is no longer news.
const STARTED_GRACE_MINUTES = 5;

function clockTime(when, timezone) {
	const options = { hour: 'numeric', minute: '2-digit' };
	const date = new Date(when);
	try {
		return date.toLocaleTimeString('en-US', { ...options, timeZone: timezone || undefined });
	} catch {
		return date.toLocaleTimeString('en-US', options); // unknown timezone name
	}
}

const asSentence = (text) => (/[.!?…]$/.test(text) ? text : `${text}.`);

/**
 * The line to say for a message, a sentence or two at most.
 *
 * @param {CompanionEvent} event
 * @param {CompanionContact|null} contact
 * @param {number} [now]
 * @param {string|null} [timezone] IANA name for event times; the machine's own by default.
 */
export function defaultLine(event, contact = null, now = Date.now(), timezone = null) {
	const who = contact?.display_name || event.sender || 'Someone';
	const title = String(event.title || '').trim() || '(no subject)';
	const body = shorten(event.body, 180);
	if (event.source_kind === 'calendar') {
		const mins = minutesUntil(event.occurs_at, now);
		const when = mins === null
			? 'coming up'
			: mins < -STARTED_GRACE_MINUTES
				? 'already under way or over'
				: mins <= 1
					? 'starting now'
					: mins < 60
						? `in ${Math.round(mins)} minutes`
						: `at ${clockTime(event.occurs_at, timezone)}`;
		return `Heads up, ${title} is ${when}.${event.body ? ` ${shorten(event.body, 120)}` : ''}`;
	}
	if (event.source_kind === 'email') return `${who} emailed you: ${asSentence(title)}${body ? ` ${body}` : ''}`;
	return `${who} says: ${body || shorten(title, 180)}`;
}

/**
 * Score one message.
 *
 * @typedef {object} CompanionEvent
 * @property {string} source_kind  telegram | email | calendar | bridge | ...
 * @property {string} [sender]     display name
 * @property {string} [sender_id]  handle, address, or number
 * @property {string} title
 * @property {string} [body]
 * @property {string} [occurs_at]  ISO, for things that start at a time
 * @property {'high'|'normal'|'low'} [priority_hint] what the sending device knew
 *
 * @typedef {object} CompanionContact
 * @property {string} display_name
 * @property {number} [priority_boost] -100 to 100
 *
 * @param {CompanionEvent} event
 * @param {CompanionContact|null} contact
 * @param {{ now?: number, timezone?: string|null }} [opts]
 * @returns {{ importance:number, reason:string, line:string, signals:string[] }}
 */
export function scoreByRules(event, contact = null, { now = Date.now(), timezone = null } = {}) {
	const text = `${event.title || ''} ${event.body || ''}`;
	const signals = [];
	const reasons = [];
	let score = Object.hasOwn(LANE_BASELINE, event.source_kind) ? LANE_BASELINE[event.source_kind] : DEFAULT_BASELINE;

	const add = (points, signal, reason) => {
		score += points;
		signals.push(signal);
		reasons.push(reason);
	};

	if (contact) add(18 + (Number(contact.priority_boost) || 0), 'known_contact', `from ${contact.display_name}, a saved contact`);
	// A one-time code expires while it sits unread, so this signal alone clears
	// the default threshold from the lowest baseline.
	if (SECURITY.test(text)) add(40, 'security_code', 'looks like a security or login code');
	if (URGENT.test(text)) add(22, 'urgent_language', 'says it is urgent');
	if (PERSONAL.test(text)) add(18, 'direct_request', 'asks you for something directly');
	if (MONEY.test(text)) add(14, 'money', 'concerns money or a payment');
	if (LOGISTICS.test(text)) add(12, 'logistics', 'affects travel or a delivery');
	if (String(event.body || event.title || '').trim().endsWith('?')) add(6, 'question', 'ends in a question');
	if (BULK.test(text)) add(-28, 'bulk', 'reads like a bulk or marketing message');
	if (UNATTENDED.test(event.sender_id || '')) add(-20, 'unattended_sender', 'sent from an unattended address');

	const mins = minutesUntil(event.occurs_at, now);
	if (event.source_kind === 'calendar' && mins !== null && mins >= -STARTED_GRACE_MINUTES) {
		if (mins <= 5) add(32, 'starts_now', 'starts in minutes');
		else if (mins <= 15) add(24, 'starts_soon', 'starts within the quarter hour');
		else if (mins <= 60) add(12, 'starts_this_hour', 'starts within the hour');
	}

	if (event.priority_hint === 'high') add(20, 'device_high', 'the device marked it high priority');
	if (event.priority_hint === 'low') add(-20, 'device_low', 'the device marked it low priority');

	return {
		importance: clampScore(score),
		reason: reasons.length ? reasons.join('; ') : 'no urgency signals in the message',
		line: defaultLine(event, contact, now, timezone),
		signals,
	};
}

/**
 * Is it the middle of this person's night? Quiet hours are evaluated in their
 * own timezone (UTC when none is given), and a window that wraps midnight
 * (22 to 7) is the normal case.
 *
 * @param {{ quiet_start:number|null, quiet_end:number|null, timezone?:string }} settings
 * @param {Date} [now]
 */
export function inQuietHours(settings, now = new Date()) {
	const hours = [settings?.quiet_start, settings?.quiet_end];
	if (hours.some((value) => value === null || value === undefined || value === '')) return false;
	const [start, end] = hours.map(Number); // stored settings can hold text
	let hour;
	try {
		hour = Number(new Intl.DateTimeFormat('en-US', {
			hour: 'numeric',
			hourCycle: 'h23', // hour12: false prints midnight as 24 on some engines
			timeZone: settings.timezone || 'UTC',
		}).format(now));
	} catch {
		hour = now.getUTCHours();
	}
	if (start === end) return true;
	return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

/**
 * The whole local decision in one call: score it, and say whether this person
 * would want to be interrupted right now.
 */
export function decide(event, { contact = null, threshold = 60, settings = null, now = Date.now() } = {}) {
	const verdict = scoreByRules(event, contact, { now, timezone: settings?.timezone });
	const quiet = settings ? inQuietHours(settings, new Date(now)) : false;
	return {
		...verdict,
		quiet,
		speak: verdict.importance >= threshold && !quiet,
	};
}
