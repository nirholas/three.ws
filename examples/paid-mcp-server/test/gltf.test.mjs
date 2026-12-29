import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import test from 'node:test';
import zlib from 'node:zlib';

import { assertPublicHttpsUrl, fetchModel, inspectModel, ModelError, readGltfDocument } from '../src/gltf.js';

/** Build a real GLB container around a glTF JSON document, the way an exporter would. */
function makeGlb(document, binBytes = 0) {
	const json = Buffer.from(JSON.stringify(document), 'utf8');
	const jsonPad = (4 - (json.length % 4)) % 4;
	const jsonChunk = Buffer.concat([json, Buffer.alloc(jsonPad, 0x20)]);
	const binChunk = Buffer.alloc(binBytes, 0);
	const total = 12 + 8 + jsonChunk.length + (binBytes ? 8 + binChunk.length : 0);

	const out = Buffer.alloc(total);
	out.writeUInt32LE(0x46546c67, 0); // magic "glTF"
	out.writeUInt32LE(2, 4); // version
	out.writeUInt32LE(total, 8);
	out.writeUInt32LE(jsonChunk.length, 12);
	out.writeUInt32LE(0x4e4f534a, 16); // "JSON"
	jsonChunk.copy(out, 20);
	if (binBytes) {
		const offset = 20 + jsonChunk.length;
		out.writeUInt32LE(binChunk.length, offset);
		out.writeUInt32LE(0x004e4942, offset + 4); // "BIN\0"
		binChunk.copy(out, offset + 8);
	}
	return out;
}

const SIMPLE = {
	asset: { version: '2.0', generator: 'test-fixture' },
	scenes: [{ nodes: [0] }],
	nodes: [{ mesh: 0 }],
	meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4, material: 0 }] }],
	materials: [{ name: 'base' }],
	accessors: [
		{ count: 24, type: 'VEC3', componentType: 5126 },
		{ count: 36, type: 'SCALAR', componentType: 5123 },
	],
	extensionsUsed: ['EXT_meshopt_compression'],
};

test('reads a GLB container and reports its chunks', () => {
	const { document, container, binBytes } = readGltfDocument(makeGlb(SIMPLE, 64));
	assert.equal(container, 'glb');
	assert.equal(binBytes, 64);
	assert.equal(document.asset.generator, 'test-fixture');
});

test('reads a plain .gltf JSON document', () => {
	const { container, binBytes } = readGltfDocument(Buffer.from(JSON.stringify(SIMPLE), 'utf8'));
	assert.equal(container, 'gltf');
	assert.equal(binBytes, 0);
});

test('counts geometry from accessors rather than estimating', () => {
	const report = inspectModel(makeGlb(SIMPLE, 64), { sourceUrl: 'https://example.com/a.glb' });
	assert.equal(report.geometry.vertices, 24);
	assert.equal(report.geometry.triangles, 12); // 36 indices / 3
	assert.equal(report.primitives.primitives, 1);
	assert.equal(report.primitives.indexed, 1);
	assert.equal(report.materials, 1);
	assert.equal(report.source, 'https://example.com/a.glb');
});

test('flags unindexed primitives with a fix', () => {
	const unindexed = structuredClone(SIMPLE);
	delete unindexed.meshes[0].primitives[0].indices;
	const report = inspectModel(makeGlb(unindexed));
	const finding = report.findings.find((f) => f.issue === 'Unindexed primitives');
	assert.ok(finding, 'expected an unindexed-primitive finding');
	assert.equal(finding.severity, 'medium');
	assert.match(finding.fix, /index/i);
	// Without an index buffer, triangles fall back to the position count.
	assert.equal(report.geometry.triangles, 8);
});

test('flags a model that declares no geometry compression', () => {
	const raw = structuredClone(SIMPLE);
	raw.extensionsUsed = [];
	const report = inspectModel(makeGlb(raw));
	assert.ok(report.findings.some((f) => f.issue === 'No geometry compression'));
});

test('reports a clean model as healthy', () => {
	const report = inspectModel(makeGlb(SIMPLE, 64));
	assert.deepEqual(
		report.findings.map((f) => f.severity),
		['none'],
	);
});

