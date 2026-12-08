// Unattended-completion notifications for forge generations.
//
// Called ONLY from the server-side finalizer (api/cron/forge-finalize.js) -
// i.e. exactly when a generation finished while the creator was away from the
// page. The attended browser-poll path never notifies: the result is already
// on screen, and a push/email about it would be noise.
//
// Channels ride the standard preference-gated fan-out: insertNotification
// handles the bell inbox, Web Push and the chat channels; email goes out here
// when the user's 'creations' category has email enabled (the default: an
// unattended finish, or an unattended failure, is precisely the moment email
// earns its keep), with a signed one-click unsubscribe link. Each creation's
// outcome is announced once, however many times the finalizer reports it. All
// best-effort: a delivery failure never touches the creation row.
//
// Developer webhooks are the one channel that does NOT follow the attended /
// unattended split. `forge.completed` fires from materializeCreation, the
// universal completion writer, so an API integrator learns every outcome
// whether or not a browser was watching; only `forge.failed` lives here,
// because this is the sole place that distinguishes a terminal failure from a
// failover that is still running. See docs/api-reference.md.

import { sql } from './db.js';
import { insertNotification, emailAllowedForType } from './notify.js';
import { sendForgeCompleteEmail, sendForgeFailedEmail } from './email.js';
import { dispatchWebhooks, outcomeEventId } from './webhook-dispatch.js';
import { cacheSetIfAbsent } from './cache.js';
import { emailUnsubscribeUrl } from './email-unsubscribe.js';
import { categoryForType } from './notify-prefs.js';

// How long a creation's notice is remembered as sent. Longer than any job can
// sit in the finalizer (the hard TTL reaps at under an hour), so a repeat
// report of the same outcome always finds the claim.
export const FORGE_NOTICE_TTL_S = 7 * 24 * 3600;

const LABEL_MAX = 80;
const RETRY_PROMPT_MAX = 1000;
const RETRY_TIERS = new Set(['draft', 'standard', 'high']);
// Control characters, and the bidi overrides and isolates that can make a name
// render as something other than what it says.
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

