// MQTT adapter, on the `mqtt` package (MIT).
//
// Tag ids are a topic, optionally with a field path after `#`:
//
//   plant/line1/tank1                 the payload is the value (a number, a
//                                     boolean, text, or JSON with a `value` key)
//   plant/line1/tank1#level           field `level` of a JSON payload
//   plant/line1/tank1#a.b.0.c         a dotted path into nested JSON
//   spBv1.0/G/DDATA/edge/dev#Temp     Sparkplug B metric `Temp`
//
// A `#` is legal inside an MQTT topic only as a subscription wildcard, never in a
// published topic name, so it cannot collide with a real topic.
//
// Sparkplug B payloads are recognised by topic (`spBv1.0/...`) and decoded with
// sparkplug.js. Birth messages carry the alias table that later data messages
// use in place of names, so every Sparkplug data topic is subscribed together
// with its birth counterpart and the table is kept per edge node and device.
//
// Browsing MQTT: a broker cannot list topics, so browse() listens to a filter
// for a short window and reports what it saw. Retained values arrive at once;
// anything else needs to publish inside the window.
//
// Writes publish to the tag's own topic and only for topics the twin owner
// listed in `writeTopics`. Sparkplug topics are read-only here: a Sparkplug
// command is an NCMD/DCMD to an edge node with its own sequencing, which this
// adapter does not fake.

import mqtt from 'mqtt';

import { TWIN_ERR, TwinAdapter, TwinError } from '../adapter.js';
import { decodePayload, parseSparkplugTopic } from '../sparkplug.js';

const BROWSE_WINDOW_MS = 1_500;
const BROWSE_MAX_TAGS = 500;
const CONNECT_TIMEOUT_MS = 10_000;

/** Split a tag id into its topic and optional field path. */
export function splitTag(tagId) {
	const i = tagId.indexOf('#');
	return i === -1 ? { topic: tagId, path: null } : { topic: tagId.slice(0, i), path: tagId.slice(i + 1) || null };
}

function dig(obj, path) {
	let cur = obj;
	for (const key of path.split('.')) {
		if (cur === null || typeof cur !== 'object' || !(key in cur)) return undefined;
		cur = cur[key];
	}
	return cur;
}

function parseScalar(text) {
	const t = text.trim();
	if (t === '') return t;
	if (t === 'true') return true;
	if (t === 'false') return false;
	const n = Number(t);
	return Number.isFinite(n) ? n : t;
}

/** Flatten the scalar leaves of a JSON value into dotted paths. */
function leaves(value, prefix = '', out = [], depth = 0) {
	if (out.length > 60 || depth > 5) return out;
	if (value !== null && typeof value === 'object') {
		for (const [k, v] of Object.entries(value)) leaves(v, prefix ? `${prefix}.${k}` : k, out, depth + 1);
	} else if (prefix) {
		out.push([prefix, value]);
	}
	return out;
}

function dataTypeOf(v) {
	return typeof v === 'boolean' ? 'boolean' : typeof v === 'number' ? 'number' : 'string';
}

export class MqttAdapter extends TwinAdapter {
	#opts;
	#client = null;
	#tagsByTopic = new Map();
	#aliases = new Map();
	#browse = null;
	#closed = false;

	/**
	 * @param {object} config
	 * @param {string} config.host a hostname or an address the dial guard already pinned
	 * @param {number} [config.port]
	 * @param {'mqtt'|'mqtts'|'ws'|'wss'} [config.protocol]
	 * @param {string} [config.servername] the TLS name to verify when `host` is a pinned address
	 * @param {string} [config.username]
	 * @param {string} [config.password]
	 * @param {string} [config.ca] PEM
	 * @param {string} [config.cert] PEM client certificate
	 * @param {string} [config.key] PEM client key
	 * @param {boolean} [config.rejectUnauthorized] defaults to true and stays true unless the owner turns it off
	 * @param {string[]} [config.writeTopics] topics (exact, or ending in `/#` for a subtree) the twin may publish to
	 * @param {string} [config.clientId]
	 * @param {number} [config.reconnectPeriodMs]
	 */
	constructor(config) {
		super('mqtt');
		if (!config?.host) throw new TwinError(TWIN_ERR.BAD_CONFIG, 'An MQTT twin needs a broker host.');
		this.#opts = config;
	}

	get defaultStaleMs() {
		return 60_000;
	}