test('rejects a truncated GLB chunk instead of guessing', () => {
	const glb = makeGlb(SIMPLE, 64);
	glb.writeUInt32LE(glb.length * 4, 12); // JSON chunk claims more bytes than exist
	assert.throws(() => readGltfDocument(glb), (err) => err instanceof ModelError && err.code === 'corrupt');
});

test('rejects a GLB container version it cannot parse', () => {
	const glb = makeGlb(SIMPLE);
	glb.writeUInt32LE(3, 4);
	assert.throws(() => readGltfDocument(glb), (err) => err.code === 'unsupported_version');
});

test('refuses plaintext http URLs', async () => {
	await assert.rejects(() => assertPublicHttpsUrl('http://example.com/a.glb'), (err) => err.code === 'insecure_url');
});

test('refuses URLs that are not URLs', async () => {
	await assert.rejects(() => assertPublicHttpsUrl('not a url'), (err) => err.code === 'invalid_url');
});

test('refuses private and loopback addresses', async () => {
	for (const host of ['https://127.0.0.1/a.glb', 'https://10.0.0.5/a.glb', 'https://192.168.1.9/a.glb', 'https://169.254.169.254/latest/meta-data']) {
		await assert.rejects(() => assertPublicHttpsUrl(host), (err) => err.code === 'blocked_host', `expected ${host} to be blocked`);
	}
});

test('allows a public https URL', async (t) => {
	fakeDns(t, ['93.184.216.34']);
	const url = await assertPublicHttpsUrl('https://three.ws/avatars/cesium-man.glb');
	assert.equal(url.host, 'three.ws');
});

test('refuses IPv6 addresses that lead to IPv4 ones, and every reserved range', async () => {
	for (const host of ['[::ffff:127.0.0.1]', '[::ffff:10.0.0.1]', '[::ffff:a9fe:a9fe]', '[64:ff9b::192.168.0.1]', '[::127.0.0.1]', '[febf::1]', '[ff02::1]', '224.0.0.1', '255.255.255.255', '192.0.0.192', '198.18.0.1', '198.19.255.255', '[::ffff:0:127.0.0.1]', '[64:ff9b:1::a9fe:a9fe]', '[2001:0:4136:e378:8000:63bf:80ff:fffe]', '[2002:7f00:1::]', '[2002:a9fe:a9fe::]', '[fec0::1]']) {
		await assert.rejects(() => assertPublicHttpsUrl(`https://${host}/a.glb`), (err) => err.code === 'blocked_host', host);
	}
	await assertPublicHttpsUrl('https://[2606:4700::1111]/a.glb');
	await assertPublicHttpsUrl('https://[::ffff:8.8.8.8]/a.glb');
	await assertPublicHttpsUrl('https://[2001:4860:4860::8888]/a.glb');
	await assertPublicHttpsUrl('https://198.20.0.1/a.glb');
});

/** Make every DNS lookup in the process answer from `answers`, repeating the last one. */
function fakeDns(t, answers) {
	const next = () => (answers.length > 1 ? answers.shift() : answers[0]);
	const records = () => [{ address: next(), family: 4 }];
	t.mock.method(dns.promises, 'lookup', async () => records());
	t.mock.method(dns, 'lookup', (_host, options, done) => {
		const [record] = records();
		process.nextTick(() => (options.all ? done(null, [record]) : done(null, record.address, record.family)));
	});
	syncBuiltinESMExports();
	t.after(() => {
		t.mock.restoreAll();
		syncBuiltinESMExports();
	});
}

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

test('a name that turns private between the check and the connection is refused', async (t) => {
	let connections = 0;
	const server = net.createServer((socket) => {
		connections += 1;
		socket.destroy();
	});
	const port = await listen(server);
	t.after(() => server.close());
	fakeDns(t, ['93.184.216.34', '127.0.0.1']);
	await assert.rejects(fetchModel(`https://rebind.example:${port}/a.glb`), (err) => err.code === 'blocked_host');
	assert.equal(connections, 0);
});

