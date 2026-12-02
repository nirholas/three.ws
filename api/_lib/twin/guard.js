// The dial guard for twin sources.
//
// A twin is a server on the public internet opening a TCP socket to an address
// a customer typed. That is an SSRF primitive unless it is fenced, so every
// host is resolved once, refused if ANY answer is private, and the connection
// is then made to the validated address, never to the name (a second lookup at
// connect time is how DNS rebinding gets past a check). The adapter is handed
// the pinned address plus the original name as the TLS server name.
//
// Plants that cannot accept inbound connections (a PLC network behind a
// firewall) are the dial-out relay's job, not a reason to relax this guard.
//
// Local development against a real broker on loopback needs the same seam the
// home guard has, and the same three properties: read once at module load, off
// unless TWIN_ALLOW_LOCAL=1, and positively off on any Cloud Run revision
// (K_SERVICE is stamped by the platform and cannot be unset).

import { isPrivateAddress, resolvePublicHost, SsrfError } from '../ssrf.js';
import { TWIN_ERR, TwinError } from './adapter.js';
import { relayEndpoint } from './relay.js';

const ALLOW_LOCAL = !process.env.K_SERVICE && process.env.NODE_ENV !== 'production' && process.env.TWIN_ALLOW_LOCAL === '1';

const MQTT_PROTOCOLS = new Set(['mqtt', 'mqtts', 'ws', 'wss']);
const PORT_MIN = 1;
const PORT_MAX = 65535;

async function pin(host) {
	const literal = /^[\d.]+$|:/.test(host);
	if (ALLOW_LOCAL) {
		const { lookup } = await import('node:dns/promises');
		const rows = await lookup(host, { all: true });
		return rows[0]?.address;
	}
	if (literal) {
		const family = host.includes(':') ? 6 : 4;
		if (isPrivateAddress(host, family)) {
			throw new TwinError(TWIN_ERR.BLOCKED_HOST, `${host} is a private address. three.ws cannot route to it. Expose the source on a public address, or connect it through the dial-out relay.`);
		}
		return host;
	}
	try {
		const rows = await resolvePublicHost(host);
		return rows[0].address;
	} catch (err) {
		if (err instanceof SsrfError) {
			const msg = err.code === 'private_address' ? `${host} resolves to a private address. three.ws cannot route to it. Use a public address or the dial-out relay.` : `${host} could not be resolved (${err.code}).`;
			throw new TwinError(TWIN_ERR.BLOCKED_HOST, msg);
		}
		throw err;
	}
}

function checkPort(port, fallback) {
	const n = port === undefined || port === null || port === '' ? fallback : Number(port);
	if (!Number.isInteger(n) || n < PORT_MIN || n > PORT_MAX) throw new TwinError(TWIN_ERR.BAD_CONFIG, 'The port must be a whole number from 1 to 65535.');
	return n;
}

/**
 * Turn stored twin config plus its decrypted secret into the exact object an
 * adapter takes, with the host pinned.
 *
 * @param {'mqtt'|'opcua'} kind
 * @param {object} config non-secret fields
 * @param {object} secret decrypted secret fields (password, key, cert, ca)
 * @param {{ twinId?: string }} [ctx] a relayed twin dials its live relay session on loopback, never the network
 */
export async function dialConfig(kind, config, secret = {}, ctx = {}) {
	if (kind === 'mqtt') {
		const protocol = config.protocol || 'mqtts';
		if (!MQTT_PROTOCOLS.has(protocol)) throw new TwinError(TWIN_ERR.BAD_CONFIG, 'protocol must be mqtt, mqtts, ws or wss.');
		if (!config.host || typeof config.host !== 'string') throw new TwinError(TWIN_ERR.BAD_CONFIG, 'An MQTT twin needs a broker host.');
		const tls = protocol === 'mqtts' || protocol === 'wss';
		if (!tls && !ALLOW_LOCAL && !(config.allowPlaintext === true)) {
			throw new TwinError(TWIN_ERR.BAD_CONFIG, 'Plain mqtt:// sends the broker password in clear text. Use mqtts:// (port 8883), or set allowPlaintext if the broker has no credentials and carries nothing sensitive.');
		}
		const address = await pin(config.host);
		return {
			host: address,
			servername: config.host,
			port: checkPort(config.port, tls ? 8883 : 1883),
			protocol,
			username: config.username || undefined,
			password: secret.password || undefined,
			ca: secret.ca || undefined,
			cert: secret.cert || undefined,
			key: secret.key || undefined,
			rejectUnauthorized: config.rejectUnauthorized !== false,
			writeTopics: Array.isArray(config.writeTopics) ? config.writeTopics.filter((t) => typeof t === 'string') : [],
		};
	}
	if (kind === 'opcua') {
		let url;
		try {
			url = new URL(String(config.endpointUrl || ''));
		} catch {
			throw new TwinError(TWIN_ERR.BAD_CONFIG, 'endpointUrl must look like opc.tcp://host:4840/path.');
		}
		if (url.protocol !== 'opc.tcp:') throw new TwinError(TWIN_ERR.BAD_CONFIG, 'endpointUrl must start with opc.tcp://.');
		let address;
		let port;
		if (config.relay === true) {
			if (!ctx.twinId) throw new TwinError(TWIN_ERR.BAD_CONFIG, 'A relayed twin must be saved before it can connect.');
			const ep = relayEndpoint(ctx.twinId);
			address = ep.host;
			port = ep.port;
		} else {
			address = await pin(url.hostname.replace(/^\[|\]$/g, ''));
			port = checkPort(url.port, 4840);
		}
		const host = address.includes(':') ? `[${address}]` : address;
		return {
			endpointUrl: `opc.tcp://${host}:${port}${url.pathname === '/' ? '' : url.pathname}`,
			securityMode: config.securityMode || 'SignAndEncrypt',
			securityPolicy: config.securityPolicy || undefined,
			username: config.username || undefined,
			password: secret.password || undefined,
			trustServerCertificate: config.trustServerCertificate === true,
			publishingIntervalMs: config.publishingIntervalMs,
			samplingIntervalMs: config.samplingIntervalMs,
		};
	}
	throw new TwinError(TWIN_ERR.BAD_CONFIG, `No dial config for ${kind}.`);
}
