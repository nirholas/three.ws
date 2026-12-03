// Minimal DNS client on the wire format (RFC 1035, EDNS0 RFC 6891, DNSSEC bits
// RFC 4035), for the record types and header bits node:dns cannot report: DS,
// DNSKEY and RRSIG, plus the AD (authenticated data) flag that says whether a
// validating resolver proved the answer. Used by scripts/lib/dns-posture.mjs.
//
// UDP first with a 1232-byte EDNS buffer (the DNS flag day 2020 size, safe from
// fragmentation), TCP on truncation.

import dgram from 'node:dgram';
import net from 'node:net';
import crypto from 'node:crypto';

export const TYPES = Object.freeze({ A: 1, NS: 2, CNAME: 5, SOA: 6, MX: 15, TXT: 16, AAAA: 28, SRV: 33, OPT: 41, DS: 43, RRSIG: 46, NSEC: 47, DNSKEY: 48, NSEC3: 50, CAA: 257 });
const TYPE_NAMES = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [v, k]));
export const RCODES = Object.freeze({ 0: 'NOERROR', 1: 'FORMERR', 2: 'SERVFAIL', 3: 'NXDOMAIN', 4: 'NOTIMP', 5: 'REFUSED' });

const encodeName = (name) => {
	const labels = name.replace(/\.$/, '').split('.').filter(Boolean);
	const parts = labels.map((l) => {
		const b = Buffer.from(l, 'ascii');
		if (b.length > 63) throw new Error(`DNS label longer than 63 bytes: ${l}`);
		return Buffer.concat([Buffer.from([b.length]), b]);
	});
	return Buffer.concat([...parts, Buffer.from([0])]);
};

/**
 * @param {string} name
 * @param {number} type numeric qtype (TYPES.*)
 * @param {{ id?: number, dnssecOk?: boolean, checkingDisabled?: boolean }} [o]
 */
export function encodeQuery(name, type, { id = crypto.randomInt(0, 65536), dnssecOk = true, checkingDisabled = false } = {}) {
	const header = Buffer.alloc(12);
	header.writeUInt16BE(id, 0);
	// RD always; AD in a query asks the resolver to report validation (RFC 6840 5.7).
	header.writeUInt16BE(0x0100 | 0x0020 | (checkingDisabled ? 0x0010 : 0), 2);
	header.writeUInt16BE(1, 4); // QDCOUNT
	header.writeUInt16BE(1, 10); // ARCOUNT: the OPT record
	const question = Buffer.alloc(4);
	question.writeUInt16BE(type, 0);
	question.writeUInt16BE(1, 2); // IN
	const opt = Buffer.alloc(11);
	opt.writeUInt8(0, 0); // root name
	opt.writeUInt16BE(TYPES.OPT, 1);
	opt.writeUInt16BE(1232, 3); // UDP payload size
	opt.writeUInt32BE(dnssecOk ? 0x00008000 : 0, 5); // ext-rcode 0, version 0, DO bit
	opt.writeUInt16BE(0, 9); // no options
	return Buffer.concat([header, encodeName(name), question, opt]);
}

function readName(buf, offset) {
	const labels = [];
	let pos = offset;
	let end = -1;
	for (let hops = 0; hops < 64; hops++) {
		if (pos >= buf.length) throw new Error('DNS name runs past the message');
		const len = buf[pos];
		if (len === 0) {
			if (end < 0) end = pos + 1;
			return { name: labels.join('.') || '.', end };
		}
		if ((len & 0xc0) === 0xc0) {
			if (end < 0) end = pos + 2;
			pos = ((len & 0x3f) << 8) | buf[pos + 1];
			continue;
		}
		labels.push(buf.toString('ascii', pos + 1, pos + 1 + len));
		pos += 1 + len;
	}
	throw new Error('DNS name compression loop');
}

const dnsTime = (secs) => new Date(secs * 1000).toISOString();

function decodeRdata(type, buf, start, len) {
	const rd = buf.subarray(start, start + len);
	switch (type) {
		case TYPES.A: return [...rd].join('.');
		case TYPES.AAAA: return rd.toString('hex').match(/.{4}/g).join(':');
		case TYPES.CNAME: case TYPES.NS: return readName(buf, start).name;
		case TYPES.MX: return { preference: rd.readUInt16BE(0), exchange: readName(buf, start + 2).name };
		case TYPES.SRV: return { priority: rd.readUInt16BE(0), weight: rd.readUInt16BE(2), port: rd.readUInt16BE(4), target: readName(buf, start + 6).name };
		case TYPES.TXT: {
			const strings = [];
			for (let p = 0; p < rd.length; p += 1 + rd[p]) strings.push(rd.toString('utf8', p + 1, p + 1 + rd[p]));
			return strings.join('');
		}
		case TYPES.CAA: {
			const tagLen = rd[1];
			return { flags: rd[0], critical: (rd[0] & 0x80) !== 0, tag: rd.toString('ascii', 2, 2 + tagLen).toLowerCase(), value: rd.toString('utf8', 2 + tagLen) };
		}
		case TYPES.DS: return { keyTag: rd.readUInt16BE(0), algorithm: rd[2], digestType: rd[3], digest: rd.subarray(4).toString('hex').toUpperCase() };
		case TYPES.DNSKEY: {
			const flags = rd.readUInt16BE(0);
			return { flags, zoneKey: (flags & 0x0100) !== 0, sep: (flags & 0x0001) !== 0, protocol: rd[2], algorithm: rd[3], keyTag: keyTag(rd) };
		}
		case TYPES.RRSIG: return {
			typeCovered: TYPE_NAMES[rd.readUInt16BE(0)] || rd.readUInt16BE(0),
			algorithm: rd[2],
			labels: rd[3],
			originalTtl: rd.readUInt32BE(4),
			expiration: dnsTime(rd.readUInt32BE(8)),
			inception: dnsTime(rd.readUInt32BE(12)),
			keyTag: rd.readUInt16BE(16),
			signer: readName(buf, start + 18).name,
		};
		default: return rd.toString('hex');
	}
}

