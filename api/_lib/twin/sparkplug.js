// Sparkplug B payload codec, written against the Eclipse Sparkplug 3.0
// specification's `Payload` protobuf (sparkplug_b.proto). Only what a twin needs:
// scalar metrics, birth aliases and timestamps. Datasets, templates and property
// sets are skipped rather than mis-decoded.
//
// It is hand-rolled instead of pulling the reference protobuf runtime because the
// subset is under 200 lines, ships no dependency, and runs in the browser if the
// page ever wants to decode a payload itself. `encodePayload` exists so tests and
// the verification publisher produce real wire bytes, not JSON dressed up.
//
// Wire types: 0 varint, 1 fixed64, 2 length-delimited, 5 fixed32.

export const SP_TYPE = Object.freeze({
	Int8: 1,
	Int16: 2,
	Int32: 3,
	Int64: 4,
	UInt8: 5,
	UInt16: 6,
	UInt32: 7,
	UInt64: 8,
	Float: 9,
	Double: 10,
	Boolean: 11,
	String: 12,
	DateTime: 13,
	Text: 14,
});

const SIGNED_BITS = { 1: 8, 2: 16, 3: 32 };

class Reader {
	constructor(buf) {
		this.buf = buf;
		this.pos = 0;
		this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	}

	get done() {
		return this.pos >= this.buf.length;
	}

	varint() {
		let result = 0n;
		let shift = 0n;
		for (let i = 0; i < 10; i++) {
			if (this.pos >= this.buf.length) throw new RangeError('Sparkplug payload ended inside a varint.');
			const byte = this.buf[this.pos++];
			result |= BigInt(byte & 0x7f) << shift;
			if (!(byte & 0x80)) return result;
			shift += 7n;
		}
		throw new RangeError('Sparkplug varint is longer than 10 bytes.');
	}

	bytes() {
		const len = Number(this.varint());
		if (len < 0 || this.pos + len > this.buf.length) throw new RangeError('Sparkplug length-delimited field overruns the payload.');
		const out = this.buf.subarray(this.pos, this.pos + len);
		this.pos += len;
		return out;
	}

	fixed32() {
		const v = this.view.getFloat32(this.pos, true);
		this.pos += 4;
		return v;
	}

	fixed64Double() {
		const v = this.view.getFloat64(this.pos, true);
		this.pos += 8;
		return v;
	}

	skip(wire) {
		if (wire === 0) this.varint();
		else if (wire === 1) this.pos += 8;
		else if (wire === 2) this.bytes();
		else if (wire === 5) this.pos += 4;
		else throw new RangeError(`Unsupported protobuf wire type ${wire}.`);
	}
}

function toNumber(big) {
	return Number(BigInt.asIntN(64, big));
}

function decodeMetric(buf) {
	const r = new Reader(buf);
	const metric = { name: null, alias: null, timestamp: null, datatype: null, isNull: false, value: null };
	let raw = null;
	while (!r.done) {
		const key = Number(r.varint());
		const field = key >>> 3;
		const wire = key & 7;
		switch (field) {
			case 1:
				metric.name = new TextDecoder().decode(r.bytes());
				break;
			case 2:
				metric.alias = Number(r.varint());
				break;
			case 3:
				metric.timestamp = Number(r.varint());
				break;
			case 4:
				metric.datatype = Number(r.varint());
				break;
			case 7:
				metric.isNull = r.varint() !== 0n;
				break;
			case 10:
				raw = { kind: 'int', v: r.varint() };
				break;
			case 11:
				raw = { kind: 'long', v: r.varint() };
				break;
			case 12:
				raw = { kind: 'float', v: r.fixed32() };
				break;
			case 13:
				raw = { kind: 'double', v: r.fixed64Double() };
				break;
			case 14:
				raw = { kind: 'bool', v: r.varint() !== 0n };
				break;
			case 15:
				raw = { kind: 'string', v: new TextDecoder().decode(r.bytes()) };
				break;
			default:
				r.skip(wire);
		}
	}
	if (raw && !metric.isNull) {
		if (raw.kind === 'int') {
			const bits = SIGNED_BITS[metric.datatype];
			metric.value = bits ? Number(BigInt.asIntN(bits, raw.v)) : Number(raw.v);
		} else if (raw.kind === 'long') {
			metric.value = metric.datatype === SP_TYPE.UInt64 || metric.datatype === SP_TYPE.DateTime ? Number(raw.v) : toNumber(raw.v);
		} else {
			metric.value = raw.v;
		}
	}
	return metric;
}

