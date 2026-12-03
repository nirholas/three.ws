// Wire-format DNS client used by `npm run check:dns` (scripts/lib/dns-wire.mjs).
// The posture checks read the AD flag, DS/DNSKEY/RRSIG fields and CAA tags
// straight from these decoders, so a decoding slip would report a broken zone
// as healthy or a healthy one as broken.
import { describe, expect, it } from 'vitest';
import { TYPES, decodeMessage, encodeQuery, keyTag } from '../scripts/lib/dns-wire.mjs';

const name = (n) => Buffer.concat([...n.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);
const PTR_QNAME = Buffer.from([0xc0, 12]); // compression pointer to the question name
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16BE(v); return b; };
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; };
const rr = (type, rdata, owner = PTR_QNAME) => Buffer.concat([owner, u16(type), u16(1), u32(300), u16(rdata.length), rdata]);
const response = ({ flags, qtype, answers }) => Buffer.concat([u16(0x1234), u16(flags), u16(1), u16(answers.length), u16(0), u16(0), name('three.ws'), u16(qtype), u16(1), ...answers]);

// three.ws's key-signing key as served on 2026-12-03; the parent DS names key tag 62777.
const KSK = Buffer.concat([u16(257), Buffer.from([3, 13]), Buffer.from('hCSn0a8Bt+qsavB+VV6Xw8N1jzZUiT3V15GCDOQ4ccgMzVK03c2h/eTCitB6Tna+j8EPtUckL9ZCOkvq6vtwFA==', 'base64')]);

describe('encodeQuery', () => {
	it('asks for recursion and validation, with the EDNS DO bit and a 1232-byte buffer', () => {
		const q = encodeQuery('three.ws', TYPES.DS, { id: 7 });
		expect(q.readUInt16BE(0)).toBe(7);
		expect(q.readUInt16BE(2)).toBe(0x0120); // RD | AD
		expect(q.subarray(12, 22).equals(name('three.ws'))).toBe(true);
		expect(q.readUInt16BE(22)).toBe(43);
		const opt = q.subarray(26);
		expect(opt.readUInt16BE(1)).toBe(41);
		expect(opt.readUInt16BE(3)).toBe(1232);
		expect(opt.readUInt32BE(5) & 0x8000).toBe(0x8000);
	});

	it('sets CD only when asked, which is how a bogus chain is told apart from a dead server', () => {
		expect(encodeQuery('three.ws', TYPES.A, { checkingDisabled: true }).readUInt16BE(2) & 0x0010).toBe(0x0010);
		expect(encodeQuery('three.ws', TYPES.A).readUInt16BE(2) & 0x0010).toBe(0);
	});
});

describe('keyTag', () => {
	it('computes the RFC 4034 key tag the parent DS refers to', () => {
		expect(keyTag(KSK)).toBe(62777);
	});
});

describe('decodeMessage', () => {
	it('reads the AD flag and decodes DNSKEY, DS and RRSIG fields', () => {
		const ds = Buffer.concat([u16(62777), Buffer.from([13, 2]), Buffer.from('1DD0BF00', 'hex')]);
		const sig = Buffer.concat([u16(48), Buffer.from([13, 2]), u32(3600), u32(Date.UTC(2026, 11, 10) / 1000), u32(Date.UTC(2026, 10, 19) / 1000), u16(2419), PTR_QNAME, Buffer.from('sig')]);
		const msg = decodeMessage(response({ flags: 0x81a0, qtype: 48, answers: [rr(48, KSK), rr(43, ds), rr(46, sig)] }));
		expect(msg.authenticated).toBe(true);
		expect(msg.rcode).toBe('NOERROR');
		expect(msg.answers[0].data).toMatchObject({ sep: true, zoneKey: true, algorithm: 13, keyTag: 62777 });
		expect(msg.answers[1].data).toEqual({ keyTag: 62777, algorithm: 13, digestType: 2, digest: '1DD0BF00' });
		expect(msg.answers[2].data).toMatchObject({ typeCovered: 'DNSKEY', expiration: '2026-12-10T00:00:00.000Z', keyTag: 2419, signer: 'three.ws' });
	});

	it('joins multi-string TXT records and decodes CAA flags, tag and value', () => {
		const txt = Buffer.concat([Buffer.from([5]), Buffer.from('v=DKI'), Buffer.from([3]), Buffer.from('M1;')]);
		const caa = Buffer.concat([Buffer.from([128, 5]), Buffer.from('issue'), Buffer.from('pki.goog')]);
		const msg = decodeMessage(response({ flags: 0x8180, qtype: 16, answers: [rr(16, txt), rr(257, caa)] }));
		expect(msg.authenticated).toBe(false);
		expect(msg.answers[0].data).toBe('v=DKIM1;');
		expect(msg.answers[1].data).toEqual({ flags: 128, critical: true, tag: 'issue', value: 'pki.goog' });
	});

	it('decodes SRV priority, weight, port and a compressed target', () => {
		const srv = Buffer.concat([u16(0), u16(0), u16(443), Buffer.from([12]), Buffer.from('autodiscover'), PTR_QNAME]);
		const msg = decodeMessage(response({ flags: 0x8180, qtype: 33, answers: [rr(33, srv)] }));
		expect(msg.answers[0]).toMatchObject({ type: 'SRV', data: { priority: 0, weight: 0, port: 443, target: 'autodiscover.three.ws' } });
	});

	it('reports SERVFAIL and truncation, and refuses a record that runs past the message', () => {
		expect(decodeMessage(response({ flags: 0x8382, qtype: 1, answers: [] }))).toMatchObject({ rcode: 'SERVFAIL', truncated: true });
		const bad = response({ flags: 0x8180, qtype: 1, answers: [rr(1, Buffer.from([1, 2, 3, 4]))] });
		expect(() => decodeMessage(bad.subarray(0, bad.length - 2))).toThrow(/past the message/);
	});

	it('stops on a compression loop instead of spinning', () => {
		const loop = Buffer.concat([u16(1), u16(0x8180), u16(0), u16(1), u16(0), u16(0), Buffer.from([0xc0, 12]), u16(1), u16(1), u32(1), u16(0)]);
		expect(() => decodeMessage(loop)).toThrow(/loop/);
	});
});
