/**
 * "Tell me when it is ready" must be dependable (forge-hardening 74).
 *
 * The finalizer (api/cron/forge-finalize.js) can report the same outcome more
 * than once: two overlapping cron ticks, or a row reaped while a lane failure
 * for it is being recorded. Each report used to fan out again, so a creator got
 * two bells, two pushes and two emails for one model, and a job that had
 * already finished could still be announced as failed. These tests pin:
 *
 *   - one notification per channel when completion or failure is reported twice;
 *   - no failure notice for a row that actually finished;
 *   - a failure notice names the model, carries the creation id and a retry
 *     link that refills the prompt, and reaches email too;
 *   - the model name is cleaned and shortened before it reaches any channel;
 *   - both forge webhooks carry a deterministic event id, so the delivery
 *     queue's (webhook_id, event_id) index drops a repeat raise;
 *   - a webhook to a private address is refused before any socket opens, a
 *     delivery is signed, a failure is retried with backoff and finally given
 *     up with a record, and a hung receiver never holds up the caller;
 *   - the analytics lines Forge writes carry no prompt and no user id.
 *
 * Only the boundaries are stubbed: the database, DNS, the HTTP client and the
 * Resend SDK. The dedupe claim runs on the real cache module (its in-memory
 * mode, since no Redis is configured under test).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHmac, randomUUID } from 'node:crypto';

process.env.RESEND_API_KEY = 're_test_key';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-unsubscribe-links-0123456789';
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;
delete process.env.WEBHOOKS_ALLOW_PRIVATE_TARGETS;

// ── database boundary ─────────────────────────────────────────────────────────
const creationRows = new Map();
const enqueued = [];
let deliveryRow = null;
const deliveryUpdates = [];

const sql = vi.fn(async (strings, ...values) => {
	const text = strings.join('?');
	if (/from forge_creations/.test(text) && /select/.test(text)) {
		const row = creationRows.get(values[0]);
		return row ? [row] : [];
	}
	if (/from users/.test(text)) return [{ email: 'creator@example.test' }];
	if (/insert into webhook_deliveries/.test(text)) {
		enqueued.push({ eventType: values[0], eventId: values[1], payload: JSON.parse(values[2]) });
		return deliveryRow ? [{ id: deliveryRow.id }] : [];
	}
	if (/set status = 'delivering'/.test(text)) return deliveryRow ? [deliveryRow] : [];
	if (/update webhook_deliveries/.test(text)) {
		deliveryUpdates.push({ text, values });
		return [];
	}
	return [];
});

vi.mock('../../api/_lib/db.js', () => ({
	sql: (...args) => sql(...args),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
}));

// ── notification fan-out boundary ─────────────────────────────────────────────
const insertNotification = vi.fn(async () => ({ id: 1 }));
const emailAllowed = vi.fn(async () => true);
vi.mock('../../api/_lib/notify.js', () => ({
	insertNotification: (...args) => insertNotification(...args),
	emailAllowedForType: (...args) => emailAllowed(...args),
}));

// ── Resend boundary ───────────────────────────────────────────────────────────
const emailSend = vi.fn(async () => ({ data: { id: 'email_1' } }));
vi.mock('resend', () => ({
	Resend: class {
		constructor() {
			this.emails = { send: (...args) => emailSend(...args) };
		}
	},
}));

// ── DNS + HTTP boundary (the real SSRF guard runs on top of these) ────────────
const PUBLIC_IP = '93.184.216.34';
vi.mock('node:dns/promises', async (importOriginal) => {
	const actual = await importOriginal();
	const lookup = vi.fn(async (host) => {
		if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return [{ address: host, family: 4 }];
		if (host === 'rebind.example') return [{ address: '10.1.2.3', family: 4 }];
		if (host === 'metadata.example') return [{ address: '169.254.169.254', family: 4 }];
		return [{ address: PUBLIC_IP, family: 4 }];
	});
	return { ...actual, lookup, default: { ...actual, lookup } };
});

const httpFetch = vi.fn();
vi.mock('undici', async (importOriginal) => {
	const actual = await importOriginal();
	return { ...actual, fetch: (...args) => httpFetch(...args) };
});

const { notifyForgeComplete, notifyForgeFailed, modelLabel, forgeRetryLink, forgeWebhookEventId } = await import(
	'../../api/_lib/forge-notify.js'
);
const { deliver, webhookUrlProblem, processDelivery, dispatchWebhooks, MAX_ATTEMPTS } = await import(
	'../../api/_lib/webhook-dispatch.js'
);
const { recordGenerationEvent, recordSubmitOutcome } = await import('../../api/_lib/forge-events.js');

function failedRow(overrides = {}) {
	return { status: 'failed', path: 'text', ...overrides };
}

beforeEach(() => {
	creationRows.clear();
	enqueued.length = 0;
	deliveryUpdates.length = 0;
	deliveryRow = null;
	insertNotification.mockClear();
	emailAllowed.mockReset();
	emailAllowed.mockResolvedValue(true);
	emailSend.mockClear();
	httpFetch.mockReset();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('one notification per channel', () => {
	it('sends one bell/push and one email when completion is reported twice', async () => {
		const id = randomUUID();
		const args = { userId: 'user-1', creationId: id, prompt: 'a brass astrolabe', previewImageUrl: null };
		await notifyForgeComplete(args);
		await notifyForgeComplete(args);
		expect(insertNotification).toHaveBeenCalledTimes(1);
		expect(insertNotification.mock.calls[0][1]).toBe('forge_complete');
		expect(emailSend).toHaveBeenCalledTimes(1);
	});

	it('still notifies the next model: the claim is per creation, not per user', async () => {
		await notifyForgeComplete({ userId: 'user-1', creationId: randomUUID(), prompt: 'one' });
		await notifyForgeComplete({ userId: 'user-1', creationId: randomUUID(), prompt: 'two' });
		expect(insertNotification).toHaveBeenCalledTimes(2);
	});

	it('sends one failure notice, one email and one webhook raise when a failure is reported twice', async () => {
		const id = randomUUID();
		creationRows.set(id, failedRow());
		const args = { userId: 'user-1', creationId: id, prompt: 'a clockwork owl', error: 'timed out', tier: 'standard' };
		await notifyForgeFailed(args);
		await notifyForgeFailed(args);
		expect(insertNotification).toHaveBeenCalledTimes(1);
		expect(emailSend).toHaveBeenCalledTimes(1);
		expect(enqueued.filter((e) => e.eventType === 'forge.failed')).toHaveLength(1);
	});

	it('says nothing about a failure when the row actually finished', async () => {
		const id = randomUUID();
		creationRows.set(id, { status: 'done', path: 'text' });
		await notifyForgeFailed({ userId: 'user-1', creationId: id, prompt: 'a red kite', error: 'lane failed' });
		expect(insertNotification).not.toHaveBeenCalled();
		expect(emailSend).not.toHaveBeenCalled();
		expect(enqueued).toHaveLength(0);
	});

	it('respects the email opt-out while the bell still rings', async () => {
		emailAllowed.mockResolvedValue(false);
		const id = randomUUID();
		creationRows.set(id, failedRow());
		await notifyForgeFailed({ userId: 'user-1', creationId: id, prompt: 'a teapot', error: 'boom' });
		await notifyForgeComplete({ userId: 'user-1', creationId: randomUUID(), prompt: 'a kettle' });
		expect(insertNotification).toHaveBeenCalledTimes(2);
		expect(emailSend).not.toHaveBeenCalled();
	});
});

describe('a failed job notifies with a retry link', () => {
	it('links back to the Forge with the prompt and tier filled in, and names the model', async () => {
		const id = randomUUID();
		creationRows.set(id, failedRow());
		await notifyForgeFailed({
			userId: 'user-1',
			creationId: id,
			prompt: 'a moss-covered stone lantern',
			error: 'generation timed out after 45 minutes',
			backend: 'trellis_selfhost',
			tier: 'high',
		});
		expect(insertNotification).toHaveBeenCalledTimes(1);
		const [, type, payload] = insertNotification.mock.calls[0];
		expect(type).toBe('forge_failed');
		expect(payload.creation_id).toBe(id);
		expect(payload.prompt).toBe('a moss-covered stone lantern');
		const link = new URL(payload.link, 'https://three.ws');
		expect(link.pathname).toBe('/forge');
		expect(link.searchParams.get('prompt')).toBe('a moss-covered stone lantern');
		expect(link.searchParams.get('tier')).toBe('high');

		expect(emailSend).toHaveBeenCalledTimes(1);
		const mail = emailSend.mock.calls[0][0];
		expect(mail.to).toBe('creator@example.test');
		expect(mail.subject).toMatch(/could not be made/i);
		expect(mail.subject).toContain('a moss-covered stone lantern');
		expect(mail.html).toContain('https://three.ws/forge?prompt=a+moss-covered+stone+lantern&amp;tier=high');
		expect(mail.text).toContain('https://three.ws/forge?prompt=a+moss-covered+stone+lantern&tier=high');
	});

	it('sends a photo job back to the photo tab, which is where it can be retried', () => {
		expect(forgeRetryLink({ prompt: '', tier: 'draft', path: 'image' })).toBe('/forge?mode=image&tier=draft');
	});

	it('drops a tier the Forge would not recognise', () => {
		expect(forgeRetryLink({ prompt: 'a cup', tier: 'nim-fast', path: 'text' })).toBe('/forge?prompt=a+cup');
	});

	it('still links somewhere useful when nothing about the job is known', () => {
		expect(forgeRetryLink({})).toBe('/forge');
	});
});

describe('the model is named safely', () => {
	const hostile = 'a\u0000 <img src=x onerror=alert(1)>\n\n  lantern\u202e with a "quote" and a very long tail that keeps going past any sane notification width';

	it('strips control characters, collapses whitespace and shortens to 80 characters', () => {
		const label = modelLabel(hostile);
		expect(label.length).toBeLessThanOrEqual(80);
		expect(label.endsWith('…')).toBe(true);
		// eslint-disable-next-line no-control-regex
		expect(label).not.toMatch(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/);
		expect(label).not.toMatch(/\s{2,}/);
		expect(label.startsWith('a <img src=x onerror=alert(1)> lantern with')).toBe(true);
	});

	it('never cuts a character in half', () => {
		const label = modelLabel('🦊'.repeat(100));
		expect([...label].every((ch) => ch === '🦊' || ch === '…')).toBe(true);
	});

	it('escapes the name in the email and keeps the subject on one line', async () => {
		const id = randomUUID();
		await notifyForgeComplete({ userId: 'user-1', creationId: id, prompt: hostile });
		const mail = emailSend.mock.calls[0][0];
		expect(mail.subject).not.toMatch(/[\r\n]/);
		expect(mail.html).not.toContain('<img src=x');
		expect(mail.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
		const [, , payload] = insertNotification.mock.calls[0];
		expect(payload.prompt).toBe(modelLabel(hostile));
	});
});

describe('every forge email can be switched off from the email itself', () => {
	it('carries a one-click List-Unsubscribe header and a visible link for the creations category', async () => {
		await notifyForgeComplete({ userId: 'user-1', creationId: randomUUID(), prompt: 'a lamp' });
		const mail = emailSend.mock.calls[0][0];
		const header = mail.headers['List-Unsubscribe'];
		expect(header).toMatch(/^<https:\/\/three\.ws\/api\/notifications\/unsubscribe\?token=[^>]+>$/);
		expect(mail.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
		const url = header.slice(1, -1);
		expect(mail.html).toContain(url.replace(/&/g, '&amp;'));
		expect(mail.text).toContain(url);
	});
});

describe('forge webhooks', () => {
	it('raises forge.failed with a deterministic event id, so a repeat raise is dropped by the queue', async () => {
		const id = randomUUID();
		creationRows.set(id, failedRow());
		await notifyForgeFailed({ userId: 'user-1', creationId: id, prompt: 'x', error: 'boom' });
		expect(enqueued).toHaveLength(1);
		expect(enqueued[0].eventId).toBe(forgeWebhookEventId('forge.failed', id));
		expect(enqueued[0].payload.id).toBe(enqueued[0].eventId);
	});

	it('derives stable, distinct ids per event and creation', () => {
		expect(forgeWebhookEventId('forge.completed', 'abc')).toBe('evt_forge_completed_abc');
		expect(forgeWebhookEventId('forge.failed', 'abc')).toBe('evt_forge_failed_abc');
		expect(forgeWebhookEventId('forge.failed', null)).toBeNull();
	});

	it('refuses a receiver on a private address at registration and at delivery', async () => {
		for (const url of [
			'https://10.0.0.5/hook',
			'https://169.254.169.254/latest/meta-data',
			'https://rebind.example/hook',
			'https://metadata.example/hook',
			'https://127.0.0.1/hook',
		]) {
			expect(await webhookUrlProblem(url)).toBe('Webhook URL must resolve to a public address');
			const out = await deliver(url, `whsec_${Buffer.from('secret'.repeat(4)).toString('base64')}`, 'evt_1', '{}');
			expect(out.statusCode).toBeNull();
			expect(out.error).toBe('blocked_url:private_address');
		}
		expect(await webhookUrlProblem('http://receiver.example/hook')).toBe('Webhook URL must use HTTPS');
		expect(httpFetch).not.toHaveBeenCalled();
	});

	it('signs the delivered body so the receiver can verify it', async () => {
		httpFetch.mockResolvedValue(new Response('ok', { status: 200 }));
		const secret = `whsec_${Buffer.from('0123456789abcdef01234567').toString('base64')}`;
		const body = JSON.stringify({ id: 'evt_forge_completed_c1', type: 'forge.completed', data: { id: 'c1' } });
		const out = await deliver('https://receiver.example/hook', secret, 'evt_forge_completed_c1', body);
		expect(out).toMatchObject({ statusCode: 200, error: null });

		const [, init] = httpFetch.mock.calls[0];
		expect(init.redirect).toBe('manual');
		expect(init.body).toBe(body);
		const headers = init.headers;
		expect(headers['webhook-id']).toBe('evt_forge_completed_c1');
		const expected = createHmac('sha256', Buffer.from(secret.slice(6), 'base64'))
			.update(`${headers['webhook-id']}.${headers['webhook-timestamp']}.${body}`)
			.digest('base64');
		expect(headers['webhook-signature'].split(' ')).toContain(`v1,${expected}`);
	});

	it('retries a failed delivery with backoff, then gives up and records why', async () => {
		httpFetch.mockResolvedValue(new Response('down', { status: 503 }));
		deliveryRow = {
			id: 'del_1', event_id: 'evt_forge_failed_c2', event_type: 'forge.failed', payload: { id: 'evt_forge_failed_c2' },
			attempt: 0, webhook_id: 'wh_1', url: 'https://receiver.example/hook', secret: 'whsec_c2VjcmV0', active: true, auth_token_enc: null,
		};
		const first = await processDelivery('del_1');
		expect(first.status).toBe('pending');
		expect(first.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
		expect(first.attempt.error).toBe('http_503');

		deliveryRow = { ...deliveryRow, attempt: MAX_ATTEMPTS - 1 };
		const last = await processDelivery('del_1');
		expect(last.status).toBe('failed');
		expect(last.nextAttemptAt).toBeNull();
		const record = deliveryUpdates.at(-1);
		expect(record.values).toContain('failed');
		expect(record.values).toContain('http_503');
	});

	it('does not wait on a receiver that never answers', async () => {
		httpFetch.mockImplementation((_url, init) => new Promise((_, reject) => {
			init.signal.addEventListener('abort', () => reject(new Error('aborted')));
		}));
		deliveryRow = {
			id: 'del_2', event_id: 'evt_x', event_type: 'forge.completed', payload: { id: 'evt_x' },
			attempt: 0, webhook_id: 'wh_1', url: 'https://receiver.example/slow', secret: 'whsec_c2VjcmV0', active: true, auth_token_enc: null,
		};
		const started = Date.now();
		const ids = await dispatchWebhooks({ userId: 'user-1', eventType: 'forge.completed', data: { id: 'c3' }, eventId: 'evt_x' });
		expect(ids).toEqual(['del_2']);
		expect(Date.now() - started).toBeLessThan(500);
		await vi.waitFor(() => expect(httpFetch).toHaveBeenCalledTimes(1));
	});
});

describe('analytics carry no personal data', () => {
	it('logs generation and submit events without the prompt or the user', async () => {
		const lines = [];
		const spy = vi.spyOn(console, 'log').mockImplementation((line) => lines.push(String(line)));
		try {
			await recordGenerationEvent({ phase: 'done', backend: 'trellis_selfhost', tier: 'draft', path: 'text', latencyMs: 1200, prompt: 'my secret prompt', userId: 'user-9' });
			await recordSubmitOutcome({ outcome: 'job', stage: 'submit', prompt: 'my secret prompt', userId: 'user-9' });
		} finally {
			spy.mockRestore();
		}
		const logged = lines.filter((l) => l.includes('"evt":"forge_'));
		expect(logged).toHaveLength(2);
		for (const line of logged) {
			expect(line).not.toContain('my secret prompt');
			expect(line).not.toContain('user-9');
			expect(Object.keys(JSON.parse(line))).not.toEqual(expect.arrayContaining(['prompt']));
		}
	});
});

describe('push notifications for different models do not replace each other', () => {
	it('tags a forge push per creation, and other pushes per type as before', async () => {
		const { pushPayloadFor } = await import('../../api/_lib/notify-prefs.js');
		expect(pushPayloadFor('forge_complete', { creation_id: 'c1' }).tag).toBe('forge_complete:c1');
		expect(pushPayloadFor('forge_complete', { creation_id: 'c2' }).tag).toBe('forge_complete:c2');
		expect(pushPayloadFor('forge_failed', { creation_id: 'c1' }).tag).toBe('forge_failed:c1');
		expect(pushPayloadFor('forge_complete', {}).tag).toBe('forge_complete');
		expect(pushPayloadFor('skill_purchased', { creation_id: 'c1' }).tag).toBe('skill_purchased');
	});
});
