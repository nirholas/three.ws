/**
 * Paste-your-xAI-key form for the Grok Voice pages.
 *
 * Grok Voice runs on the visitor's own xAI key (owner decision 2026-12-19:
 * the platform key serves internal testers only). Sending the visitor to
 * account settings and back lost them on the way, so the page asks for the
 * key in place: it is checked for the shape of an xAI key here, saved with
 * PATCH /api/user/provider-keys (encrypted at rest, the same store account
 * settings uses), and the input is cleared the moment the save returns. The
 * key never goes anywhere else from the browser, and the voice session still
 * gets only a short-lived client secret minted on the server.
 *
 * The page decides what happens next through `onSaved` (re-read the session
 * status and enable Start talking).
 */

import { apiFetch } from '../api.js';
import { keyShapeProblem } from '../../api/_lib/forge-byok-guard.js';

export const XAI_CONSOLE_URL = 'https://console.x.ai';

/** The reason a pasted value cannot be an xAI key, or null when it can be. */
export function xaiKeyProblem(value) {
	const problem = keyShapeProblem('grok', typeof value === 'string' ? value.trim() : value);
	return problem ? problem.message : null;
}

/**
 * Save the key to the signed-in account. Resolves on success; throws an Error
 * whose message is the server's own sentence (it never repeats the key).
 */
export async function saveXaiKey(value, { fetchImpl = apiFetch } = {}) {
	const key = String(value || '').trim();
	const problem = xaiKeyProblem(key);
	if (problem) throw new Error(problem);
	let res;
	try {
		res = await fetchImpl('/api/user/provider-keys', {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ grok: key }),
		});
	} catch (err) {
		throw new Error(`Could not reach three.ws to save the key: ${err?.message || err}.`, { cause: err });
	}
	if (res.status === 401) throw new Error('Your sign-in ended. Sign in again, then paste the key.');
	if (!res.ok) {
		const body = await res.json().catch(() => ({}));
		throw new Error(body.error_description || body.message || `Could not save the key (HTTP ${res.status}).`);
	}
}

/**
 * Build the form. Returns the <form> element for the caller to place.
 * @param {object} opts
 * @param {() => (void|Promise<void>)} opts.onSaved  called after a successful save
 * @param {(value: string) => Promise<void>} [opts.save]  defaults to saveXaiKey
 * @param {string} [opts.idPrefix]  keeps ids unique if two forms ever share a page
 */
export function createXaiKeyForm({ onSaved, save = saveXaiKey, idPrefix = 'xai-key' } = {}) {
	const form = document.createElement('form');
	form.className = 'xk-form';
	form.noValidate = true;
	form.autocomplete = 'off';

	const label = document.createElement('label');
	label.className = 'xk-label';
	label.htmlFor = `${idPrefix}-input`;
	label.textContent = 'Your xAI API key';

	const row = document.createElement('div');
	row.className = 'xk-row';
	const input = document.createElement('input');
	input.id = `${idPrefix}-input`;
	input.className = 'xk-input';
	input.type = 'password';
	input.name = 'xai-api-key';
	input.placeholder = 'xai-...';
	input.autocomplete = 'off';
	input.spellcheck = false;
	input.setAttribute('autocapitalize', 'off');
	input.setAttribute('aria-describedby', `${idPrefix}-status`);
	const submit = document.createElement('button');
	submit.type = 'submit';
	submit.className = 'gw-btn gw-btn-primary xk-save';
	submit.textContent = 'Save key';
	row.append(input, submit);

	const help = document.createElement('p');
	help.className = 'xk-help';
	const link = document.createElement('a');
	link.href = XAI_CONSOLE_URL;
	link.target = '_blank';
	link.rel = 'noopener noreferrer';
	link.textContent = 'console.x.ai';
	help.append('Create one at ', link, '. It is stored encrypted on your three.ws account and billed by xAI; change or remove it any time in account settings.');

	const status = document.createElement('p');
	status.id = `${idPrefix}-status`;
	status.className = 'xk-status';
	status.setAttribute('role', 'status');
	status.setAttribute('aria-live', 'polite');

	form.append(label, row, help, status);

	const setStatus = (text, tone = 'info') => {
		status.textContent = text;
		status.dataset.tone = tone;
	};

	input.addEventListener('input', () => {
		if (status.dataset.tone === 'error') setStatus('');
	});

	form.addEventListener('submit', async (ev) => {
		ev.preventDefault();
		const value = input.value.trim();
		const problem = xaiKeyProblem(value);
		if (problem) {
			setStatus(problem, 'error');
			input.focus();
			return;
		}
		input.disabled = true;
		submit.disabled = true;
		submit.textContent = 'Saving...';
		setStatus('Saving your key...');
		try {
			await save(value);
			input.value = '';
			setStatus('Key saved.', 'ok');
			await onSaved?.();
		} catch (err) {
			setStatus(err?.message || 'Could not save the key.', 'error');
		} finally {
			input.disabled = false;
			submit.disabled = false;
			submit.textContent = 'Save key';
		}
	});

	return form;
}
