// The webcam sign input (src/sign-input.js) opens the camera on two surfaces:
// the /sign-language demo (fingerspelling and word signs) and the agent chat
// on /app and /app-next (src/nich-agent.js, mounted by src/app.js). The
// site-wide Permissions-Policy denies the camera, so Chromium refused
// getUserMedia before any prompt ("Permissions policy violation: camera is
// not allowed in this document") and every visitor landed on "Camera access
// is blocked" (found driving /sign-language with a fake camera in headless
// Chromium, 2026-12-08).

import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import { loadRouteTable, resolvePhase1 } from '../server/route-resolve.mjs';

const { phase1Routes } = loadRouteTable(fileURLToPath(new URL('../vercel.json', import.meta.url)));

function permissionsFor(pathname) {
	const url = new URL(pathname, 'https://three.ws');
	const req = { method: 'GET', headers: { host: 'three.ws' }, query: {} };
	return resolvePhase1(phase1Routes, req, url).headers['permissions-policy'] || '';
}

const CAMERA_PAGES = ['/sign-language', '/sign-language/', '/sign-language.html', '/app', '/app/', '/app-next', '/app-next/'];

describe('sign input camera permissions policy', () => {
	it.each(CAMERA_PAGES)('lets %s open the camera', (path) => {
		expect(permissionsFor(path)).toContain('camera=(self)');
	});

	it('keeps the microphone, location and the other site-wide denials on those pages', () => {
		for (const path of CAMERA_PAGES) {
			const policy = permissionsFor(path);
			for (const denied of ['microphone=()', 'geolocation=()', 'display-capture=()', 'usb=()', 'serial=()', 'midi=()']) {
				expect(policy, `${path} ${denied}`).toContain(denied);
			}
		}
	});

	it('does not widen the grant to any other page', () => {
		for (const path of ['/', '/pricing', '/sign-languages', '/apps', '/app/extra', '/app-nextx', '/api/asl-recognition']) {
			expect(permissionsFor(path), path).toContain('camera=()');
		}
	});
});
