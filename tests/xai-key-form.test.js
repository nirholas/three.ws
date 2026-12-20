// @vitest-environment jsdom
/**
 * The paste-your-xAI-key form on the Grok Voice pages (src/voice/xai-key-form.js).
 *
 * Pinned: a value that cannot be an xAI key is refused in the browser with the
 * server's own sentence and never sent; a good key is saved with one PATCH of
 * { grok } to /api/user/provider-keys; the input is emptied once the save
 * returns, so the key does not sit in the page; a refused save shows the
 * server's sentence and never the key.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/api.js', () => ({ apiFetch: vi.fn() }));

const { createXaiKeyForm, saveXaiKey, xaiKeyProblem } = await import('../src/voice/xai-key-form.js');

const GOOD = 'xai-0123456789abcdefghijklmnopqrstuvwxyz';
const jsonRes = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('xaiKeyProblem', () => {
	it('accepts an xAI key and trims around it', () => {
		expect(xaiKeyProblem(GOOD)).toBeNull();
		expect(xaiKeyProblem(`  ${GOOD}\n`)).toBeNull();
	});

	it('refuses an empty value, another vendor, and a key with a space inside', () => {
		expect(xaiKeyProblem('')).toMatch(/Paste/);
		expect(xaiKeyProblem('sk-proj-0123456789abcdefghij')).toBe('An xAI key starts with xai-. Copy it again from your xAI dashboard.');
		expect(xaiKeyProblem('xai-0123 456789abcdef')).toMatch(/space/);
	});
});

describe('saveXaiKey', () => {
	it('sends one PATCH of { grok } and nothing else', async () => {
		const fetchImpl = vi.fn(async () => jsonRes(200, { keys: { grok: { set: true } } }));
		await saveXaiKey(` ${GOOD} `, { fetchImpl });
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		const [url, init] = fetchImpl.mock.calls[0];
		expect(url).toBe('/api/user/provider-keys');
		expect(init.method).toBe('PATCH');
		expect(JSON.parse(init.body)).toEqual({ grok: GOOD });
	});

	it('never sends a value that cannot be an xAI key', async () => {
		const fetchImpl = vi.fn();
		await expect(saveXaiKey('sk-wrong-vendor-0123456789', { fetchImpl })).rejects.toThrow(/xai-/);
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it("uses the server's sentence on a refusal and asks to sign in again on 401", async () => {
		await expect(
			saveXaiKey(GOOD, { fetchImpl: async () => jsonRes(400, { error: 'validation_error', error_description: 'A xAI key starts with xai-.' }) }),
		).rejects.toThrow('A xAI key starts with xai-.');
		await expect(saveXaiKey(GOOD, { fetchImpl: async () => jsonRes(401, { error: 'unauthorized' }) })).rejects.toThrow(/Sign in again/);
		await expect(
			saveXaiKey(GOOD, {
				fetchImpl: async () => {
					throw new TypeError('Failed to fetch');
				},
			}),
		).rejects.toThrow(/Could not reach three.ws/);
	});
});

describe('createXaiKeyForm', () => {
	async function submit(form) {
		form.dispatchEvent(new Event('submit', { cancelable: true }));
		await new Promise((r) => setTimeout(r, 0));
		await new Promise((r) => setTimeout(r, 0));
	}

	it('saves, empties the input, then calls onSaved', async () => {
		const save = vi.fn(async () => {});
		const onSaved = vi.fn();
		const form = createXaiKeyForm({ save, onSaved });
		document.body.append(form);
		const input = form.querySelector('input');
		expect(input.type).toBe('password');
		input.value = GOOD;
		await submit(form);
		expect(save).toHaveBeenCalledWith(GOOD);
		expect(input.value).toBe('');
		expect(onSaved).toHaveBeenCalledTimes(1);
		expect(form.querySelector('[role="status"]').dataset.tone).toBe('ok');
		form.remove();
	});

	it('shows the shape problem without calling save', async () => {
		const save = vi.fn();
		const form = createXaiKeyForm({ save });
		document.body.append(form);
		form.querySelector('input').value = 'not-a-key-at-all-0123';
		await submit(form);
		expect(save).not.toHaveBeenCalled();
		const status = form.querySelector('[role="status"]');
		expect(status.dataset.tone).toBe('error');
		expect(status.textContent).toMatch(/xai-/);
		form.remove();
	});

	it('keeps the input for a retry and never prints the key when the save fails', async () => {
		const form = createXaiKeyForm({
			save: async () => {
				throw new Error('Could not save the key (HTTP 503).');
			},
		});
		document.body.append(form);
		const input = form.querySelector('input');
		input.value = GOOD;
		await submit(form);
		const status = form.querySelector('[role="status"]');
		expect(status.textContent).toBe('Could not save the key (HTTP 503).');
		expect(form.textContent).not.toContain(GOOD);
		expect(input.disabled).toBe(false);
		form.remove();
	});

	it('links to the xAI console in a new tab without an opener', () => {
		const a = createXaiKeyForm({}).querySelector('a');
		expect(a.href).toBe('https://console.x.ai/');
		expect(a.rel).toContain('noopener');
	});
});
