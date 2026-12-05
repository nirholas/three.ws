// @ts-check
// Telegram Bot API sendMessage for the Worker. The Cloud Run hosts send through
// api/_lib/upstream-fetch.js, which depends on Node; this is the plain-fetch
// equivalent with the same contract: resolve on delivery, throw on refusal.

const TELEGRAM_TIMEOUT_MS = 20_000;
// A 429 names how long to wait. Honour it once when it is short; a longer
// wait is left to the next tick (state is saved per message, so nothing is
// lost or repeated).
const MAX_RETRY_AFTER_S = 30;

/**
 * @param {{ botToken: string, chatId: string, fetchImpl?: typeof fetch, sleep?: (ms: number) => Promise<void> }} options
 * @returns {(text: string, linkPreview: object) => Promise<void>}
 */
export function createTelegramSender({ botToken, chatId, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
	const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
	return async (text, linkPreview) => {
		const body = JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: linkPreview });
		for (let attempt = 1; ; attempt++) {
			const res = await fetchImpl(url, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body,
				signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
			});
			const data = await res.json().catch(() => ({}));
			if (res.ok && data.ok) return;
			const retryAfter = Number(data?.parameters?.retry_after);
			if (res.status === 429 && attempt === 1 && Number.isFinite(retryAfter) && retryAfter <= MAX_RETRY_AFTER_S) {
				await sleep(retryAfter * 1000);
				continue;
			}
			throw new Error(`Telegram sendMessage failed (${res.status}): ${data.description || 'unknown error'}`);
		}
	};
}
