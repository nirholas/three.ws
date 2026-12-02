// Voice-clone consent. Cloning a voice copies a real person's likeness, and the
// Content Policy forbids cloning a voice without the speaker's permission. Every
// clone endpoint calls requireVoiceConsent() before it sends audio upstream: the
// uploader states either that the voice is their own or that they hold the
// speaker's permission, and the statement is written to the audit trail with the
// account, IP and user agent so a later complaint can be answered.
//
// The audio body is raw bytes (or multipart), so the statement travels in a
// header rather than the body.

import { error } from './http.js';
import { logAudit } from './audit.js';

export const VOICE_CONSENT_HEADER = 'x-voice-consent';

/** The two statements the clone UIs offer. */
export const VOICE_CONSENT_VALUES = Object.freeze(['own', 'permission']);

/**
 * The attestation on a request, or null when absent or not one of the allowed values. Pure.
 * @param {{ headers?: Record<string, string|string[]|undefined> }} req
 * @returns {'own'|'permission'|null}
 */
export function readVoiceConsent(req) {
	const raw = req?.headers?.[VOICE_CONSENT_HEADER];
	const value = String(Array.isArray(raw) ? raw[0] : raw ?? '').trim().toLowerCase();
	return VOICE_CONSENT_VALUES.includes(value) ? value : null;
}

/**
 * Refuse a clone that carries no attestation; record the one that does.
 * Sends a 400 and returns false when refused, otherwise returns the attestation.
 *
 * @param {object} req
 * @param {object} res
 * @param {{ userId: string, resourceId?: string|null, surface?: string }} ctx
 * @returns {'own'|'permission'|false}
 */
export function requireVoiceConsent(req, res, { userId, resourceId = null, surface = 'voice-clone' }) {
	const consent = readVoiceConsent(req);
	if (!consent) {
		error(
			res,
			400,
			'voice_consent_required',
			`Confirm you have the right to clone this voice: send the ${VOICE_CONSENT_HEADER} header as "own" (it is your voice) or "permission" (you have the speaker's permission). Cloning someone's voice without permission is not allowed.`,
		);
		return false;
	}
	logAudit({ userId, action: 'voice-clone-consent', resourceId, meta: { consent, surface }, req });
	return consent;
}
