/**
 * Puts the pieces together into the two services that can be run.
 *
 *   createSatelliteService()  runs at home, beside Home Assistant. It listens for
 *                             Wyoming on TCP, serves viewers on the local
 *                             network, and can dial out to a hub.
 *   createHubService()        runs on a server and joins satellites to viewers.
 *
 * With the hub link open, a viewer behind the hub sends its microphone and
 * receives the spoken answers through the hub. With the hub off, audio goes only
 * to Home Assistant and to viewers that connect directly.
 */

import { WyomingSatellite } from './satellite.js';
import { createViewerServer, createHub, createHubLink } from './bridge.js';
import { loadIdentity, saveIdentity, claimPairingCode, createLocalIdentity, prepareStateDir, refreshHubToken } from './pairing.js';
import { signToken, ROLE } from './token.js';
import { WYOMING_VERSION } from './protocol.js';

export const SERVICE_VERSION = '1.0.0';

/** Refresh the hub token this long before it expires. */
const HUB_TOKEN_LEAD_SECONDS = 600;

/** Seconds until the next hub token refresh. Capped, because timers overflow at 24.8 days and then fire at once. */
export function refreshDelaySeconds(expires, now = Math.floor(Date.now() / 1000)) {
	return Math.min(86_400, Math.max(60, (Number.isFinite(expires) ? expires : 0) - now - HUB_TOKEN_LEAD_SECONDS));
}

const stamp = (entry) => JSON.stringify({ ts: new Date().toISOString(), ...entry });

/**
 * @param {object} options
 * @param {string} [options.stateDir]        Where the identity is persisted.
 * @param {string} [options.apiBase]         three.ws base URL.
 * @param {string|null} [options.pairingCode] Redeemed once, on first start.
 * @param {boolean} [options.local=false]    Contact no server. On first start, make an identity here instead of pairing.
 * @param {string} [options.name]
 * @param {string|null} [options.area]
 * @param {number} [options.wyomingPort=10700]
 * @param {number} [options.viewerPort=10701]
 * @param {string} [options.host='0.0.0.0']
 * @param {boolean} [options.hub=true]       Dial out when the identity has a hub.
 * @param {(entry: object) => void} [options.log]
 * @param {typeof fetch} [options.fetchImpl]
 */
