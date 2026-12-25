// @ts-check
// Whether the platform totals are public. Off unless PLATFORM_ANALYTICS_PUBLIC
// is on (owner decision 2026-12-25). One switch closes both surfaces: the
// /analytics page (server/closed-pages.mjs) and GET /api/platform/analytics.
// The rows behind the totals are recorded either way, so turning it on shows
// the full history.

export function isPlatformAnalyticsPublic() {
	return /^(1|true|yes|on)$/i.test(String(process.env.PLATFORM_ANALYTICS_PUBLIC || '').trim());
}
