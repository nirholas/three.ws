// What CAD Forge says and offers while its builder is offline, or a saved
// part's files cannot be fetched.

export const OFFLINE_MESSAGE = 'The CAD builder is offline, so parts cannot be made or changed right now.';

const OFFLINE_CODES = new Set(['cad_unavailable', 'unconfigured']);

export function isBuilderOffline(err) {
	return OFFLINE_CODES.has(err?.code);
}

/** Forge, on the tab that fits what the visitor already entered here. */
export function forgeHref({ prompt = '', photos = 0 } = {}) {
	const words = prompt.trim();
	if (words) return `/forge?${new URLSearchParams({ prompt: words })}`;
	return photos ? '/forge?mode=image' : '/forge';
}

/**
 * True only when the server says the file is gone. A failed check is not proof,
 * so the link stays usable.
 */
export async function isFileMissing(url) {
	try {
		return (await fetch(url, { method: 'HEAD' })).status === 404;
	} catch {
		return false;
	}
}