	async connect() {
		const c = this.#opts;
		const protocol = c.protocol || 'mqtt';
		const tls = protocol === 'mqtts' || protocol === 'wss';
		const client = mqtt.connect({
			protocol,
			host: c.host,
			port: c.port ?? (tls ? 8883 : 1883),
			clientId: c.clientId || `three-ws-twin-${Math.random().toString(16).slice(2, 10)}`,
			username: c.username || undefined,
			password: c.password || undefined,
			clean: true,
			keepalive: 15,
			reconnectPeriod: c.reconnectPeriodMs ?? 1_000,
			connectTimeout: CONNECT_TIMEOUT_MS,
			...(tls
				? {
						ca: c.ca || undefined,
						cert: c.cert || undefined,
						key: c.key || undefined,
						servername: c.servername || (/^[\d.:]+$/.test(c.host) ? undefined : c.host),
						rejectUnauthorized: c.rejectUnauthorized !== false,
					}
				: {}),
		});
		this.#client = client;

		client.on('message', (topic, payload) => this.#onMessage(topic, payload));
		client.on('close', () => {
			if (!this.#closed) this._setConnected(false, 'The broker connection closed. Reconnecting.');
		});
		client.on('error', (err) => {
			if (!this._connected) return;
			this.emit('error', new TwinError(TWIN_ERR.CONNECT_FAILED, `MQTT error: ${err.message}`));
		});
		client.on('connect', () => {
			if (this.#tagsByTopic.size) this.#subscribeTopics([...this.#tagsByTopic.keys()]).catch((err) => this.emit('error', err));
			this._setConnected(true);
		});

		await new Promise((resolve, reject) => {
			const timer = setTimeout(() => fail(new TwinError(TWIN_ERR.CONNECT_FAILED, `The broker at ${c.host} did not answer within ${CONNECT_TIMEOUT_MS / 1000} seconds.`)), CONNECT_TIMEOUT_MS + 500);
			const onConnect = () => {
				cleanup();
				resolve();
			};
			const onError = (err) => {
				const auth = /not authori[sz]ed|bad user ?name|identifier rejected/i.test(err.message) || err.code === 4 || err.code === 5;
				fail(new TwinError(auth ? TWIN_ERR.AUTH_FAILED : TWIN_ERR.CONNECT_FAILED, auth ? 'The broker refused the username or password.' : `Could not reach the broker: ${err.message}`));
			};
			const fail = (err) => {
				cleanup();
				client.end(true);
				reject(err);
			};
			const cleanup = () => {
				clearTimeout(timer);
				client.off('connect', onConnect);
				client.off('error', onError);
			};
			client.once('connect', onConnect);
			client.once('error', onError);
		});
	}

	async close() {
		this.#closed = true;
		this._connected = false;
		const client = this.#client;
		this.#client = null;
		if (client) await new Promise((resolve) => client.end(true, {}, resolve));
	}

	#topicsFor(topic) {
		const sp = parseSparkplugTopic(topic);
		if (!sp) return [topic];
		const birth = sp.type === 'NDATA' ? 'NBIRTH' : sp.type === 'DDATA' ? 'DBIRTH' : null;
		return birth ? [topic, ['spBv1.0', sp.group, birth, sp.edge, sp.device].filter(Boolean).join('/')] : [topic];
	}

	#subscribeTopics(topics) {
		if (!this.#client) return Promise.resolve();
		return new Promise((resolve, reject) => {
			this.#client.subscribe(topics, { qos: 1 }, (err, granted) => {
				if (err) return reject(new TwinError(TWIN_ERR.CONNECT_FAILED, `Subscribe failed: ${err.message}`));
				const refused = (granted || []).find((g) => g.qos === 128);
				if (refused) return reject(new TwinError(TWIN_ERR.AUTH_FAILED, `The broker refused the subscription to ${refused.topic}.`));
				resolve();
			});
		});
	}

