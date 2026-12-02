// The twin bridge: protocol-independent runtime over one adapter.
//
// This is the part of the live home runtime that was never about Home
// Assistant: hold a link, keep the last value of every watched tag, tell stale
// from disconnected, fan samples out to listeners, and refuse a write that no
// human approved. The adapter (adapters/*.js) owns the protocol; this class owns
// the meaning.
//
// Quality, stated once:
//   good          a value arrived inside the stale window and the link is up
//   stale         the link is up but this tag has been silent past its window
//                 (adapters that report only on change opt out via defaultStaleMs)
//   disconnected  the link is down; the last value is kept and shown as a ghost
//
// The last value is NEVER dropped on a disconnect. A twin that empties itself
// when the plant network flaps teaches operators to distrust it; a twin that
// greys out and says "offline since 14:02" teaches them to trust it.
//
// Writes: `write()` throws NEEDS_APPROVAL unless it is handed an approval
// record. The only caller that ever builds one is the approvals executor
// (writes.js), after a human answered the request in the inbox. Nothing here,
// and nothing an agent can reach, supplies it.

import { EventEmitter } from 'node:events';

import { assertAdapter, TWIN_ERR, TwinError } from './adapter.js';
import { QUALITY } from '../../../src/twin/bindings.js';

export const BRIDGE_STATE = Object.freeze({
	CONNECTING: 'connecting',
	CONNECTED: 'connected',
	DISCONNECTED: 'disconnected',
	CLOSED: 'closed',
});

const DEFAULT_SWEEP_MS = 1_000;

export class TwinBridge extends EventEmitter {
	#adapter;
	#samples = new Map();
	#watched = new Set();
	#unsubscribe = null;
	#subscribing = Promise.resolve();
	#sweep = null;
	#now;
	#staleMs;
	#state = BRIDGE_STATE.CONNECTING;
	#detail = null;
	#since;
	#deadband;
	#lastQuality = new Map();

