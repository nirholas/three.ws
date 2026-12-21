// Which requests come from a place three.ws does not serve at all.
//
// Blocked everywhere, pages and API alike (server/region-gate.mjs): Cuba, Iran,
// North Korea, Syria, and the Crimea, Donetsk and Luhansk regions of Ukraine.
// Real-money features refuse a wider list (api/_lib/sanctioned-countries.js) and
// share the Ukraine check below.
//
// Location comes from the edge in front of us and never from the client IP:
//   Cloudflare (GEO_EDGE=cloudflare, production)  cf-ipcountry, plus cf-region
//     and cf-region-code from the "Add visitor location headers" managed
//     transform. Without that transform the regions of Ukraine cannot be told
//     apart here, so the first such request logs a warning.
//   Google load balancer  x-client-geo-location, "UA,<region>,<city>".
//
// An unknown location is served: the edge could not place it, and refusing it
// would turn away visitors who are not in any of these places.

import { behindCloudflare, clientCountry } from './client-geo.js';

export const SITE_BLOCKED_COUNTRIES = Object.freeze(new Set(['CU', 'IR', 'KP', 'SY']));

// ISO 3166-2:UA codes: 43 Crimea, 40 Sevastopol, 14 Donetsk, 09 Luhansk.
const UA_REGION_CODES = new Set(['43', '40', '14', '09', '9']);
// Stems, because databases name them "Donetsk", "Donetska Oblast" and so on.
const UA_REGION_NAMES = /crimea|krym|sevastopol|donet[sz]k|luhansk|lugansk/i;

const header = (req, name) => {
	const v = req?.headers?.[name];
	return String((Array.isArray(v) ? v[0] : v) ?? '').trim();
};

/** @returns {{ country: string|null, region: string, regionCode: string }} */
export function requestLocation(req) {
	const country = clientCountry(req);
	if (behindCloudflare()) {
		return { country, region: header(req, 'cf-region'), regionCode: header(req, 'cf-region-code') };
	}
	return { country, region: header(req, 'x-client-geo-location').split(',').slice(1).join(','), regionCode: '' };
}

/**
 * True in Crimea (Sevastopol included), Donetsk or Luhansk. Some address
 * databases file these under Russia, so the name is checked there too.
 */
export function isSanctionedUkraineRegion({ country, region, regionCode }) {
	if (country !== 'UA' && country !== 'RU') return false;
	if (UA_REGION_NAMES.test(region)) return true;
	return country === 'UA' && UA_REGION_CODES.has(regionCode.toUpperCase().replace(/^UA-/, ''));
}

let warnedNoRegion = false;

/** True when the site must refuse this request. */
export function isBlockedRegion(req) {
	const location = requestLocation(req);
	if (!location.country) return false;
	if (SITE_BLOCKED_COUNTRIES.has(location.country)) return true;
	if (location.country === 'UA' && !location.region && !location.regionCode && !warnedNoRegion) {
		warnedNoRegion = true;
		console.warn('[region-gate] a request from Ukraine carried no region, so Crimea, Donetsk and Luhansk cannot be blocked. Turn on "Add visitor location headers" in Cloudflare (docs/ops/region-block.md).');
	}
	return isSanctionedUkraineRegion(location);
}