// RFC 4034 Appendix B key tag over the DNSKEY RDATA.
export function keyTag(rdata) {
	let ac = 0;
	for (let i = 0; i < rdata.length; i++) ac += i & 1 ? rdata[i] : rdata[i] << 8;
	ac += (ac >> 16) & 0xffff;
	return ac & 0xffff;
}

/** Decode a full DNS response message. */
export function decodeMessage(buf) {
	if (buf.length < 12) throw new Error('DNS message shorter than its header');
	const flags = buf.readUInt16BE(2);
	const counts = [4, 6, 8, 10].map((o) => buf.readUInt16BE(o));
	let pos = 12;
	for (let i = 0; i < counts[0]; i++) pos = readName(buf, pos).end + 4;
	const sections = [[], [], []];
	let extRcode = 0;
	for (let s = 0; s < 3; s++) {
		for (let i = 0; i < counts[s + 1]; i++) {
			const { name, end } = readName(buf, pos);
			const type = buf.readUInt16BE(end);
			const ttl = buf.readUInt32BE(end + 4);
			const rdlen = buf.readUInt16BE(end + 8);
			const rdStart = end + 10;
			if (rdStart + rdlen > buf.length) throw new Error('DNS record runs past the message');
			if (type === TYPES.OPT) extRcode = ttl >>> 24;
			else sections[s].push({ name, type: TYPE_NAMES[type] || String(type), ttl, data: decodeRdata(type, buf, rdStart, rdlen) });
			pos = rdStart + rdlen;
		}
	}
	return {
		id: buf.readUInt16BE(0),
		truncated: (flags & 0x0200) !== 0,
		authenticated: (flags & 0x0020) !== 0,
		checkingDisabled: (flags & 0x0010) !== 0,
		rcode: RCODES[(extRcode << 4) | (flags & 0x000f)] || String((extRcode << 4) | (flags & 0x000f)),
		answers: sections[0],
		authority: sections[1],
		additional: sections[2],
	};
}

function udpExchange(server, packet, timeoutMs) {
	return new Promise((resolve, reject) => {
		const sock = dgram.createSocket(net.isIPv6(server) ? 'udp6' : 'udp4');
		const timer = setTimeout(() => { sock.close(); reject(new Error(`DNS timeout from ${server}`)); }, timeoutMs);
		sock.on('error', (err) => { clearTimeout(timer); sock.close(); reject(err); });
		sock.on('message', (msg) => {
			if (msg.length < 2 || msg.readUInt16BE(0) !== packet.readUInt16BE(0)) return; // not our answer
			clearTimeout(timer);
			sock.close();
			resolve(msg);
		});
		sock.send(packet, 53, server);
	});
}

function tcpExchange(server, packet, timeoutMs) {
	return new Promise((resolve, reject) => {
		const sock = net.connect({ host: server, port: 53 });
		let data = Buffer.alloc(0);
		sock.setTimeout(timeoutMs, () => { sock.destroy(); reject(new Error(`DNS TCP timeout from ${server}`)); });
		sock.on('error', reject);
		sock.on('connect', () => {
			const len = Buffer.alloc(2);
			len.writeUInt16BE(packet.length);
			sock.write(Buffer.concat([len, packet]));
		});
		sock.on('data', (chunk) => {
			data = Buffer.concat([data, chunk]);
			if (data.length >= 2 && data.length >= 2 + data.readUInt16BE(0)) {
				sock.end();
				resolve(data.subarray(2, 2 + data.readUInt16BE(0)));
			}
		});
	});
}

/**
 * Ask one recursive resolver a question.
 * @param {string} name
 * @param {keyof TYPES} type
 * @param {{ server?: string, timeoutMs?: number, checkingDisabled?: boolean }} [o]
 */
export async function query(name, type, { server = '1.1.1.1', timeoutMs = 5000, checkingDisabled = false } = {}) {
	const qtype = TYPES[type];
	if (!qtype) throw new Error(`unsupported DNS type ${type}`);
	const packet = encodeQuery(name, qtype, { checkingDisabled });
	let msg = decodeMessage(await udpExchange(server, packet, timeoutMs));
	if (msg.truncated) msg = decodeMessage(await tcpExchange(server, packet, timeoutMs));
	return msg;
}

/** Records of one type from a response's answer section, CNAME hops left out. */
export const answersOf = (msg, type) => msg.answers.filter((r) => r.type === type).map((r) => r.data);
