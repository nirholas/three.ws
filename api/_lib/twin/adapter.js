// The twin adapter interface: the one contract a protocol must meet to put its
// tags into a 3D scene. Home Assistant, MQTT and OPC UA each implement it and
// the bridge (bridge.js) knows nothing else about them.
//
//   kind                   'homeassistant' | 'mqtt' | 'opcua'
//   connect()              open the link; resolves when usable, rejects with a
//                          TwinError whose `code` says why not
//   close()                release every socket and timer
//   browse(path, opts)     list what is there to bind: { tags: Tag[], more: bool }
//   subscribe(tagIds, o)   start streaming those tags; returns an async unsubscribe
//   read(tagId)            one fresh Sample, straight from the source
//   write(tagId, value)    one write to the source. NEVER called except through
//                          the bridge's guarded write (bridge.js), which demands
//                          an approval.
//   health()               { connected, detail, since }
//
// Adapters are EventEmitters and emit:
//   'sample'        Sample                    a value arrived
//   'connected'     { detail? }               the link is up (first time or again)
//   'disconnected'  { detail? }               the link dropped; the adapter reconnects itself
//   'error'         TwinError                 non-fatal, reported not thrown
//
// Tag     { id, name, path, dataType, unit, writable, description }
// Sample  { tag, value, at, sourceAt }   `at` is when WE received it (ms)

import { EventEmitter } from 'node:events';

export const TWIN_ERR = Object.freeze({
	BAD_CONFIG: 'twin_bad_config',
	CONNECT_FAILED: 'twin_connect_failed',
	AUTH_FAILED: 'twin_auth_failed',
	NOT_CONNECTED: 'twin_not_connected',
	NOT_WRITABLE: 'twin_not_writable',
	BAD_VALUE: 'twin_bad_value',
	WRITE_FAILED: 'twin_write_failed',
	NEEDS_APPROVAL: 'twin_needs_approval',
	UNKNOWN_TAG: 'twin_unknown_tag',
	BLOCKED_HOST: 'twin_blocked_host',
});

export class TwinError extends Error {
	/**
	 * @param {string} code one of TWIN_ERR
	 * @param {string} message written for the person who configured the twin
	 * @param {object} [extra]
	 */
	constructor(code, message, extra = {}) {
		super(message);
		this.name = 'TwinError';
		this.code = code;
		Object.assign(this, extra);
	}
}

/** Base class: gives adapters the event plumbing and the health bookkeeping. */
export class TwinAdapter extends EventEmitter {
	/** @param {string} kind */
	constructor(kind) {
		super();
		this.kind = kind;
		this._connected = false;
		this._detail = null;
		this._since = Date.now();
		// An EventEmitter with no 'error' listener throws on emit. The bridge always
		// listens, but a bare adapter in a script must not crash the process.
		this.on('error', () => {});
	}

	/** @protected */
	_setConnected(connected, detail = null) {
		const changed = connected !== this._connected;
		this._connected = connected;
		this._detail = detail;
		if (changed) this._since = Date.now();
		if (changed) this.emit(connected ? 'connected' : 'disconnected', { detail });
	}

	health() {
		return { connected: this._connected, detail: this._detail, since: this._since };
	}

	/**
	 * How long without a sample before a tag reads as stale. `null` means the
	 * link, not the clock, decides: a source that only reports on change (OPC UA
	 * with a deadband) is not stale just because the value held still.
	 * @returns {number|null}
	 */
	get defaultStaleMs() {
		return 60_000;
	}
}

/** The methods a bridge calls. An adapter missing one is a bug caught at construction, not at 3 a.m. */
export function assertAdapter(adapter) {
	for (const method of ['connect', 'close', 'browse', 'subscribe', 'read', 'write', 'health', 'on']) {
		if (typeof adapter?.[method] !== 'function') {
			throw new TwinError(TWIN_ERR.BAD_CONFIG, `An adapter must implement ${method}().`);
		}
	}
	if (typeof adapter.kind !== 'string' || !adapter.kind) throw new TwinError(TWIN_ERR.BAD_CONFIG, 'An adapter must declare its kind.');
	return adapter;
}