	async subscribe(tagIds) {
		if (!this.#client) throw new TwinError(TWIN_ERR.NOT_CONNECTED, 'The MQTT link is not open.');
		const next = new Map();
		for (const id of tagIds) {
			const { topic, path } = splitTag(id);
			if (!topic || /[+#]/.test(topic)) throw new TwinError(TWIN_ERR.BAD_VALUE, `"${id}" is not a concrete topic. Wildcards belong in browse, not in a tag.`);
			if (!next.has(topic)) next.set(topic, []);
			next.get(topic).push({ id, path });
		}
		const wanted = new Set(next.keys());
		const subscribeTo = new Set();
		for (const t of wanted) for (const s of this.#topicsFor(t)) subscribeTo.add(s);
		this.#tagsByTopic = next;
		await this.#subscribeTopics([...subscribeTo]);
		return async () => {
			if (this.#tagsByTopic !== next || !this.#client) return;
			this.#tagsByTopic = new Map();
			await new Promise((resolve) => this.#client?.unsubscribe([...subscribeTo], () => resolve())).catch(() => {});
		};
	}

	#onMessage(topic, buffer) {
		this.#browse?.(topic, buffer);
		const sp = parseSparkplugTopic(topic);
		if (sp && /BIRTH$/.test(sp.type)) {
			this.#learnBirth(sp, buffer);
			// A DBIRTH also reports values; fall through so they surface as samples.
		}
		const now = Date.now();
		if (sp && /^(N|D)(DATA|BIRTH)$/.test(sp.type)) {
			this.#emitSparkplug(sp, topic, buffer, now);
			return;
		}
		const watchers = this.#tagsByTopic.get(topic);
		if (!watchers) return;
		const text = buffer.toString('utf8');
		let json;
		try {
			json = JSON.parse(text);
		} catch {
			json = undefined;
		}
		for (const { id, path } of watchers) {
			let value;
			if (path) value = json === undefined ? undefined : dig(json, path);
			else if (json !== undefined && json !== null && typeof json === 'object' && !Array.isArray(json)) value = 'value' in json ? json.value : undefined;
			else value = json !== undefined ? json : parseScalar(text);
			if (value === undefined || value === null || typeof value === 'object') continue;
			this.emit('sample', { tag: id, value, at: now, sourceAt: null });
		}
	}

	#aliasKey(sp) {
		return `${sp.group}/${sp.edge}/${sp.device ?? ''}`;
	}

	#learnBirth(sp, buffer) {
		let decoded;
		try {
			decoded = decodePayload(buffer);
		} catch (err) {
			this.emit('error', new TwinError(TWIN_ERR.BAD_VALUE, `A Sparkplug birth message on ${sp.group}/${sp.edge} was malformed: ${err.message}`));
			return;
		}
		const table = this.#aliases.get(this.#aliasKey(sp)) || new Map();
		for (const m of decoded.metrics) if (m.alias != null && m.name) table.set(m.alias, m.name);
		this.#aliases.set(this.#aliasKey(sp), table);
	}

	#emitSparkplug(sp, topic, buffer, now) {
		let decoded;
		try {
			decoded = decodePayload(buffer);
		} catch (err) {
			this.emit('error', new TwinError(TWIN_ERR.BAD_VALUE, `A Sparkplug message on ${topic} was malformed: ${err.message}`));
			return;
		}
		const dataTopic = ['spBv1.0', sp.group, sp.type.replace('BIRTH', 'DATA'), sp.edge, sp.device].filter(Boolean).join('/');
		const watchers = this.#tagsByTopic.get(dataTopic);
		if (!watchers) return;
		const table = this.#aliases.get(this.#aliasKey(sp));
		for (const m of decoded.metrics) {
			const name = m.name ?? (m.alias != null ? table?.get(m.alias) : null);
			if (!name || m.isNull || m.value === null || typeof m.value === 'object') continue;
			for (const { id, path } of watchers) {
				if (path === name) this.emit('sample', { tag: id, value: m.value, at: now, sourceAt: m.timestamp ?? decoded.timestamp });
			}
		}
	}

	async browse(path, { windowMs = BROWSE_WINDOW_MS, limit = BROWSE_MAX_TAGS } = {}) {
		if (!this.#client) throw new TwinError(TWIN_ERR.NOT_CONNECTED, 'The MQTT link is not open.');
		const prefix = (path || '').replace(/\/+$/, '');
		const filter = prefix ? `${prefix}/#` : '#';
		const found = new Map();
		let truncated = false;
		const add = (id, name, sample, p) => {
			if (found.size >= limit) {
				truncated = true;
				return;
			}
			if (!found.has(id)) found.set(id, { id, name, path: p, dataType: dataTypeOf(sample), unit: null, writable: this.#isWritable(id), description: null });
		};
		this.#browse = (topic, buffer) => {
			if (topic.startsWith('$SYS/')) return;
			const sp = parseSparkplugTopic(topic);
			if (sp && /^(N|D)(DATA|BIRTH)$/.test(sp.type)) {
				try {
					const d = decodePayload(buffer);
					const dataTopic = ['spBv1.0', sp.group, sp.type.replace('BIRTH', 'DATA'), sp.edge, sp.device].filter(Boolean).join('/');
					for (const m of d.metrics) if (m.name && m.value !== null && typeof m.value !== 'object') add(`${dataTopic}#${m.name}`, m.name, m.value, topic);
				} catch {
					// A malformed Sparkplug message simply is not a tag.
				}
				return;
			}
			const text = buffer.toString('utf8');
			let json;
			try {
				json = JSON.parse(text);
			} catch {
				json = undefined;
			}
			if (json !== undefined && json !== null && typeof json === 'object' && !Array.isArray(json)) {
				for (const [p, v] of leaves(json)) if (v !== null) add(`${topic}#${p}`, p, v, topic);
			} else {
				const v = json !== undefined ? json : parseScalar(text);
				if (typeof v !== 'object') add(topic, topic.split('/').pop() || topic, v, topic);
			}
		};
		try {
			await this.#subscribeTopics([filter]);
			await new Promise((resolve) => setTimeout(resolve, windowMs));
		} finally {
			this.#browse = null;
			// Leave the browse filter unless a bound tag already needs it.
			const stillNeeded = new Set([...this.#tagsByTopic.keys()].flatMap((t) => this.#topicsFor(t)));
			if (!stillNeeded.has(filter)) await new Promise((resolve) => this.#client?.unsubscribe(filter, () => resolve()));
		}
		return { tags: [...found.values()].sort((a, b) => a.id.localeCompare(b.id)), more: truncated };
	}

	async read(tagId) {
		const { topic } = splitTag(tagId);
		if (!this.#client) throw new TwinError(TWIN_ERR.NOT_CONNECTED, 'The MQTT link is not open.');
		// MQTT has no read. The honest equivalent is the retained message, delivered
		// on subscribe, or the next publish within a short window.
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.off('sample', onSample);
				reject(new TwinError(TWIN_ERR.UNKNOWN_TAG, `Nothing was published on ${topic} and no retained value is held for it.`));
			}, 3_000);
			const onSample = (s) => {
				if (s.tag !== tagId) return;
				clearTimeout(timer);
				this.off('sample', onSample);
				resolve(s);
			};
			this.on('sample', onSample);
			const known = this.#tagsByTopic.get(topic)?.some((t) => t.id === tagId);
			if (known) {
				// Re-subscribing makes the broker redeliver the retained message.
				this.#client.subscribe(this.#topicsFor(topic), { qos: 1 });
			} else {
				const entries = this.#tagsByTopic.get(topic) || [];
				entries.push({ id: tagId, path: splitTag(tagId).path });
				this.#tagsByTopic.set(topic, entries);
				this.#subscribeTopics(this.#topicsFor(topic)).catch(reject);
			}
		});
	}

	#isWritable(tagId) {
		if (parseSparkplugTopic(splitTag(tagId).topic)) return false;
		const { topic } = splitTag(tagId);
		return (this.#opts.writeTopics || []).some((w) => (w.endsWith('/#') ? topic === w.slice(0, -2) || topic.startsWith(w.slice(0, -1)) : w === topic));
	}

	async write(tagId, value) {
		if (!this.#client || !this._connected) throw new TwinError(TWIN_ERR.NOT_CONNECTED, 'The MQTT link is not open.');
		if (!this.#isWritable(tagId)) throw new TwinError(TWIN_ERR.NOT_WRITABLE, 'This topic is not on the twin\'s write list.');
		if (value === undefined || value === null || typeof value === 'object') throw new TwinError(TWIN_ERR.BAD_VALUE, 'A write value must be a number, boolean or text.');
		const { topic, path } = splitTag(tagId);
		const body = path ? JSON.stringify(path.split('.').reduceRight((acc, key) => ({ [key]: acc }), value)) : typeof value === 'string' ? value : JSON.stringify(value);
		await new Promise((resolve, reject) => {
			this.#client.publish(topic, body, { qos: 1, retain: false }, (err) => (err ? reject(new TwinError(TWIN_ERR.WRITE_FAILED, `Publish failed: ${err.message}`)) : resolve()));
		});
		return { tag: tagId, value, writtenAt: Date.now() };
	}
}
