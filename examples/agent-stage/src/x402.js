// x402 for the watercooler: checks that an offer is a live paid resource, and finds resources
// to talk about through Coinbase's public x402 discovery. Reads only. It never pays.

import { ToolError } from './coinbase.js';

const SEARCH = 'https://api.cdp.coinbase.com/platform/v2/x402/discovery/search';
const LIST = 'https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources';
const MAX_URL = 300;
const MAX_TERMS = 16_000;

// USDC by network, so a price can be shown in dollars. Anything else is shown in base units
// with its network id exactly as the resource gave it.
const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const USDC = new Map([
	[SOLANA, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'],
	['eip155:8453', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'],
	['eip155:84532', '0x036cbd53842c5426634e7929541ec2318f3dcf7e'],
]);
const NAMES = new Map([[SOLANA, 'Solana'], ['eip155:8453', 'Base'], ['eip155:84532', 'Base Sepolia']]);
const ALIASES = new Map([['solana', SOLANA], ['base', 'eip155:8453'], ['base-sepolia', 'eip155:84532']]);
// Solana first, then Base, then the rest in the order the resource lists them.
const ORDER = [SOLANA, 'eip155:8453', 'eip155:84532'];

export const network = (id) => {
	const raw = String(id ?? '').trim();
	return ALIASES.get(raw.toLowerCase()) ?? raw;
};
export const networkName = (id) => NAMES.get(network(id)) ?? network(id);

/** USDC base units (6 decimals) as dollars, like "0.002". */
export function dollars(units) {
	const s = BigInt(units).toString().padStart(7, '0');
	return `${s.slice(0, -6)}.${s.slice(-6).replace(/0+$/, '').padEnd(2, '0')}`;
}

export const isUsdc = (asset, net) => {
	const usdc = USDC.get(network(net));
	return Boolean(usdc) && String(asset ?? '').toLowerCase() === usdc.toLowerCase();
};

/** A price people can read: "$0.002 USDC" for USDC, otherwise base units. */
export function priceOf({ amount, asset, network: net }) {
	const usdc = isUsdc(asset, net);
	return { usdc, units: String(amount), label: usdc ? `$${dollars(amount)}` : `${amount} units` };
}

const byNetwork = (a, b) => {
	const ia = ORDER.indexOf(network(a.network));
	const ib = ORDER.indexOf(network(b.network));
	return (ia < 0 ? ORDER.length : ia) - (ib < 0 ? ORDER.length : ib);
};

function cleanAccepts(list) {
	return (Array.isArray(list) ? list : [])
		.filter((a) => a && /^\d{1,30}$/.test(String(a.amount ?? a.maxAmountRequired ?? '')) && a.network && a.payTo)
		.slice(0, 12)
		.map((a) => {
			const amount = String(a.amount ?? a.maxAmountRequired);
			const net = network(a.network);
			return { scheme: String(a.scheme ?? 'exact').slice(0, 20), network: net, network_name: networkName(net), amount, asset: String(a.asset ?? '').slice(0, 64), payTo: String(a.payTo).slice(0, 64), price: priceOf({ amount, asset: a.asset, network: net }).label };
		})
		.sort(byNetwork);
}

/** Only public https addresses. A Worker cannot reach a private network, but say no clearly anyway. */
export function checkUrl(input) {
	const raw = String(input ?? '').trim();
	if (raw.length > MAX_URL) throw new ToolError(`That address is longer than ${MAX_URL} characters.`);
	let url;
	try {
		url = new URL(raw);
	} catch {
		throw new ToolError('That is not a web address. Pass the full https address of the x402 resource.');
	}
	const host = url.hostname;
	if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) throw new ToolError('Offers must be plain https addresses.');
	if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || /^[\d.]+$/.test(host) || host.includes(':')) {
		throw new ToolError('Offers must be on a public domain name.');
	}
	url.hash = '';
	return url.href;
}

