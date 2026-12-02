// Client half of the voice-clone consent rule (api/_lib/voice-consent.js).
// Every clone UI renders the same two statements and refuses to upload until
// the user picks one; the choice is sent as the x-voice-consent header and the
// server records it in the audit trail.

export const VOICE_CONSENT_HEADER = 'x-voice-consent';

export const VOICE_CONSENT_OPTIONS = Object.freeze([
	{ value: 'own', label: 'This is my own voice.' },
	{ value: 'permission', label: 'I have the speaker’s permission to clone their voice.' },
]);

export const VOICE_CONSENT_MISSING =
	'Confirm that this is your voice or that you have the speaker’s permission before cloning.';

let seq = 0;

/**
 * Markup for the consent choice. Pure; the caller inserts it and reads it back
 * with readConsentChoice().
 * @param {{ name?: string, checked?: string|null }} [opts]
 */
export function consentFieldHtml({ name, checked = null } = {}) {
	const group = name || `voice-consent-${++seq}`;
	const radios = VOICE_CONSENT_OPTIONS.map(
		(o) => `
			<label class="voice-consent-option">
				<input type="radio" name="${group}" value="${o.value}" data-voice-consent ${checked === o.value ? 'checked' : ''} />
				<span>${o.label}</span>
			</label>`,
	).join('');
	return `
		<fieldset class="voice-consent" data-voice-consent-group>
			<legend>Whose voice is this?</legend>
			${radios}
			<p class="voice-consent-note">
				Cloning anyone else’s voice without their permission is not allowed
				(<a href="/legal/content-policy" target="_blank" rel="noopener">Content Policy</a>).
				Your answer is recorded with the clone.
			</p>
		</fieldset>`;
}

/**
 * The statement picked inside root, or null.
 * @param {ParentNode|null|undefined} root
 * @returns {'own'|'permission'|null}
 */
export function readConsentChoice(root) {
	const el = /** @type {HTMLInputElement|null} */ (root?.querySelector('input[data-voice-consent]:checked'));
	const v = el?.value;
	return v === 'own' || v === 'permission' ? v : null;
}

/** Shared styles for the consent fieldset; injected once per document. */
export function injectConsentStyles(doc = document) {
	if (doc.getElementById('voice-consent-styles')) return;
	const style = doc.createElement('style');
	style.id = 'voice-consent-styles';
	style.textContent = `
		.voice-consent { border: 1px solid rgba(255,255,255,0.14); border-radius: 10px; padding: 10px 12px; margin: 10px 0; display: grid; gap: 6px; }
		.voice-consent legend { padding: 0 4px; font-weight: 600; font-size: 0.9em; }
		.voice-consent-option { display: flex; gap: 8px; align-items: flex-start; cursor: pointer; font-size: 0.9em; line-height: 1.35; }
		.voice-consent-option input { margin-top: 2px; accent-color: currentColor; }
		.voice-consent-option input:focus-visible { outline: 2px solid #7aa2ff; outline-offset: 2px; }
		.voice-consent-option:hover span { text-decoration: underline; text-underline-offset: 3px; }
		.voice-consent-note { margin: 2px 0 0; font-size: 0.8em; opacity: 0.75; }
		.voice-consent-note a { color: inherit; }
	`;
	doc.head.appendChild(style);
}
