/**
 * Forge territory router
 * ----------------------
 * Some model licences exclude whole regions. The Hunyuan3D 2.1 and 2.0
 * community licences (Territory clause) do not grant any rights in the European Union,
 * the United Kingdom or South Korea, for the model or for its output. three.ws
 * serves those regions, so a request that originates there must never be
 * routed to a lane that runs a Tencent model.
 *
 * How the country is decided, in order:
 *   1. A territory relay (TERRITORY_RELAY_HEADER). Batch, iterate, the MCP
 *      servers and the developer API reach /api/forge by HTTP on the public
 *      origin, so the load balancer geolocates that inner request as our own
 *      server. Those callers forward the visitor's territory as a short-lived
 *      token signed with JWT_SECRET. A relay that is present always wins, and
 *      one that is forged, tampered or expired resolves to unknown.
 *   2. The headers our own load balancer sets (GEO_TRUSTED_HEADERS). When
 *      EDGE_PROOF_SECRET is configured they count only if the load balancer's
 *      proof header (EDGE_PROOF_HEADER) came with them, because the direct
 *      *.run.app URL skips the load balancer and passes a caller's geo header
 *      through untouched. With no secret configured they count as before.
 *   3. Behind a Cloudflare Tunnel (GEO_EDGE=cloudflare, set by
 *      deploy/oracle/up.sh): cf-ipcountry, and only that. The tunnel is the one
 *      way in, Cloudflare overwrites a client-sent value, and it passes the
 *      load balancer headers above through from anyone.
 *   4. Nothing else. Off the tunnel nothing strips a client-sent cf-ipcountry,
 *      or the x-vercel-ip-country header a long-retired host used to set, so
 *      both are ignored here even though analytics still reads them.
 *
 * An unknown country fails closed: the request is treated as restricted,
 * because the alternative is shipping a licensed-out model to a region we
 * could not rule out. The visitor who never names an engine notices nothing:
 * the default lanes are not Tencent lanes. Setup and verification:
 * docs/ops/gcp-production.md. Rule as built: docs/forge-pipeline.md.
 *
 * What the rule does not cover: a model finished on an allowed request is a
 * normal creation, and its gallery entry and share link are not filtered by
 * the viewer's region. The gate decides which engine runs.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

import { clientCountry } from './client-geo.js';

/**
 * The licence decision for every Forge lane that comes from the Tencent model
 * family. This record is the one place the restricted list is set: TENCENT_LANES
 * is derived from it. tests/api/forge-territory-coverage.test.js fails when a
 * lane whose id, label, vendor or blurb names Hunyuan or Tencent is added to
 * api/_lib/forge-tiers.js without an entry here, so a new lane cannot ship
 * before someone has read its licence.
 */
export const TERRITORY_DECISIONS = Object.freeze({
	hunyuan3d: Object.freeze({
		restricted: true,
		licence: 'Tencent Hunyuan3D 2.1 Community License, Territory clause (excludes EU, UK, KR)',
		note: 'Our own Hunyuan3D 2.1 worker (workers/model-hunyuan3d).',
	}),
	huggingface: Object.freeze({
		restricted: true,
		licence: 'Tencent Hunyuan3D 2.0 and 2.1 Community License, Territory clause (excludes EU, UK, KR)',
		note: 'The free Spaces lane, whose chain runs the Hunyuan3D Spaces.',
	}),
	modly_hunyuan: Object.freeze({
		restricted: true,
		licence: 'Tencent Hunyuan3D 2.0 Community License, Territory clause (excludes EU, UK, KR)',
		note: 'Our Modly worker running Hunyuan3D 2 Mini Turbo. Its sibling lane modly runs TripoSG (MIT) and is served everywhere.',
	}),
	pixal3d: Object.freeze({
		restricted: false,
		licence: 'TencentARC Pixal3D, MIT License (no territory clause)',
		note: 'Released by Tencent ARC Lab under MIT, which grants rights worldwide.',
	}),
});

export const TENCENT_LANES = Object.freeze(
	Object.entries(TERRITORY_DECISIONS)
		.filter(([, decision]) => decision.restricted)
		.map(([id]) => id),
);

// ISO 3166-1 alpha-2. EU member states, the UK and South Korea.
export const RESTRICTED_COUNTRIES = Object.freeze([
	'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE',
	'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
	'GB', 'KR',
]);

