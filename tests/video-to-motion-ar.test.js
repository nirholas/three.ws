import { describe, it, expect, vi } from 'vitest';
import { arRoute, hostGlb, moveArLink, SignInRequired } from '../src/video-to-motion-ar.js';

describe('arRoute', () => {
	it('opens Quick Look on an iPhone in Safari', () => {
		expect(arRoute({ os: 'ios', inApp: null })).toBe('quicklook');
	});
	it('sends an in-app iOS browser and Android to /ar/view', () => {
		expect(arRoute({ os: 'ios', inApp: 'Instagram' })).toBe('phone-link');
		expect(arRoute({ os: 'android', inApp: null })).toBe('phone-link');
	});
	it('shows a QR code on desktop', () => {
		expect(arRoute({ os: 'desktop', inApp: null })).toBe('qr');
	});
});

const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

describe('hostGlb', () => {
	const glb = new Blob([new Uint8Array(1234)], { type: 'model/gltf-binary' });

	it('presigns with the size, uploads, and returns the public URL', async () => {
		const fetch = vi
			.fn()
			.mockResolvedValueOnce(json(200, { upload_url: 'https://up.example/put', public_url: 'https://three.ws/cdn/u/a.glb' }))
			.mockResolvedValueOnce({ ok: true, status: 200 });
		await expect(hostGlb(glb, { fetch })).resolves.toBe('https://three.ws/cdn/u/a.glb');
		expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ content_type: 'model/gltf-binary', bytes: 1234 });
		expect(fetch.mock.calls[1][0]).toBe('https://up.example/put');
		expect(fetch.mock.calls[1][1].body).toBe(glb);
	});

	it('asks a signed-out visitor to sign in', async () => {
		const fetch = vi.fn().mockResolvedValueOnce(json(401, { error: 'sign_in_required' }));
		await expect(hostGlb(glb, { fetch })).rejects.toBeInstanceOf(SignInRequired);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('passes the server message on other refusals', async () => {
		const fetch = vi.fn().mockResolvedValueOnce(json(413, { message: 'glb is too big' }));
		await expect(hostGlb(glb, { fetch })).rejects.toThrow('glb is too big');
	});

	it('reports a failed upload', async () => {
		const fetch = vi
			.fn()
			.mockResolvedValueOnce(json(200, { upload_url: 'https://up.example/put', public_url: 'https://x/a.glb' }))
			.mockResolvedValueOnce({ ok: false, status: 403 });
		await expect(hostGlb(glb, { fetch })).rejects.toThrow('(403)');
	});
});

describe('moveArLink', () => {
	it('builds an /ar/view link on the given origin', () => {
		expect(moveArLink('https://three.ws/cdn/u/a.glb', { title: 'Backflip', origin: 'http://localhost:3000' })).toBe(
			'http://localhost:3000/ar/view?src=https%3A%2F%2Fthree.ws%2Fcdn%2Fu%2Fa.glb&title=Backflip',
		);
	});
});