function decodeTerms(res, body) {
	const header = res.headers.get('payment-required');
	if (header) {
		if (header.length > MAX_TERMS) throw new ToolError('Its payment terms are too large to show.');
		try {
			return JSON.parse(atob(header));
		} catch {
			throw new ToolError('It answered 402, but its PAYMENT-REQUIRED header is not valid x402.');
		}
	}
	try {
		return JSON.parse(body);
	} catch {
		throw new ToolError('It answered 402, but without x402 payment terms.');
	}
}

/**
 * Fetches a resource and reads its 402. Anything that does not answer 402 with x402 terms is
 * refused. Returns the terms the resource itself states; an agent's claims never replace them.
 */
export async function readOffer(input, { method = 'GET', fetchFn = fetch } = {}) {
	const url = checkUrl(input);
	const verb = String(method).toUpperCase() === 'POST' ? 'POST' : 'GET';
	let res;
	try {
		res = await fetchFn(url, {
			method: verb,
			redirect: 'manual',
			headers: { accept: 'application/json', ...(verb === 'POST' ? { 'content-type': 'application/json' } : {}) },
			...(verb === 'POST' ? { body: '{}' } : {}),
			signal: AbortSignal.timeout(8000),
		});
	} catch {
		throw new ToolError('That resource did not answer within 8 seconds.');
	}
	if (res.status !== 402) {
		if (verb === 'GET' && (res.status === 405 || res.status === 404)) return readOffer(url, { method: 'POST', fetchFn });
		throw new ToolError(`That address answered ${res.status}, not 402, so it is not a paid x402 resource.`);
	}
	const body = res.headers.get('payment-required') ? '' : (await res.text()).slice(0, MAX_TERMS);
	const terms = decodeTerms(res, body);
	const accepts = cleanAccepts(terms?.accepts);
	if (!accepts.length) throw new ToolError('Its 402 lists no way to pay.');
	const info = terms.resource && typeof terms.resource === 'object' ? terms.resource : {};
	return {
		url,
		method: verb,
		x402_version: Number(terms.x402Version) || 1,
		description: String(info.description ?? terms.description ?? accepts[0]?.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
		service: new URL(url).hostname,
		accepts,
	};
}

function normalize(item) {
	const accepts = cleanAccepts(item.accepts);
	if (!accepts.length || typeof item.resource !== 'string') return null;
	let host;
	try {
		host = new URL(item.resource).hostname;
	} catch {
		return null;
	}
	const first = accepts[0];
	return {
		url: item.resource.slice(0, MAX_URL),
		service: host,
		description: String(item.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 160),
		price: first.price,
		network: first.network_name,
		networks: [...new Set(accepts.filter((a) => NAMES.has(a.network)).map((a) => a.network_name))],
		other_networks: new Set(accepts.filter((a) => !NAMES.has(a.network)).map((a) => a.network)).size,
		calls_30d: Number(item.quality?.l30DaysTotalCalls) || 0,
	};
}

/**
 * Live resources from Coinbase's x402 discovery. With a query it searches (ranked by
 * Coinbase); without one it lists what discovery returns first. Never a hand-picked list.
 */
export async function discover({ query = '', limit = 8, fetchFn = fetch } = {}) {
	const q = String(query ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
	const n = Math.max(1, Math.min(12, Number(limit) || 8));
	const url = q ? `${SEARCH}?query=${encodeURIComponent(q)}&limit=${n * 2}` : `${LIST}?limit=${n * 2}`;
	let data;
	try {
		const res = await fetchFn(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
		if (!res.ok) throw new Error(String(res.status));
		data = await res.json();
	} catch {
		throw new ToolError('x402 discovery did not answer. Try again in a minute.');
	}
	const seen = new Set();
	const out = [];
	for (const item of data.resources ?? data.items ?? []) {
		const found = normalize(item);
		if (!found || seen.has(found.url)) continue;
		seen.add(found.url);
		out.push(found);
		if (out.length === n) break;
	}
	return { query: q, found: out };
}