	/**
	 * @param {import('./adapter.js').TwinAdapter} adapter
	 * @param {object} [options]
	 * @param {number|null} [options.staleAfterMs] overrides the adapter's default; null disables the clock
	 * @param {number} [options.sweepMs] how often silent tags are re-evaluated
	 * @param {number} [options.deadband] forwarded to adapter.subscribe where the protocol filters at the source
	 * @param {() => number} [options.now]
	 */
	constructor(adapter, options = {}) {
		super();
		this.#adapter = assertAdapter(adapter);
		this.#now = options.now || (() => Date.now());
		this.#staleMs = options.staleAfterMs === undefined ? adapter.defaultStaleMs ?? null : options.staleAfterMs;
		this.#deadband = options.deadband ?? 0;
		this.#since = this.#now();
		this.sweepMs = options.sweepMs ?? DEFAULT_SWEEP_MS;
		this.on('error', () => {});

		adapter.on('sample', (s) => this.#ingest(s));
		adapter.on('connected', ({ detail } = {}) => {
			this.#setState(BRIDGE_STATE.CONNECTED, detail ?? null);
			// A source that reconnected may have dropped its subscriptions (an OPC UA
			// session that timed out does). Re-asserting is idempotent in every adapter.
			this.#resubscribe().catch((err) => this.emit('error', err));
		});
		adapter.on('disconnected', ({ detail } = {}) => this.#setState(BRIDGE_STATE.DISCONNECTED, detail ?? null));
		adapter.on('error', (err) => this.emit('error', err));
	}

	get adapter() {
		return this.#adapter;
	}

	get kind() {
		return this.#adapter.kind;
	}

	get state() {
		return this.#state;
	}

	/** Opens the link, then subscribes whatever was already watched. Rejects with the adapter's TwinError. */
	async start(tagIds = []) {
		for (const id of tagIds) this.#watched.add(id);
		this.#setState(BRIDGE_STATE.CONNECTING, null);
		await this.#adapter.connect();
		this.#setState(BRIDGE_STATE.CONNECTED, null);
		await this.#resubscribe();
		this.#sweep = setInterval(() => this.#sweepStale(), this.sweepMs);
		this.#sweep.unref?.();
		return this;
	}

	/** Add tags to the watch set and subscribe the new ones. */
	async watch(tagIds) {
		const added = [];
		for (const id of tagIds) {
			if (!this.#watched.has(id)) {
				this.#watched.add(id);
				added.push(id);
			}
		}
		if (added.length && this.#state === BRIDGE_STATE.CONNECTED) await this.#resubscribe();
	}

	watched() {
		return [...this.#watched];
	}

	async #resubscribe() {
		// Serialized: two overlapping resubscribes would each drop the other's
		// subscription and leave the tag set half-live.
		this.#subscribing = this.#subscribing.then(async () => {
			if (this.#state === BRIDGE_STATE.CLOSED) return;
			const previous = this.#unsubscribe;
			this.#unsubscribe = null;
			if (previous) await previous().catch(() => {});
			if (!this.#watched.size) return;
			this.#unsubscribe = await this.#adapter.subscribe([...this.#watched], { deadband: this.#deadband });
		});
		return this.#subscribing;
	}

	#setState(state, detail) {
		if (this.#state === BRIDGE_STATE.CLOSED) return;
		const changed = state !== this.#state;
		this.#state = state;
		this.#detail = detail;
		if (changed) this.#since = this.#now();
		if (!changed) return;
		this.emit('status', this.status());
		// Every tag's quality changes with the link, so tell listeners per tag too.
		for (const tag of this.#samples.keys()) this.#emitQualityIfChanged(tag);
	}

	status() {
		return {
			state: this.#state,
			connected: this.#state === BRIDGE_STATE.CONNECTED,
			detail: this.#detail,
			since: this.#since,
			kind: this.#adapter.kind,
		};
	}

	#ingest(sample) {
		if (!sample?.tag) return;
		const at = sample.at ?? this.#now();
		const bad = sample.bad === true;
		this.#samples.set(sample.tag, { value: sample.value, at, sourceAt: sample.sourceAt ?? null, bad });
		const quality = bad ? QUALITY.BAD : QUALITY.GOOD;
		this.#lastQuality.set(sample.tag, quality);
		this.emit('sample', { tag: sample.tag, value: sample.value, at, sourceAt: sample.sourceAt ?? null, quality });
	}

	#qualityOf(entry) {
		if (this.#state !== BRIDGE_STATE.CONNECTED) return QUALITY.DISCONNECTED;
		if (entry.bad) return QUALITY.BAD;
		if (this.#staleMs !== null && this.#now() - entry.at > this.#staleMs) return QUALITY.STALE;
		return QUALITY.GOOD;
	}

	#emitQualityIfChanged(tag) {
		const entry = this.#samples.get(tag);
		if (!entry) return;
		const quality = this.#qualityOf(entry);
		if (this.#lastQuality.get(tag) === quality) return;
		this.#lastQuality.set(tag, quality);
		this.emit('sample', { tag, value: entry.value, at: entry.at, sourceAt: entry.sourceAt, quality });
	}

	#sweepStale() {
		for (const tag of this.#samples.keys()) this.#emitQualityIfChanged(tag);
	}

	/** One tag's last value with its current quality, or null when nothing has ever arrived. */
	sampleOf(tag) {
		const entry = this.#samples.get(tag);
		return entry ? { tag, value: entry.value, at: entry.at, sourceAt: entry.sourceAt, quality: this.#qualityOf(entry) } : null;
	}

	/** Every watched tag's last value with quality, keyed by tag id. */
	snapshot() {
		const samples = {};
		for (const [tag, entry] of this.#samples) {
			samples[tag] = { value: entry.value, at: entry.at, sourceAt: entry.sourceAt, quality: this.#qualityOf(entry) };
		}
		return { status: this.status(), samples };
	}

	browse(path, options) {
		return this.#adapter.browse(path, options);
	}

	/** A fresh read from the source, also recorded as the tag's latest sample. */
	async read(tag) {
		if (this.#state !== BRIDGE_STATE.CONNECTED) throw new TwinError(TWIN_ERR.NOT_CONNECTED, 'The twin is not connected to its source right now.');
		const sample = await this.#adapter.read(tag);
		this.#ingest(sample);
		return this.sampleOf(tag);
	}

	/**
	 * Write to the source. Refuses without an approval record, always.
	 *
	 * @param {string} tag
	 * @param {unknown} value
	 * @param {{ approval?: { id: string, by?: string } }} [options]
	 */
	async write(tag, value, options = {}) {
		const approval = options.approval;
		if (!approval || typeof approval.id !== 'string' || !approval.id) {
			throw new TwinError(TWIN_ERR.NEEDS_APPROVAL, 'A write to a plant tag needs a human approval. Nothing was sent.');
		}
		if (this.#state !== BRIDGE_STATE.CONNECTED) throw new TwinError(TWIN_ERR.NOT_CONNECTED, 'The twin is not connected to its source, so nothing was written.');
		const result = await this.#adapter.write(tag, value);
		this.emit('write', { tag, value, approvalId: approval.id, by: approval.by ?? null, at: this.#now() });
		return result;
	}

	/**
	 * Call a method on the source (OPC UA). A method can open a valve as surely as
	 * a write can, so it is held to the same approval rule.
	 */
	async callMethod(objectId, methodId, args, options = {}) {
		const approval = options.approval;
		if (!approval || typeof approval.id !== 'string' || !approval.id) {
			throw new TwinError(TWIN_ERR.NEEDS_APPROVAL, 'Calling a method on the plant needs a human approval. Nothing was sent.');
		}
		if (typeof this.#adapter.callMethod !== 'function') throw new TwinError(TWIN_ERR.NOT_WRITABLE, `${this.#adapter.kind} does not support method calls.`);
		if (this.#state !== BRIDGE_STATE.CONNECTED) throw new TwinError(TWIN_ERR.NOT_CONNECTED, 'The twin is not connected to its source, so nothing was called.');
		const result = await this.#adapter.callMethod(objectId, methodId, args);
		this.emit('write', { tag: `${objectId}/${methodId}`, value: args, approvalId: approval.id, by: approval.by ?? null, at: this.#now() });
		return result;
	}

	async close() {
		if (this.#state === BRIDGE_STATE.CLOSED) return;
		clearInterval(this.#sweep);
		this.#state = BRIDGE_STATE.CLOSED;
		const unsub = this.#unsubscribe;
		this.#unsubscribe = null;
		if (unsub) await unsub().catch(() => {});
		await this.#adapter.close();
		this.emit('status', this.status());
	}
}
