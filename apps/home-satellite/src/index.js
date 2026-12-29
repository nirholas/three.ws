#!/usr/bin/env node
/**
 * Command line entry point.
 *
 *   node src/index.js satellite   run beside Home Assistant (the default)
 *   node src/index.js hub         join satellites to browsers elsewhere
 *   node src/index.js token       print a viewer token
 */

import { parseArgs } from 'node:util';

import { createSatelliteService, createHubService, SERVICE_VERSION } from './server.js';
import { loadIdentity } from './pairing.js';
import { signToken, ROLE } from './token.js';

const HELP = `home-satellite ${SERVICE_VERSION}

  node src/index.js satellite [flags]
    --local                 use no server: make an identity here on the first run, never dial out
    --pairing-code <code>   redeem a code from three.ws/smart-home/satellite (first run only)
    --name <name>           what Home Assistant calls this satellite
    --area <area>           suggested area for the device
    --api-base <url>        where the pairing code is redeemed (default https://three.ws)
    --state-dir <dir>       where the identity is written (default ./.satellite)
    --host <address>        address to listen on (default 0.0.0.0)
    --wyoming-port <port>   TCP port Home Assistant connects to (default 10700)
    --viewer-port <port>    HTTP and WebSocket port for screens (default 10701)
    --no-hub                do not dial a hub; a paired satellite still asks --api-base at start

  node src/index.js hub [flags]
    --port <port>           listen port (default $PORT, or 8080)

  node src/index.js token [flags]
    --state-dir <dir>       where the identity is stored (default ./.satellite)
    --ttl <seconds>         how long the token is accepted (default 3600)
`;

const fail = (message) => {
	console.error(message);
	process.exit(2);
};

const text = { type: 'string' };
const yes = { type: 'boolean' };
let parsed;
try {
	parsed = parseArgs({
		allowPositionals: true,
		options: {
			help: { type: 'boolean', short: 'h' },
			local: yes,
			'no-hub': yes,
			'pairing-code': text,
			name: text,
			area: text,
			'api-base': text,
			'state-dir': text,
			host: text,
			'wyoming-port': text,
			'viewer-port': text,
			port: text,
			ttl: text,
		},
	});
} catch (err) {
	fail(`${err.message}\nRun with --help for the flags.`);
}
const { values, positionals } = parsed;
const env = process.env;

if (values.help) {
	process.stdout.write(HELP);
	process.exit(0);
}

const role = positionals[0] || env.SATELLITE_ROLE || 'satellite';
if (positionals.length > 1 || !['satellite', 'hub', 'token'].includes(role)) {
	fail(`unknown command: ${positionals.join(' ') || role}\nUse satellite, hub or token.`);
}

const port = (flag, value) => {
	const number = Number(value);
	if (!Number.isInteger(number) || number < 0 || number > 65535) fail(`${flag} is not a port: ${value}`);
	return number;
};
const stateDir = values['state-dir'] || env.SATELLITE_STATE_DIR || './.satellite';
const log = (entry) => process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`);

const closeOnSignal = (event, close) => {
	for (const signal of ['SIGTERM', 'SIGINT']) {
		process.on(signal, () => {
			log({ level: 'info', event, signal });
			close().then(() => process.exit(0), () => process.exit(1));
		});
	}
};

if (role === 'token') {
	// Signs from the stored identity without starting anything, because the ports
	// are taken by the running satellite. Prints the token and nothing else.
	const identity = await loadIdentity(stateDir).catch((err) => fail(err.message));
	if (!identity) {
		console.error('this satellite has no identity yet, so it has no viewers to let in');
		process.exit(1);
	}
	const ttl = Number(values.ttl || env.VIEWER_TOKEN_TTL || 3600);
	if (!(ttl > 0 && Number.isFinite(ttl))) fail('--ttl is not a number of seconds');
	process.stdout.write(`${signToken({ sid: identity.satellite_id, role: ROLE.VIEWER }, identity.secret, ttl)}\n`);
} else if (role === 'hub') {
	if (!env.HOME_SATELLITE_HUB_SECRET) fail('set HOME_SATELLITE_HUB_SECRET, the key that signs room tokens');
	const service = await createHubService({ port: port('--port', values.port || env.PORT || 8080), log });
	closeOnSignal('hub.shutdown', () => service.close());
} else {
	const service = await createSatelliteService({
		stateDir,
		apiBase: values['api-base'] || env.THREE_WS_API_BASE || 'https://three.ws',
		pairingCode: values['pairing-code'] || env.THREE_WS_PAIRING_CODE || null,
		local: values.local || env.SATELLITE_LOCAL === 'on',
		name: values.name || env.SATELLITE_NAME || 'three.ws agent',
		area: values.area || env.SATELLITE_AREA || null,
		host: values.host || env.BIND_HOST || '0.0.0.0',
		wyomingPort: port('--wyoming-port', values['wyoming-port'] || env.WYOMING_PORT || 10700),
		viewerPort: port('--viewer-port', values['viewer-port'] || env.VIEWER_PORT || 10701),
		hub: !values['no-hub'] && env.SATELLITE_HUB !== 'off',
		log,
	});

	closeOnSignal('satellite.shutdown', () => service.close());

	const health = service.health();
	log({ level: 'info', event: 'satellite.ready', ...health });
	// Without an identity it stays up: /healthz and Home Assistant's log then say what is missing.
	if (!health.paired) log({ level: 'warn', event: 'satellite.unpaired', message: health.pairing_error });
}
