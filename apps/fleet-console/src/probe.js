/**
 * HTTP prober.
 *
 * An expired certificate, a domain that no longer resolves and a login wall
 * are all "not 200", and each needs a different fix. This reports the cause.
 */

import http from 'node:http';
import https from 'node:https';
import { config } from './config.js';
import { guardedLookup, isPublicAddress, literalAddress, privateAddressError } from './address.js';

/** Every state a probe can end in. The dashboard renders one chip per state. */
export const PROBE_STATES = {
	live: { label: 'Live', tone: 'good' },
	redirected: { label: 'Redirected', tone: 'good' },
	auth_required: { label: 'Auth required', tone: 'warn' },
	payment_required: { label: 'Payment required', tone: 'bad' },
	rate_limited: { label: 'Rate limited', tone: 'warn' },
	not_found: { label: 'Not found', tone: 'bad' },
	server_error: { label: 'Server error', tone: 'bad' },
	dns_failure: { label: 'DNS failure', tone: 'bad' },
	tls_failure: { label: 'TLS failure', tone: 'bad' },
	refused: { label: 'Connection refused', tone: 'bad' },
	timeout: { label: 'Timeout', tone: 'bad' },
	private_address: { label: 'Private address', tone: 'bad' },
	unreachable: { label: 'Unreachable', tone: 'bad' }
};

export const isHealthyState = (state) => state === 'live' || state === 'redirected';

/** A login wall or a rate limit means something answered, so the link is not dead. */
export const isDeadLink = (state) => !isHealthyState(state) && state !== 'auth_required' && state !== 'rate_limited';

const MAX_REDIRECTS = 10;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** The site closed the connection instead of answering. */
const DROPPED = new Set(['ECONNRESET', 'EPIPE']);

const classifyError = (error) => {
	const code = String(error?.cause?.code || error?.code || '');
	const message = String(error?.message || error || '').toLowerCase();
	if (code === 'EPRIVATE') return 'private_address';
	if (error?.name === 'AbortError' || message.includes('timeout') || code === 'ETIMEDOUT') return 'timeout';
	if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || message.includes('getaddrinfo')) return 'dns_failure';
	if (code === 'ECONNREFUSED') return 'refused';
	if (DROPPED.has(code)) return 'unreachable';
	if (code.startsWith('ERR_TLS') || code.startsWith('ERR_SSL') || code === 'EPROTO' || code === 'CERT_HAS_EXPIRED' || code === 'DEPTH_ZERO_SELF_SIGNED_CERT' || message.includes('certificate')) {
		return 'tls_failure';
	}
	return 'unreachable';
};

const classifyStatus = (status, redirected) => {
	if (status === 402) return 'payment_required';
	if (status === 401 || status === 403) return 'auth_required';
	if (status === 429) return 'rate_limited';
	if (status === 404 || status === 410) return 'not_found';
	if (status >= 500) return 'server_error';
	if (status >= 200 && status < 400) return redirected ? 'redirected' : 'live';
	return 'unreachable';
};

/** One request. Resolves with the status and redirect target; the body is never read. */
const requestOnce = (url, { method, signal, isAllowed }) =>
	new Promise((resolve, reject) => {
		const literal = literalAddress(url.hostname);
		// Node skips `lookup` when the host is already an address.
		if (literal && !isAllowed(literal)) return reject(privateAddressError());
		const client = url.protocol === 'https:' ? https : http;
		const req = client.request(
			url,
			{
				method,
				signal,
				agent: false,
				lookup: guardedLookup(isAllowed),
				// The default of 250 ms gives up on slow but working hosts.
				autoSelectFamilyAttemptTimeout: 2000,
				headers: { 'user-agent': config.userAgent, accept: 'text/html,application/json,*/*' }
			},
			(res) => {
				resolve({ status: res.statusCode, location: res.headers.location || '' });
				res.destroy();
			}
		);
		req.on('error', reject);
		// A 101 answer gives neither a response nor an error.
		req.on('upgrade', (res, socket) => {
			socket.destroy();
			resolve({ status: res.statusCode, location: '' });
		});
		req.end();
	});

/** Follow redirects by hand, so every hop goes through the address check. */
const follow = async (start, options) => {
	let url = new URL(start);
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`redirects to a ${url.protocol} address`);
		// Credentials in an address would be sent to the site.
		url.username = '';
		url.password = '';
		const { status, location } = await requestOnce(url, options);
		if (!REDIRECTS.has(status) || !location) return { status, finalUrl: url.href };
		url = new URL(location, url);
	}
	throw new Error('too many redirects');
};

/**
 * Probe one URL. Never throws.
 * @param {string} url
 * @param {{timeoutMs?:number, isAllowed?:(ip:string)=>boolean}} [options]
 * @returns {Promise<{url:string,state:string,status:number|null,ms:number,finalUrl:string,redirected:boolean,detail:string}>}
 */
export async function probeUrl(url, { timeoutMs = config.probeTimeoutMs, isAllowed = isPublicAddress } = {}) {
	const started = Date.now();
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);

	try {
		const options = { signal: controller.signal, isAllowed };
		let result = await follow(url, { ...options, method: 'HEAD' }).catch((error) => {
			if (DROPPED.has(error?.code)) return null;
			throw error;
		});
		// Many hosts answer HEAD with an error, or hang up, while GET is fine.
		if (!result || (result.status >= 400 && result.status !== 429)) result = await follow(url, { ...options, method: 'GET' });
		const { status, finalUrl } = result;
		const redirected = finalUrl !== new URL(url).href;
		return {
			url,
			state: classifyStatus(status, redirected),
			status,
			ms: Date.now() - started,
			finalUrl,
			redirected,
			detail: redirected ? `redirects to ${finalUrl}` : ''
		};
	} catch (error) {
		return {
			url,
			state: classifyError(error),
			status: null,
			ms: Date.now() - started,
			finalUrl: url,
			redirected: false,
			detail: String(error?.code === 'EPRIVATE' ? error.message : error?.code || error?.message || error).slice(0, 160)
		};
	} finally {
		clearTimeout(timer);
	}
}

export const __testables = { classifyStatus, classifyError };
