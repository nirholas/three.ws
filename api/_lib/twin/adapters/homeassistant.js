// Home Assistant adapter: the live home, expressed as a twin adapter.
//
// It wraps a `HomeBridge` (packages/home-bridge) and does not replace anything
// the home runtime does. The home pool, quotas, members and the confirmation
// gate in api/_lib/home/* are untouched and keep serving `/home/<id>`; this
// adapter is what lets the same bridge feed the generic twin runtime (tag
// bindings, history, the agent's tag tools) so a house and a factory share one
// pipeline. Because it only reads the bridge's public surface, the home
// behaviour cannot change.
//
// Tag ids are Home Assistant entity ids (`sensor.kitchen_temperature`). The
// value is the entity state, as a number when it parses as one and text
// otherwise (`on`, `locked`). `unavailable` and `unknown` are not values: the
// tag keeps its last good sample and the bridge's stale clock does the rest.
//
// Writes go through the bridge's own `call()`, passing `confirmed: true`. That
// is correct only because this adapter's `write` is reachable solely through
// TwinBridge.write, which refuses without a human approval record; it is the
// same "a person said yes" fact the home confirmation protocol records.

import { TWIN_ERR, TwinAdapter, TwinError } from '../adapter.js';

const WRITE_SERVICES = {
	number: { service: 'set_value', field: 'value' },
	input_number: { service: 'set_value', field: 'value' },
};
const SWITCH_DOMAINS = new Set(['switch', 'input_boolean', 'light', 'fan']);

function domainOf(entityId) {
	return String(entityId).split('.')[0];
}

function toValue(state) {
	if (state === 'unavailable' || state === 'unknown' || state === undefined || state === null) return undefined;
	const n = Number(state);
	return state !== '' && Number.isFinite(n) ? n : String(state);
}

export class HomeAssistantAdapter extends TwinAdapter {
	#bridge;
	#watched = new Set();
	#last = new Map();
	#off = [];

	/**
	 * @param {object} bridge a HomeBridge, or anything with its public surface:
	 *   `connect()`, `close()`, `connected`, `states`, `on(event, fn)`, `call(domain, service, data, options)`
	 */
	constructor(bridge) {
		super('homeassistant');
		if (!bridge || typeof bridge.on !== 'function' || typeof bridge.call !== 'function') {
			throw new TwinError(TWIN_ERR.BAD_CONFIG, 'The Home Assistant adapter needs a HomeBridge.');
		}
		this.#bridge = bridge;
	}

	get defaultStaleMs() {
		// Home Assistant only publishes on change, and its own liveness ping drives
		// disconnected, so silence is not staleness.
		return null;
	}

	async connect() {
		this.#off.push(
			this.#bridge.on('graph', () => this.#diff()),
			this.#bridge.on('disconnected', () => this._setConnected(false, 'The house stopped answering. Reconnecting.')),
			this.#bridge.on('reconnected', () => {
				this._setConnected(true);
				this.#last.clear();
				this.#diff();
			}),
			this.#bridge.on('error', (err) => this.emit('error', new TwinError(TWIN_ERR.CONNECT_FAILED, err?.message || 'Home Assistant error'))),
		);
		if (!this.#bridge.connected) {
			try {
				await this.#bridge.connect();
			} catch (err) {
				const auth = /auth|token/i.test(err?.code || err?.message || '');
				throw new TwinError(auth ? TWIN_ERR.AUTH_FAILED : TWIN_ERR.CONNECT_FAILED, err?.message || 'Could not reach Home Assistant.');
			}
		}
		this._setConnected(true);
	}

	async close() {
		for (const off of this.#off.splice(0)) off();
		this._connected = false;
		this.#bridge.close?.();
	}

	#diff() {
		const states = this.#bridge.states || {};
		for (const id of this.#watched) {
			const entity = states[id];
			if (!entity) continue;
			const value = toValue(entity.state);
			if (value === undefined) continue;
			const key = `${value}|${entity.last_updated ?? ''}`;
			if (this.#last.get(id) === key) continue;
			this.#last.set(id, key);
			this.emit('sample', { tag: id, value, at: Date.now(), sourceAt: entity.last_updated ? Date.parse(entity.last_updated) : null });
		}
	}

	async browse(path) {
		const states = this.#bridge.states || {};
		const prefix = path ? `${path}.` : '';
		const tags = [];
		for (const [id, entity] of Object.entries(states)) {
			if (prefix && !id.startsWith(prefix)) continue;
			const value = toValue(entity.state);
			const domain = domainOf(id);
			tags.push({
				id,
				name: entity.attributes?.friendly_name || id,
				path: domain,
				dataType: typeof value === 'number' ? 'number' : 'string',
				unit: entity.attributes?.unit_of_measurement || null,
				writable: Boolean(WRITE_SERVICES[domain]) || SWITCH_DOMAINS.has(domain),
				description: null,
			});
		}
		tags.sort((a, b) => a.id.localeCompare(b.id));
		return { tags: tags.slice(0, 500), more: tags.length > 500 };
	}

	async subscribe(tagIds) {
		const mine = new Set(tagIds);
		this.#watched = mine;
		this.#last.clear();
		this.#diff();
		return async () => {
			if (this.#watched === mine) this.#watched = new Set();
		};
	}

	async read(tagId) {
		const entity = (this.#bridge.states || {})[tagId];
		const value = entity ? toValue(entity.state) : undefined;
		if (value === undefined) throw new TwinError(TWIN_ERR.UNKNOWN_TAG, `${tagId} has no usable state right now.`);
		return { tag: tagId, value, at: Date.now(), sourceAt: entity.last_updated ? Date.parse(entity.last_updated) : null };
	}

	async write(tagId, value) {
		const domain = domainOf(tagId);
		let service;
		let data = { entity_id: tagId };
		if (WRITE_SERVICES[domain]) {
			const n = Number(value);
			if (!Number.isFinite(n)) throw new TwinError(TWIN_ERR.BAD_VALUE, 'This entity takes a number.');
			service = WRITE_SERVICES[domain].service;
			data = { ...data, [WRITE_SERVICES[domain].field]: n };
		} else if (SWITCH_DOMAINS.has(domain)) {
			const on = value === true || value === 'on' || value === 1;
			const off = value === false || value === 'off' || value === 0;
			if (!on && !off) throw new TwinError(TWIN_ERR.BAD_VALUE, 'This entity takes on or off.');
			service = on ? 'turn_on' : 'turn_off';
		} else {
			throw new TwinError(TWIN_ERR.NOT_WRITABLE, `${tagId} is read-only through the twin.`);
		}
		try {
			await this.#bridge.call(domain, service, data, { confirmed: true });
		} catch (err) {
			throw new TwinError(TWIN_ERR.WRITE_FAILED, err?.message || `${domain}.${service} failed.`);
		}
		return { tag: tagId, value, writtenAt: Date.now() };
	}
}
