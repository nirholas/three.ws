// Encrypted mode keeps memory readable only to the holder of the key: nothing
// that save() sends, the index and the file names included, says what a memory is about.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Memory } from '../src/memory/index.js';
import { encryptBlob, bytesToBase64, base64ToBytes } from '../src/memory/crypto.js';

const BASE = 'ipfs://bundle/';
const PRIVATE = ['Clinic', 'sees a doctor on Mondays', 'the appointment is at nine', 'user_clinic'];

let key;
let pins;
const originalFetch = globalThis.fetch;

const newKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

// Stands in for the pin endpoint: keeps what it was sent, by CID.
beforeEach(async () => {
	key = await newKey();
	pins = new Map();
	globalThis.fetch = vi.fn(async (url, init) => {
		const { filename, data } = JSON.parse(init.body);
		const cid = `Qm${pins.size + 1}`;
		pins.set(cid, { filename, data, request: `${url} ${JSON.stringify(init)}` });
		return new Response(JSON.stringify({ cid }));
	});
});
afterEach(() => {
	globalThis.fetch = originalFetch;
});

const load = (index, extra = {}) =>
	Memory.load({
		mode: 'encrypted-ipfs',
		namespace: 'agent-1',
		manifestURI: `${BASE}manifest.json`,
		deriveKey: async () => key,
		fetchFn: async (url) => {
			if (url === `${BASE}memory/MEMORY.md`) return new Response(index, { status: index ? 200 : 404 });
			const pin = pins.get(url.replace('ipfs://', ''));
			return pin ? new Response(pin.data) : new Response('', { status: 404 });
		},
		...extra,
	});

async function saved() {
	const mem = await load('');
	mem.write('user_clinic', {
		name: PRIVATE[0],
		description: PRIVATE[1],
		type: 'user',
		body: PRIVATE[2],
	});
	mem.write('project_garden', { name: 'Garden', description: 'plants', type: 'project', body: 'roses' });
	const { memoryCid } = await mem.save();
	return { mem, index: pins.get(memoryCid).data };
}

async function encrypted(text) {
	const { nonce, ciphertext } = await encryptBlob(new TextEncoder().encode(text), key);
	return bytesToBase64(new Uint8Array([...nonce, ...ciphertext]));
}

describe('encrypted-ipfs save', () => {
	it('sends no readable key, name, description or body', async () => {
		await saved();
		expect(pins.size).toBe(3);
		for (const { data, request } of pins.values()) {
			const sent = request + new TextDecoder().decode(base64ToBytes(data));
			for (const text of PRIVATE) expect(sent).not.toContain(text);
		}
		expect([...pins.values()].map((p) => p.filename)).toEqual(['memory-1.md', 'memory-2.md', 'MEMORY.md']);
	});

	it('loads back what it saved, index included', async () => {
		const { mem, index } = await saved();
		const again = await load(index);
		expect(Object.fromEntries(again.files)).toEqual(Object.fromEntries(mem.files));
		expect(again.indexText).toBe(mem.indexText);
		expect(again.indexText).toContain(PRIVATE[1]);
	});

	it('rejects the wrong key', async () => {
		const { index } = await saved();
		const other = await newKey();
		await expect(load(index, { deriveKey: async () => other })).rejects.toThrow(DOMException);
	});
});

describe('encrypted-ipfs load of an index saved in plain text', () => {
	const file = '---\nname: Clinic\ntype: user\n---\n\nbody';
	const index = '# Memory\n\n## User\n- [user_clinic.md](ipfs://QmOld) — sees a doctor\n';

	beforeEach(async () => {
		pins.set('QmOld', { filename: 'user_clinic.md', data: await encrypted(file) });
	});

	it('reads it as markdown', async () => {
		const mem = await load(index);
		expect(mem.files.get('user_clinic.md')).toBe(file);
		expect(mem.indexText).toBe(index);
	});

	it('reads it from the base64 text it was uploaded as', async () => {
		const mem = await load(bytesToBase64(new TextEncoder().encode(index)));
		expect(mem.files.get('user_clinic.md')).toBe(file);
		expect(mem.indexText).toBe(index);
	});

	it('reads one that is mostly blank space without stalling', async () => {
		const blank = `a${' '.repeat(40_000)}!`;
		const start = performance.now();
		expect((await load(blank)).indexText).toBe(blank);
		expect(performance.now() - start).toBeLessThan(1000);
	});

	it('encrypts the index on the next save', async () => {
		const mem = await load(index);
		const { memoryCid } = await mem.save();
		const stored = new TextDecoder().decode(base64ToBytes(pins.get(memoryCid).data));
		expect(stored).not.toContain('user_clinic');
		expect((await load(pins.get(memoryCid).data)).files.get('user_clinic.md')).toBe(file);
	});
});

describe('encrypted-ipfs recall', () => {
	it('matches in the browser and sends no memory to the ranking endpoint', async () => {
		const { mem } = await saved();
		globalThis.fetch.mockClear();
		expect((await mem.recall('appointment')).map((h) => h.file)).toEqual(['user_clinic.md']);
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it('still uses a ranker the host supplies', async () => {
		const { mem } = await saved();
		mem.rankFn = vi.fn(async () => new Map([['user_clinic.md', 0.9]]));
		expect((await mem.recall('health')).map((h) => h.file)).toEqual(['user_clinic.md']);
	});
});
