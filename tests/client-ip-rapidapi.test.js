// clientIp() behind the RapidAPI gateway.
//
// RapidAPI proxies every Hub call to https://three.ws from its own egress IPs.
// It puts the consumer's IP in X-Forwarded-For, and our load balancer then
// appends the RapidAPI egress address and its own hop:
//
//     X-Forwarded-For: <caller-supplied…>, <consumer-ip>, <rapidapi-egress-ip>, <lb-ip>
//
// Without special handling clientIp returns the egress IP, so every RapidAPI
// consumer on earth shares ONE per-IP bucket and the first busy consumer
// rate-limits all the others. RapidAPI signs each proxied request with a
// per-API X-RapidAPI-Proxy-Secret. Only when that secret matches one we hold
// (RAPIDAPI_PROXY_SECRET, comma-separated for several listings) may clientIp
// skip the gateway hop. An unsigned or wrongly signed request must keep the
// old behaviour, or anyone could send the header and pick their own bucket.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const CONSUMER_A = '203.0.113.7';
const CONSUMER_B = '203.0.113.8';
const RAPID_EGRESS = '34.120.0.10';
const LB = '35.191.0.1';
const SPOOF = '198.51.100.99';
const SECRET_3D = 'rapid-secret-3d-0123456789abcdef';
const SECRET_CRYPTO = 'rapid-secret-crypto-fedcba9876543210';

function req(headers = {}) {
	return { headers: { host: 'three.ws', ...headers }, socket: { remoteAddress: '169.254.1.1' } };
}

async function load(secretEnv) {
	vi.resetModules();
	delete process.env.TRUSTED_PROXY_HOPS;
	if (secretEnv === undefined) delete process.env.RAPIDAPI_PROXY_SECRET;
	else process.env.RAPIDAPI_PROXY_SECRET = secretEnv;
	return (await import('../api/_lib/rate-limit.js')).clientIp;
}

const ORIGINAL = process.env.RAPIDAPI_PROXY_SECRET;
beforeEach(() => vi.resetModules());
afterEach(() => {
	if (ORIGINAL === undefined) delete process.env.RAPIDAPI_PROXY_SECRET;
	else process.env.RAPIDAPI_PROXY_SECRET = ORIGINAL;
});

const viaRapid = (consumer, secret, extraLeft = '') => ({
	'x-forwarded-for': `${extraLeft}${consumer}, ${RAPID_EGRESS}, ${LB}`,
	...(secret !== undefined ? { 'x-rapidapi-proxy-secret': secret } : {}),
});

describe('clientIp with a verified RapidAPI proxy secret', () => {
	it('keys on the consumer, not the RapidAPI egress IP', async () => {
		const clientIp = await load(SECRET_3D);
		expect(clientIp(req(viaRapid(CONSUMER_A, SECRET_3D)))).toBe(CONSUMER_A);
	});

	it('gives two RapidAPI consumers two buckets', async () => {
		const clientIp = await load(SECRET_3D);
		const a = clientIp(req(viaRapid(CONSUMER_A, SECRET_3D)));
		const b = clientIp(req(viaRapid(CONSUMER_B, SECRET_3D)));
		expect(a).not.toBe(b);
	});

	it('ignores consumer-forged entries to the left of the consumer IP', async () => {
		const clientIp = await load(SECRET_3D);
		const ip = clientIp(req(viaRapid(CONSUMER_A, SECRET_3D, `${SPOOF}, 10.0.0.1, `)));
		expect(ip).toBe(CONSUMER_A);
	});

	it('accepts any secret in a comma-separated list (one per listing)', async () => {
		const clientIp = await load(` ${SECRET_3D} , ${SECRET_CRYPTO} `);
		expect(clientIp(req(viaRapid(CONSUMER_A, SECRET_3D)))).toBe(CONSUMER_A);
		expect(clientIp(req(viaRapid(CONSUMER_B, SECRET_CRYPTO)))).toBe(CONSUMER_B);
	});
});

describe('clientIp without a verified RapidAPI secret keeps the old key', () => {
	it('a wrong secret cannot skip a hop', async () => {
		const clientIp = await load(SECRET_3D);
		expect(clientIp(req(viaRapid(CONSUMER_A, 'guess')))).toBe(RAPID_EGRESS);
	});

	it('a missing secret header cannot skip a hop', async () => {
		const clientIp = await load(SECRET_3D);
		expect(clientIp(req(viaRapid(CONSUMER_A, undefined)))).toBe(RAPID_EGRESS);
	});

	it('nothing is trusted when the server holds no secret, even an empty header', async () => {
		const clientIp = await load(undefined);
		expect(clientIp(req(viaRapid(CONSUMER_A, '')))).toBe(RAPID_EGRESS);
		const clientIpEmpty = await load('');
		expect(clientIpEmpty(req(viaRapid(CONSUMER_A, '')))).toBe(RAPID_EGRESS);
	});

	it('a direct (non-RapidAPI) caller is unaffected by the feature', async () => {
		const clientIp = await load(SECRET_3D);
		expect(clientIp(req({ 'x-forwarded-for': `${SPOOF}, ${CONSUMER_A}, ${LB}` }))).toBe(CONSUMER_A);
	});

	it('a signed request with too short a chain degrades safely to the leftmost entry', async () => {
		const clientIp = await load(SECRET_3D);
		expect(
			clientIp(req({ 'x-forwarded-for': `${RAPID_EGRESS}, ${LB}`, 'x-rapidapi-proxy-secret': SECRET_3D })),
		).toBe(RAPID_EGRESS);
	});
});
