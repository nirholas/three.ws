// "See it in your room" for a captured move on /video-to-motion.
//
// The motion is already on the avatar as a GLB with its clip embedded
// (stage.exportGlb). From there, per device:
//   - iPhone / iPad: bake an animated USDZ here (src/usdz-animated.js) and open
//     Quick Look. Nothing leaves the device and no account is needed.
//   - Android and desktop: the phone's AR viewer needs a public https GLB, so
//     the GLB is hosted through /api/avatar/presign-glb (an account, as for FBX)
//     and handed to /ar/view, which also bakes the moving USDZ for an iPhone
//     that scans the desktop's QR code.

import { arViewUrl } from './ar-links.js';

/**
 * Which hand-off a device gets.
 * @param {{ os: 'ios'|'android'|'desktop', inApp: string|null }} device from detectArDevice
 * @returns {'quicklook'|'phone-link'|'qr'}
 */
export function arRoute(device) {
	if (device?.os === 'ios' && !device.inApp) return 'quicklook';
	// An in-app browser on iOS has no Quick Look; /ar/view explains the way out.
	if (device?.os === 'ios' || device?.os === 'android') return 'phone-link';
	return 'qr';
}

export class SignInRequired extends Error {
	constructor() {
		super('Sign in to send this move to your phone.');
		this.name = 'SignInRequired';
	}
}

/**
 * Host a GLB and return its public https URL.
 * @param {Blob} glbBlob
 * @param {{ fetch?: typeof fetch }} [deps]
 * @returns {Promise<string>}
 */
export async function hostGlb(glbBlob, { fetch: fetchImpl = globalThis.fetch } = {}) {
	const presign = await fetchImpl('/api/avatar/presign-glb', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ content_type: 'model/gltf-binary', bytes: glbBlob.size }),
	});
	const slot = await presign.json().catch(() => ({}));
	if (presign.status === 401) throw new SignInRequired();
	if (!presign.ok || !slot.upload_url || !slot.public_url) {
		throw new Error(slot?.message || `Could not host the model for AR (${presign.status}).`);
	}
	const put = await fetchImpl(slot.upload_url, {
		method: 'PUT',
		headers: { 'content-type': 'model/gltf-binary' },
		body: glbBlob,
	});
	if (!put.ok) throw new Error(`Uploading the model for AR failed (${put.status}).`);
	return slot.public_url;
}

/**
 * The /ar/view link for a hosted move, on this site's origin so a local or
 * preview build hands off to itself.
 */
export function moveArLink(publicUrl, { title = '', origin } = {}) {
	return arViewUrl(publicUrl, { title, origin });
}
