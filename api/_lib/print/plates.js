// Where a prepared plate lives, and the page that shows it.
//
// prepare_print_job stores plates under a hash of their own bytes. The files of a
// model someone paid for are private instead and reached by a link that expires.

import { keyFromPublicUrl } from '../r2.js';
import { plateKey } from '../model-listings.js';

const PUBLIC_PLATE = /^print\/job\/[0-9a-f]{32}\/plate-\d{1,3}\.stl$/;
const PRIVATE_PLATE = /^\/api\/model-listings\/plates\/([\w-]+)\/(plate-\d{1,3}\.stl)$/;

/** Where a plate link points, or null when it is not one of ours or has expired. */
export function plateSource(url) {
	const key = typeof url === 'string' ? keyFromPublicUrl(url) : null;
	if (key && PUBLIC_PLATE.test(key)) return { key, isPrivate: false };
	const path = URL.canParse(url) ? PRIVATE_PLATE.exec(new URL(url).pathname) : null;
	const privateKey = path && plateKey(path[1], path[2]);
	return privateKey ? { key: privateKey, isPrivate: true } : null;
}

/** /print, opened on finished plates: the bed, the layers and the ways to print. */
export function previewUrl(origin, { job, plates, printer = null }) {
	const params = new URLSearchParams({ job, plates: String(plates), ...(printer ? { printer } : {}) });
	return `${origin}/print?${params}`;
}
