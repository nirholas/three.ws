import { describe, it, expect } from 'vitest';
import { cors } from '../api/_lib/http.js';

function call(origin, opts, method = 'POST') {
	const headers = {};
	const req = { method, headers: origin === undefined ? {} : { origin } };
	const res = {
		statusCode: 200,
		setHeader: (k, v) => (headers[k.toLowerCase()] = v),
		getHeader: (k) => headers[k.toLowerCase()],
		end: () => {},
	};
	const handled = cors(req, res, opts);
	return { headers, handled, status: res.statusCode };
}

describe('cors() opaque origin opt-in (Figma plugin iframes)', () => {
	it('does not echo Origin: null by default', () => {
		const { headers } = call('null', { methods: 'POST,OPTIONS' });
		expect(headers['access-control-allow-origin']).toBeUndefined();
	});

	it('echoes Origin: null when the endpoint opts in', () => {
		const { headers } = call('null', { methods: 'POST,OPTIONS', nullOrigin: true });
		expect(headers['access-control-allow-origin']).toBe('null');
		expect(headers['access-control-allow-credentials']).toBeUndefined();
		expect(headers['access-control-allow-headers']).toMatch(/\bauthorization\b/);
	});

	it('answers the preflight for an opted-in null origin', () => {
		const r = call('null', { methods: 'POST,OPTIONS', nullOrigin: true }, 'OPTIONS');
		expect(r.handled).toBe(true);
		expect(r.status).toBe(204);
		expect(r.headers['access-control-allow-origin']).toBe('null');
	});

	it('never combines a null origin with credentials', () => {
		const { headers } = call('null', { nullOrigin: true, credentials: true });
		expect(headers['access-control-allow-origin']).toBeUndefined();
		expect(headers['access-control-allow-credentials']).toBeUndefined();
	});

	it('leaves unknown real origins blocked', () => {
		const { headers } = call('https://evil.example', { nullOrigin: true });
		expect(headers['access-control-allow-origin']).toBeUndefined();
	});
});