export async function createSatelliteService({
	stateDir = process.env.SATELLITE_STATE_DIR || './.satellite',
	apiBase = process.env.THREE_WS_API_BASE || 'https://three.ws',
	pairingCode = process.env.THREE_WS_PAIRING_CODE || null,
	local = process.env.SATELLITE_LOCAL === 'on',
	name = process.env.SATELLITE_NAME || 'three.ws agent',
	area = process.env.SATELLITE_AREA || null,
	wyomingPort = Number(process.env.WYOMING_PORT || 10700),
	viewerPort = Number(process.env.VIEWER_PORT || 10701),
	host = process.env.BIND_HOST || '0.0.0.0',
	hub = process.env.SATELLITE_HUB !== 'off',
	log = (entry) => console.log(stamp(entry)),
	fetchImpl = fetch,
} = {}) {
	let identity = await loadIdentity(stateDir);
	let pairingError = null;
	let claimedNow = false;

	if (!identity && local) {
		identity = createLocalIdentity({ name });
		await saveIdentity(stateDir, identity);
		log({ level: 'info', event: 'identity.created', satellite_id: identity.satellite_id });
	} else if (!identity && pairingCode) {
		log({ level: 'info', event: 'pairing.claiming' });
		try {
			await prepareStateDir(stateDir);
			identity = await claimPairingCode({ apiBase, code: pairingCode, name, version: SERVICE_VERSION, area, fetchImpl });
			await saveIdentity(stateDir, identity);
			claimedNow = true;
			log({ level: 'info', event: 'pairing.claimed', satellite_id: identity.satellite_id, agent: identity.agent?.name || null });
		} catch (err) {
			pairingError = err.message;
			log({ level: 'error', event: 'pairing.failed', message: err.message, code: err.code || null });
		}
	} else if (!identity) {
		pairingError = 'no identity yet: start with --local or with a pairing code';
		log({ level: 'error', event: 'pairing.missing' });
	}

	// Pick up a renamed agent, a new avatar or a new hub. A failure is only logged:
	// the voice assistant must start whether or not three.ws answers.
	if (identity?.api_base && !claimedNow && !local) {
		try {
			const next = await refreshHubToken({ identity, fetchImpl });
			identity = { ...identity, ...next };
			await saveIdentity(stateDir, identity);
			log({ level: 'info', event: 'session.refreshed', agent: identity.agent?.name || null, hub: !!identity.hub_url });
		} catch (err) {
			log({ level: 'warn', event: 'session.refresh_failed', message: err.message });
		}
	}

	const paired = !!identity;
	const displayName = identity?.name || name;

	// Declared before the satellite, which may call `hasViewer` as soon as it listens.
	let viewerServer = null;
	let viewerAddress = null;
	let hubLink = null;
	let hubRefresh = null;
	const viewerCount = () => (viewerServer?.viewers || 0) + (hubLink?.viewers || 0);
	const satellite = new WyomingSatellite({
		name: displayName,
		description: identity?.agent?.name
			? `${identity.agent.name}, a three.ws agent with a face, a voice and a body`
			: 'A three.ws agent with a face, a voice and a body',
		version: SERVICE_VERSION,
		area,
		paired,
		hasViewer: () => viewerCount() > 0,
	});
	satellite.on('log', log);
	satellite.on('state', ({ state, detail }) => log({ level: 'debug', event: 'satellite.state', state, detail }));

	const wyomingAddress = await satellite.listen(wyomingPort, host);
	log({ level: 'info', event: 'wyoming.listening', host: wyomingAddress.address, port: wyomingAddress.port, paired });

	const identityForViewer = {
		name: displayName,
		agent: identity?.agent || null,
		version: SERVICE_VERSION,
	};

	const health = () => ({
		ok: paired,
		service: 'home-satellite',
		version: SERVICE_VERSION,
		wyoming: WYOMING_VERSION,
		paired,
		pairing_error: pairingError,
		satellite_id: identity?.satellite_id || null,
		agent: identity?.agent || null,
		hub_connected: !!hubLink?.connected,
		viewers: viewerCount(),
		...satellite.snapshot(),
	});

	// This runs without an identity too, so that /healthz can say what is missing.
	viewerServer = createViewerServer({
		satellite,
		satelliteId: identity?.satellite_id || null,
		secret: identity?.secret || null,
		identity: identityForViewer,
		health,
		pairingError,
		onLog: log,
	});
	viewerAddress = await viewerServer.listen(viewerPort, host);
	log({ level: 'info', event: 'viewer.listening', host: viewerAddress.address, port: viewerAddress.port, paired });

	if (paired && hub && !local && identity.hub_url) {
		// The token is read on every dial, so a reconnect uses the latest one.
		hubLink = createHubLink({
			satellite,
			url: identity.hub_url,
			token: () => identity.hub_token,
			identity: identityForViewer,
			onLog: log,
		});

		const refresh = async () => {
			try {
				const next = await refreshHubToken({ identity, fetchImpl });
				identity = { ...identity, ...next };
				await saveIdentity(stateDir, identity);
				log({ level: 'info', event: 'hub.token_refreshed', expires: identity.hub_token_exp });
			} catch (err) {
				log({ level: 'warn', event: 'hub.token_refresh_failed', message: err.message });
			}
		};
		const schedule = () => {
			hubRefresh = setTimeout(async () => {
				await refresh();
				schedule();
			}, refreshDelaySeconds(identity.hub_token_exp) * 1000);
			hubRefresh.unref?.();
		};
		schedule();
	}

	return {
		satellite,
		identity,
		wyomingPort: wyomingAddress.port,
		viewerPort: viewerAddress?.port ?? null,
		/**
		 * Mint a token for a viewer on the local network.
		 * @param {number} [ttlSeconds=900]
		 */
		viewerToken(ttlSeconds = 900) {
			if (!identity) return null;
			return signToken({ sid: identity.satellite_id, role: ROLE.VIEWER }, identity.secret, ttlSeconds);
		},
		health,
		async close() {
			if (hubRefresh) clearTimeout(hubRefresh);
			hubLink?.close();
			await viewerServer?.close();
			await satellite.close();
		},
	};
}

/**
 * @param {object} options
 * @param {string} [options.secret]  Hub token signing key.
 * @param {number} [options.port]
 * @param {(entry: object) => void} [options.log]
 */
export async function createHubService({
	secret = process.env.HOME_SATELLITE_HUB_SECRET,
	port = Number(process.env.PORT || 8080),
	log = (entry) => console.log(stamp(entry)),
} = {}) {
	if (!secret) throw new Error('createHubService: HOME_SATELLITE_HUB_SECRET is required');
	const hub = createHub({ secret, onLog: log });
	const address = await hub.listen(port);
	log({ level: 'info', event: 'hub.listening', port: address.port });
	return { hub, port: address.port, stats: hub.stats, close: () => hub.close() };
}