/**
 * Decode a Sparkplug B payload.
 * @param {Uint8Array} bytes
 * @returns {{ timestamp: number|null, seq: number|null, metrics: Array<{name: string|null, alias: number|null, timestamp: number|null, datatype: number|null, isNull: boolean, value: unknown}> }}
 * @throws {RangeError} when the bytes are not a well-formed payload
 */
export function decodePayload(bytes) {
	const r = new Reader(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
	const out = { timestamp: null, seq: null, metrics: [] };
	while (!r.done) {
		const key = Number(r.varint());
		const field = key >>> 3;
		const wire = key & 7;
		if (field === 1 && wire === 0) out.timestamp = Number(r.varint());
		else if (field === 2 && wire === 2) out.metrics.push(decodeMetric(r.bytes()));
		else if (field === 3 && wire === 0) out.seq = Number(r.varint());
		else r.skip(wire);
	}
	return out;
}

// ── encoder (publishers in tests and the live verification) ─────────────────

function varintBytes(value) {
	let v = BigInt.asUintN(64, BigInt(value));
	const out = [];
	while (v > 0x7fn) {
		out.push(Number(v & 0x7fn) | 0x80);
		v >>= 7n;
	}
	out.push(Number(v));
	return out;
}

function field(num, wire, payload) {
	return [...varintBytes((num << 3) | wire), ...payload];
}

function lenDelimited(num, bytes) {
	return field(num, 2, [...varintBytes(bytes.length), ...bytes]);
}

function encodeMetric(m) {
	const parts = [];
	if (m.name != null) parts.push(...lenDelimited(1, new TextEncoder().encode(m.name)));
	if (m.alias != null) parts.push(...field(2, 0, varintBytes(m.alias)));
	if (m.timestamp != null) parts.push(...field(3, 0, varintBytes(m.timestamp)));
	const type = m.datatype ?? (typeof m.value === 'boolean' ? SP_TYPE.Boolean : typeof m.value === 'string' ? SP_TYPE.String : Number.isInteger(m.value) ? SP_TYPE.Int32 : SP_TYPE.Double);
	parts.push(...field(4, 0, varintBytes(type)));
	const v = m.value;
	if (type === SP_TYPE.Boolean) parts.push(...field(14, 0, varintBytes(v ? 1 : 0)));
	else if (type === SP_TYPE.String || type === SP_TYPE.Text) parts.push(...lenDelimited(15, new TextEncoder().encode(String(v))));
	else if (type === SP_TYPE.Float) {
		const b = new Uint8Array(4);
		new DataView(b.buffer).setFloat32(0, v, true);
		parts.push(...field(12, 5, [...b]));
	} else if (type === SP_TYPE.Double) {
		const b = new Uint8Array(8);
		new DataView(b.buffer).setFloat64(0, v, true);
		parts.push(...field(13, 1, [...b]));
	} else if (type === SP_TYPE.Int64 || type === SP_TYPE.UInt64 || type === SP_TYPE.DateTime) parts.push(...field(11, 0, varintBytes(v)));
	else parts.push(...field(10, 0, varintBytes(SIGNED_BITS[type] ? BigInt.asUintN(32, BigInt(v)) : v)));
	return parts;
}

/**
 * Encode a Sparkplug B payload.
 * @param {{ timestamp?: number, seq?: number, metrics: Array<{name?: string, alias?: number, timestamp?: number, datatype?: number, value: unknown}> }} payload
 * @returns {Buffer}
 */
export function encodePayload(payload) {
	const parts = [];
	if (payload.timestamp != null) parts.push(...field(1, 0, varintBytes(payload.timestamp)));
	for (const m of payload.metrics) parts.push(...lenDelimited(2, encodeMetric(m)));
	if (payload.seq != null) parts.push(...field(3, 0, varintBytes(payload.seq)));
	return Buffer.from(parts);
}

/** `spBv1.0/<group>/<NDATA|DDATA|NBIRTH|DBIRTH|...>/<edge>[/<device>]`, or null for any other topic. */
export function parseSparkplugTopic(topic) {
	const p = String(topic).split('/');
	if (p[0] !== 'spBv1.0' || p.length < 4 || p.length > 5) return null;
	return { group: p[1], type: p[2], edge: p[3], device: p[4] ?? null };
}
