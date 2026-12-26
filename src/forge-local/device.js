// Whether this is a phone or tablet, which cannot run the on-device 3D engine.
// Apart from client.js so a page can ask without loading the engine's code.

export function isPhone(nav = globalThis.navigator) {
	const ua = nav?.userAgent || '';
	// iPadOS names itself a Mac; only it has a multi-touch screen.
	return /Android|iPhone|iPad|Mobile/i.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1);
}