// Codes that are inside a restricted territory without being one of the listed
// countries: Aland and the EU outermost regions (French overseas departments,
// which are EU soil with their own ISO code), plus the pseudo codes geo
// databases emit for a region (EU, UK), an anonymous proxy (A1), a satellite
// link (A2), the Asia/Pacific block (AP) and "other" (O1). A pseudo code names
// no country we can rule out, so it is restricted like an unknown one.
const RESTRICTED_EXTRA = ['AX', 'GP', 'MQ', 'GF', 'RE', 'YT', 'MF', 'EU', 'UK', 'A1', 'A2', 'AP', 'O1'];

const RESTRICTED = new Set([...RESTRICTED_COUNTRIES, ...RESTRICTED_EXTRA]);

/** True when the country is in a restricted territory or could not be resolved. */
export function isRestrictedTerritory(country) {
	if (typeof country !== 'string' || !/^[A-Za-z0-9]{2}$/.test(country)) return true;
	return RESTRICTED.has(country.toUpperCase());
}

export function isTencentLane(laneId) {
	return TENCENT_LANES.includes(laneId);
}

/** Whether `laneId` may serve a request from `country`. */
export function laneAllowedInTerritory(laneId, country) {
	return !isTencentLane(laneId) || !isRestrictedTerritory(country);
}

/** Drop every lane the territory rule forbids, preserving order. */
export function filterLanesForTerritory(laneIds, country) {
	return laneIds.filter((id) => laneAllowedInTerritory(id, country));
}

/** The headers our own load balancer sets. Nothing else may decide the gate. */
export const GEO_TRUSTED_HEADERS = Object.freeze(['x-client-geo-location', 'x-client-region']);

const CLOUDFLARE_GEO_HEADERS = Object.freeze(['cf-ipcountry']);

function behindCloudflareTunnel() {
	return String(process.env.GEO_EDGE ?? '').trim().toLowerCase() === 'cloudflare';
}

/**
 * The header the load balancer adds beside the geo headers, carrying
 * EDGE_PROOF_SECRET. A request that reached Cloud Run without passing the load
 * balancer (the direct *.run.app URL) cannot carry it.
 */
export const EDGE_PROOF_HEADER = 'x-edge-proof';

/** The header a server self-call uses to carry the original visitor's territory. */
export const TERRITORY_RELAY_HEADER = 'x-forge-territory';

/** How long a relayed territory stays valid: past the slowest poll loop. */
export const TERRITORY_RELAY_TTL_SECONDS = 2 * 60 * 60;

const RELAY_VERSION = 'v1';
const RELAY_UNKNOWN = '--';
const RELAY_DOMAIN = 'forge-territory-relay';

function headerValue(req, name) {
	const v = req?.headers?.[name];
	if (Array.isArray(v)) return v.length === 1 ? v[0] : undefined;
	return v;
}

function relaySecret() {
	const secret = process.env.JWT_SECRET;
	return typeof secret === 'string' && secret.length >= 16 ? secret : null;
}

function relaySignature(secret, body) {
	return createHmac('sha256', secret).update(`${RELAY_DOMAIN}:${body}`).digest('base64url');
}