/** Answer model requests from a local plain HTTP server instead of the named host. */
async function modelHost(t, handler) {
	const server = http.createServer(handler);
	const port = await listen(server);
	fakeDns(t, ['93.184.216.34']);
	t.mock.method(https, 'get', (url, options, done) => http.get({ host: '127.0.0.1', port, path: url.pathname, signal: options.signal }, done));
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
}

test('a body without a declared length is cut off at the ceiling', async (t) => {
	let written = 0;
	await modelHost(t, (_req, res) => {
		const chunk = Buffer.alloc(64 * 1024);
		const more = () => {
			while (!res.destroyed && written < 64 * 1024 * 1024) {
				written += chunk.length;
				if (!res.write(chunk)) return res.once('drain', more);
			}
			res.end();
		};
		more();
	});
	await assert.rejects(fetchModel('https://models.example/a.glb', { maxBytes: 100_000 }), (err) => err.code === 'too_large');
	assert.ok(written < 16 * 1024 * 1024, `the host sent ${written} bytes`);
});

test('fetches a model, and names each way a host can fail', async (t) => {
	const glb = makeGlb(SIMPLE, 64);
	await modelHost(t, (req, res) => {
		if (req.url === '/a.glb') return res.end(glb);
		if (req.url === '/moved') return res.writeHead(302, { location: 'https://127.0.0.1/' }).end();
		if (req.url === '/big') return res.writeHead(200, { 'content-length': 1e9 }).flushHeaders();
		if (req.url === '/cut') return res.writeHead(200, { 'content-length': 100 }).write('x', () => res.destroy());
		if (req.url === '/slow') res.write('x'); // and never the rest
	});
	assert.deepEqual(await fetchModel('https://models.example/a.glb'), glb);
	for (const [path, code] of [['moved', 'fetch_failed'], ['big', 'too_large'], ['cut', 'fetch_failed'], ['slow', 'timeout'], ['silent', 'timeout']]) {
		await assert.rejects(fetchModel(`https://models.example/${path}`, { timeoutMs: 300 }), (err) => err.code === code, path);
	}
});

test('a host that switches protocols is a failed fetch, not a wait without end', { timeout: 5000 }, async (t) => {
	const server = net.createServer((socket) => socket.on('error', () => {}).once('data', () => socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')));
	const port = await listen(server);
	t.after(() => server.close());
	fakeDns(t, ['93.184.216.34']);
	t.mock.method(https, 'get', (_url, options, done) => http.get({ host: '127.0.0.1', port, signal: options.signal }, done));
	await assert.rejects(fetchModel('https://models.example/a.glb', { timeoutMs: 1000 }), (err) => err.code === 'fetch_failed');
});

test('a compressed answer is decoded, with the ceiling on the decoded bytes', async (t) => {
	const gltf = Buffer.from(JSON.stringify(SIMPLE));
	const bodies = {
		'/gzip': ['gzip', zlib.gzipSync(gltf)],
		'/deflate': ['deflate', zlib.deflateSync(gltf)],
		'/br': ['BR', zlib.brotliCompressSync(gltf)],
		'/plain': ['identity', gltf],
		'/bomb': ['gzip', zlib.gzipSync(Buffer.alloc(8 * 1024 * 1024))],
		'/cut': ['gzip', zlib.gzipSync(gltf).subarray(0, 40)],
		'/not': ['gzip', gltf],
	};
	await modelHost(t, (req, res) => {
		if (req.url === '/slow') return res.writeHead(200, { 'content-encoding': 'gzip' }).write(bodies['/gzip'][1].subarray(0, 40));
		const [encoding, body] = bodies[req.url];
		res.writeHead(200, { 'content-encoding': encoding }).end(body);
	});
	const get = (path) => fetchModel(`https://models.example/${path}`, { maxBytes: 100_000, timeoutMs: 1000 });
	for (const path of ['gzip', 'deflate', 'br', 'plain']) assert.deepEqual(await get(path), gltf, path);
	for (const [path, code] of [['bomb', 'too_large'], ['cut', 'fetch_failed'], ['not', 'fetch_failed'], ['slow', 'timeout']]) {
		await assert.rejects(get(path), (err) => err.code === code, path);
	}
});