function cleanPrompt(prompt) {
	return String(prompt ?? '').replace(UNSAFE_CHARS, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * The model's name as every channel shows it: the prompt on one line, with
 * control and bidi characters removed, cut to 80 characters on a code point
 * boundary. Escaping is each renderer's job (the bell, the email and the push
 * all escape for their own medium); this makes the text short and honest.
 */
export function modelLabel(prompt) {
	const chars = [...cleanPrompt(prompt)];
	if (chars.length <= LABEL_MAX) return chars.join('');
	return `${chars.slice(0, LABEL_MAX - 1).join('').trimEnd()}…`;
}

/**
 * Where a failure notice sends the creator: the Forge, set up to make the same
 * thing again. A text job refills its prompt (the Forge reads ?prompt=), a photo
 * job opens the photo tab (the photo itself is not kept to refill), and a known
 * tier is preselected (the Forge reads ?tier=).
 */
export function forgeRetryLink({ prompt = null, tier = null, path = null } = {}) {
	const params = new URLSearchParams();
	const text = cleanPrompt(prompt);
	if (path === 'image') params.set('mode', 'image');
	else if (text) params.set('prompt', [...text].slice(0, RETRY_PROMPT_MAX).join(''));
	const t = String(tier || '').toLowerCase();
	if (RETRY_TIERS.has(t)) params.set('tier', t);
	const qs = params.toString();
	return qs ? `/forge?${qs}` : '/forge';
}

/**
 * The webhook event id for a creation's outcome (see outcomeEventId). The
 * completion writer in forge-store.js uses the same derivation.
 */
export function forgeWebhookEventId(eventType, creationId) {
	return outcomeEventId(eventType, creationId);
}

// The first caller to claim a creation's notice delivers it; every later report
// of the same outcome (an overlapping cron tick, a reap racing a lane failure)
// stands down. The claim is an atomic SET NX in Redis; when Redis is down the
// cache module claims per instance, which still collapses repeats within one.
function claimNotice(kind, creationId) {
	return cacheSetIfAbsent(`forge-notice:${kind}:${creationId}`, 1, FORGE_NOTICE_TTL_S).catch(() => true);
}

// Real, sendable email for a user. Skips missing addresses and the synthetic
// `…@privy.local` placeholders minted for wallet-only Privy accounts.
async function deliverableEmail(userId) {
	if (!userId) return null;
	try {
		const [row] = await sql`select email from users where id = ${userId} and deleted_at is null`;
		const email = row?.email;
		if (!email || /@privy\.local$/i.test(email)) return null;
		return email;
	} catch {
		return null;
	}
}

async function emailTarget(userId, type) {
	if (!(await emailAllowedForType(userId, type))) return null;
	const to = await deliverableEmail(userId);
	if (!to) return null;
	return { to, unsubscribeUrl: emailUnsubscribeUrl(userId, categoryForType(type)) };
}

export function notifyForgeComplete({ userId, creationId, prompt, previewImageUrl }) {
	return deliverComplete({ userId, creationId, prompt, previewImageUrl }).catch((err) => {
		console.error('[forge-notify] complete delivery failed:', err?.message);
	});
}

async function deliverComplete({ userId, creationId, prompt, previewImageUrl }) {
	if (!userId || !creationId) return;
	if (!(await claimNotice('complete', creationId))) return;
	const link = `/forge?share=${encodeURIComponent(creationId)}`;
	const label = modelLabel(prompt);
	await insertNotification(userId, 'forge_complete', {
		prompt: label || null,
		creation_id: creationId,
		preview_image_url: previewImageUrl || null,
		link,
	});
	const mail = await emailTarget(userId, 'forge_complete');
	if (mail) {
		await sendForgeCompleteEmail({ ...mail, prompt: label, creationPath: link, previewImageUrl }).catch(() => {});
	}
}

// The row as it stands now. A failure can be reported for a job that has since
// finished (a lane error recorded after another lane delivered), and telling the
// creator it failed while the model sits in their gallery is worse than saying
// nothing. A read error answers null, so the notice still goes out: a creator
// who asked to be told is never left without an answer.
async function currentRow(creationId) {
	if (!creationId) return null;
	try {
		const [row] = await sql`select status, path from forge_creations where id = ${creationId}`;
		return row || { status: 'missing' };
	} catch {
		return null;
	}
}

export function notifyForgeFailed(args) {
	return deliverFailed(args || {}).catch((err) => {
		console.error('[forge-notify] failure delivery failed:', err?.message);
	});
}

async function deliverFailed({ userId, creationId = null, prompt, error, backend = null, tier = null }) {
	if (!userId) return;
	const row = await currentRow(creationId);
	if (row && row.status !== 'failed') return;
	if (creationId && !(await claimNotice('failed', creationId))) return;
	const reason = error ? String(error).slice(0, 200) : null;
	// The `forge.failed` webhook fires from here rather than from markFailed,
	// because markFailed also runs on the failover path: a row that failed on one
	// lane and was redispatched to another is marked failed and immediately
	// superseded, and telling an integrator that job died while it is still
	// running would be a lie. The finalizer calls this function only when nothing
	// is left to try, which is exactly the terminal signal a subscriber wants.
	dispatchWebhooks({
		userId,
		eventType: 'forge.failed',
		eventId: forgeWebhookEventId('forge.failed', creationId),
		data: {
			id: creationId,
			status: 'failed',
			prompt: prompt || null,
			error: reason,
			backend,
			tier,
		},
	}).catch(() => {});
	const label = modelLabel(prompt);
	const link = forgeRetryLink({ prompt, tier, path: row?.path ?? null });
	await insertNotification(userId, 'forge_failed', {
		prompt: label || null,
		creation_id: creationId,
		error: reason,
		link,
	});
	const mail = await emailTarget(userId, 'forge_failed');
	if (mail) {
		await sendForgeFailedEmail({ ...mail, prompt: label, retryPath: link }).catch(() => {});
	}
}
