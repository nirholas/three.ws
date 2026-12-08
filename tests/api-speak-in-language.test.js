// The HTTP face of /api/tts/speak-in-language. The orchestration and the gate
// have their own suites (speak-in-language, translation-check); this pins what
// a client designs its states from: the GET language list, and one status and
// code per failure, each carrying the data that state needs (the supported set,
// the failed check, the translated line when only the voice failed).

import { vi, describe, it, expect, beforeEach } from 'vitest';

const speakInLanguage = vi.fn();

vi.mock('../api/_lib/speak-in-language.js', async (importOriginal) => {
	const real = await importOriginal();
	return { ...real, speakInLanguage: (...args) => speakInLanguage(...args) };
});
vi.mock('../api/_lib/auth.js', () => ({
	getSessionUser: async () => null,
	authenticateBearer: async () => null,
	extractBearer: () => null,
}));

const { default: handler } = await import('../api/tts/speak-in-language.js');
const { unsupportedLanguageError, SPEAK_LANGUAGES } = await import('../api/_lib/speak-languages.js');
const { CHECK_THRESHOLD } = await import('../api/_lib/translation-check.js');

function mockRes() {
	return {
		statusCode: 200,
		_headers: {},
		_body: '',
		setHeader(k, v) {
			this._headers[k.toLowerCase()] = v;
		},
		getHeader(k) {
			return this._headers[k.toLowerCase()];
		},
		end(b) {
			this._body = b || '';
		},
		get headersSent() {
			return false;
		},
		get writableEnded() {
			return false;
		},
		get json() {
			return JSON.parse(this._body);
		},
	};
}

let ipCounter = 0;
function req(methodName, body) {
	const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
	ipCounter += 1;
	return {
		method: methodName,
		url: '/api/tts/speak-in-language',
		headers: {
			accept: 'application/json',
			origin: 'http://localhost:3000',
			'x-forwarded-for': `10.0.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`,
			...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}),
		},
		socket: { remoteAddress: '127.0.0.1' },
		on(event, cb) {
			if (event === 'data' && payload) cb(payload);
			if (event === 'end') cb();
			return this;
		},
	};
}

async function call(methodName, body) {
	const res = mockRes();
	await handler(req(methodName, body), res);
	return res;
}

beforeEach(() => speakInLanguage.mockReset());

describe('GET', () => {
	it('lists the probe-confirmed languages with the probe date and the gate threshold', async () => {
		const res = await call('GET');
		expect(res.statusCode).toBe(200);
		const body = res.json;
		expect(body.probedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(body.threshold).toBe(CHECK_THRESHOLD);
		expect(body.languages.map((l) => l.code)).toEqual(SPEAK_LANGUAGES.map((l) => l.code));
		expect(body.languages.find((l) => l.code === 'ja')).toMatchObject({ native: '日本語', tag: 'ja-JP' });
	});
});

describe('POST', () => {
	it('passes the line through and answers the spoken result', async () => {
		speakInLanguage.mockResolvedValueOnce({ target: { code: 'es', text: 'Hola.' }, audio: { base64: 'UklGRg==' }, cached: false });
		const res = await call('POST', { text: 'Hello.', to: 'es', keep: ['three.ws', 7] });
		expect(res.statusCode).toBe(200);
		expect(res.json.target.text).toBe('Hola.');
		expect(speakInLanguage).toHaveBeenCalledWith({ text: 'Hello.', from: 'en', to: 'es', voice: undefined, keep: ['three.ws'] });
	});

	it('answers 400 with the full supported set for an unsupported language', async () => {
		speakInLanguage.mockRejectedValueOnce(unsupportedLanguageError('ko', 'to'));
		const res = await call('POST', { text: 'Hello.', to: 'ko' });
		expect(res.statusCode).toBe(400);
		expect(res.json).toMatchObject({ error: 'unsupported_language', field: 'to' });
		expect(res.json.error_description).toContain('"ko"');
		expect(res.json.supported.map((l) => l.code)).toEqual(SPEAK_LANGUAGES.map((l) => l.code));
	});

	it('answers 422 with the failed check so the client can say why', async () => {
		const check = { score: 31.4, threshold: CHECK_THRESHOLD, coverage: 0.5, attempts: 2, backTranslation: 'Something else.' };
		speakInLanguage.mockRejectedValueOnce(Object.assign(new Error('The translation did not hold up.'), { code: 'translation_check_failed', check }));
		const res = await call('POST', { text: 'Hello.', to: 'fr' });
		expect(res.statusCode).toBe(422);
		expect(res.json).toMatchObject({ error: 'translation_check_failed', check });
	});

	it('answers 502 with the translated line when only the voice failed', async () => {
		const translated = { code: 'de', native: 'Deutsch', text: 'Hallo.', check: { score: 88 } };
		speakInLanguage.mockRejectedValueOnce(Object.assign(new Error('The German voice could not speak this line right now.'), { code: 'speech_unavailable', translated }));
		const res = await call('POST', { text: 'Hello.', to: 'de' });
		expect(res.statusCode).toBe(502);
		expect(res.json).toMatchObject({ error: 'speech_unavailable', translated });
	});

	it('maps the remaining codes to their statuses', async () => {
		for (const [code, status] of [
			['invalid_text', 400],
			['rate_limited', 429],
			['translation_invalid', 502],
			['translation_unavailable', 503],
		]) {
			speakInLanguage.mockRejectedValueOnce(Object.assign(new Error(code), { code }));
			const res = await call('POST', { text: 'Hello.', to: 'es' });
			expect(res.statusCode, code).toBe(status);
			expect(res.json.error).toBe(code);
		}
	});

	it('refuses a body that is not JSON', async () => {
		const res = mockRes();
		const r = req('POST', { text: 'x' });
		r.headers['content-type'] = 'text/plain';
		await handler(r, res);
		expect(res.statusCode).toBe(415);
		expect(speakInLanguage).not.toHaveBeenCalled();
	});
});
