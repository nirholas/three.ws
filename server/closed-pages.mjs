// Pages that are built but switched off. A closed page answers the site's
// normal 404 at every URL that would reach its file, in HTML and in Markdown.
//
// The check runs on the resolved file, not the request path, so /analytics,
// /analytics.html and percent-encoded spellings of either are all covered.

import path from 'node:path';
import { isPlatformAnalyticsPublic } from '../api/_lib/platform-analytics-public.js';

const GATED = new Map([['analytics.html', isPlatformAnalyticsPublic]]);

/** True when `file` (an absolute path under `distRoot`) is switched off. */
export function isClosedPage(distRoot, file) {
	const isOpen = GATED.get(path.relative(distRoot, file));
	return isOpen ? !isOpen() : false;
}
