// The answers POST /api/forge gives when its waiting line is busy (429) or
// full (503), in the shape the production API returns them.
export function lineAnswer(d) {
	if (d.action === 'full') {
		return {
			status: 503,
			headers: { 'retry-after': String(d.retryAfterSeconds) },
			body: {
				error: 'forge_full',
				queued: false,
				depth: d.depth,
				max_depth: d.maxDepth,
				retry_after: d.retryAfterSeconds,
				message: `Forge is full right now: ${d.depth} people are already waiting for the image step. Come back in ${minutes(d.retryAfterSeconds)}.`,
			},
		};
	}
	const start = `Your generation starts in ${minutes(d.etaSeconds)}.`;
	return {
		status: 429,
		headers: {
			'retry-after': String(d.checkAgainSeconds),
			'ratelimit-limit': '1',
			'ratelimit-remaining': '0',
			'ratelimit-reset': String(d.checkAgainSeconds),
		},
		body: {
			error: 'forge_queued',
			limit: 'provider_busy',
			queued: true,
			position: d.position,
			ahead: d.ahead,
			depth: d.depth,
			eta_seconds: d.etaSeconds,
			interval_seconds: d.intervalSeconds,
			retry_after: d.checkAgainSeconds,
			check_again_seconds: d.checkAgainSeconds,
			line_url: '/api/forge?line=1',
			message: d.position === 1 ? `You're next. ${start}` : `You're number ${d.position} in line. ${start}`,
		},
	};
}

function minutes(seconds) {
	if (seconds < 60) return `about ${Math.max(5, Math.round(seconds / 5) * 5)} seconds`;
	const m = Math.round(seconds / 60);
	return m <= 1 ? 'about a minute' : `about ${m} minutes`;
}
