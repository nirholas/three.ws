// Where a payment sits on the dial. Midnight is at the top and the day runs clockwise, so
// a lunchtime sale is at the bottom. watchos/Sources/WatchAgentCore/Dial.swift matches this.

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** @returns {{ angle: number, radius: number, opacity: number } | null} angle in radians, clockwise from the top */
export function dot({ time, amount }, { now, tzOffset }) {
	const age = now - time;
	if (age < 0 || age > WEEK_MS) return null;
	const local = (((time - tzOffset * 60_000) % DAY_MS) + DAY_MS) % DAY_MS;
	return {
		angle: (local / DAY_MS) * 2 * Math.PI,
		radius: Math.min(7, 2.5 + Math.log10(1 + Number(amount)) * 1.5),
		opacity: age < DAY_MS ? 1 : 1 - 0.7 * (age / WEEK_MS),
	};
}