function sameSecret(a, b) {
	const x = Buffer.from(String(a), 'utf8');
	const y = Buffer.from(String(b), 'utf8');
	return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Sign a visitor's territory for a server self-call. An unknown country is
 * relayed as unknown, so the inner request stays restricted. Without a signing
 * secret the value is a marker that verifies to unknown: a missing secret can
 * only make the gate stricter.
 */
export function signTerritoryRelay(country, { now = Date.now() } = {}) {
	const secret = relaySecret();
	if (!secret) return 'unsigned';
	const code = typeof country === 'string' && /^[A-Z]{2}$/.test(country) ? country : RELAY_UNKNOWN;
	const exp = Math.floor(now / 1000) + TERRITORY_RELAY_TTL_SECONDS;
	const body = `${RELAY_VERSION}.${code}.${exp}`;
	return `${body}.${relaySignature(secret, body)}`;
}

// The code inside a relay this deployment signed and that is still valid
// (RELAY_UNKNOWN included), or null for anything else.
function signedRelayCode(value, now) {
	if (typeof value !== 'string') return null;
	const parts = value.split('.');
	if (parts.length !== 4 || parts[0] !== RELAY_VERSION) return null;
	const [version, code, expRaw, sig] = parts;
	const secret = relaySecret();
	if (!secret || !/^\d{1,12}$/.test(expRaw)) return null;
	if (!sameSecret(relaySignature(secret, `${version}.${code}.${expRaw}`), sig)) return null;
	return Number(expRaw) * 1000 < now ? null : code;
}

/** The relayed country, or null when the relay is unknown, forged, tampered or expired. */
export function verifyTerritoryRelay(value, { now = Date.now() } = {}) {
	const code = signedRelayCode(value, now);
	return code && /^[A-Z]{2}$/.test(code) ? code : null;
}

/** Whether our own server sent this request on for someone, proved by the signed relay it carries. */
export function isSignedSelfCall(req, { now = Date.now() } = {}) {
	return signedRelayCode(headerValue(req, TERRITORY_RELAY_HEADER), now) !== null;
}

/** The relay header for a self-call made on behalf of `req`'s visitor. */
export function territoryRelayHeaders(req) {
	return { [TERRITORY_RELAY_HEADER]: signTerritoryRelay(requestTerritory(req)) };
}

/** Only the relay header out of a header bag, for a poll that carries no credential. */
export function pickTerritoryRelay(headers) {
	const value = headers?.[TERRITORY_RELAY_HEADER];
	return typeof value === 'string' && value ? { [TERRITORY_RELAY_HEADER]: value } : {};
}

function edgeProofHolds(req) {
	const secret = process.env.EDGE_PROOF_SECRET;
	if (!secret) return true;
	const proof = headerValue(req, EDGE_PROOF_HEADER);
	return typeof proof === 'string' && sameSecret(proof, secret);
}

/** Country of the requester (see the header comment for the order); null when unknown. */
export function requestTerritory(req) {
	const relay = headerValue(req, TERRITORY_RELAY_HEADER);
	if (relay !== undefined) return verifyTerritoryRelay(relay);
	if (behindCloudflareTunnel()) return clientCountry(req, CLOUDFLARE_GEO_HEADERS);
	if (!edgeProofHolds(req)) return null;
	return clientCountry(req, GEO_TRUSTED_HEADERS);
}

/**
 * For the logs: which signal placed this requester ('relay', 'cloudflare',
 * 'load_balancer' or 'none') and what the licence rule made of it ('allowed',
 * 'restricted' or 'unknown'). Never the country itself.
 */
export function describeTerritory(req) {
	const country = requestTerritory(req);
	let source = 'none';
	if (headerValue(req, TERRITORY_RELAY_HEADER) !== undefined) source = 'relay';
	else if (country) source = behindCloudflareTunnel() ? 'cloudflare' : 'load_balancer';
	return { source, class: !country ? 'unknown' : isRestrictedTerritory(country) ? 'restricted' : 'allowed' };
}

/**
 * The reason a refused Tencent lane gives the caller. With no resolved country
 * it does not name a region: the caller may be somewhere the licence allows and
 * the missing piece is our location signal, so the message says that instead.
 */
export function regionRestrictedMessage(country) {
	return country
		? 'This engine is not available in your region because its model licence excludes it. Use the default engine, which is available everywhere.'
		: 'This engine is off because we could not confirm your location, and its model licence excludes some regions. Use the default engine, which is available everywhere.';
}

/**
 * The answer when nothing is left but an engine this requester's region may not
 * use. Nobody picked an engine here, so "use the default one" would be no help,
 * and a wait would be a promise no clock can keep.
 */
export function noEngineInRegionBody(country) {
	return {
		error: 'no_engine_in_region',
		message:
			(country
				? 'Free 3D generation cannot run in your region right now: the only engine working today has a licence that excludes it.'
				: 'We could not tell which country you are in, and the only engine working today has a licence that excludes some regions.') +
			' Trying again will not help until another engine is back. Nothing was charged.',
		retryable: false,
	};
}

/**
 * What this requester may not use, for GET /api/forge?territory. The answer is
 * per visitor, so it must never share the catalog's edge cache. The country
 * itself is not echoed back, only whether one resolved.
 */
export function territoryReport(req) {
	const country = requestTerritory(req);
	return {
		country_resolved: country != null,
		restricted_backends: TENCENT_LANES.filter((id) => !laneAllowedInTerritory(id, country)),
	};
}
