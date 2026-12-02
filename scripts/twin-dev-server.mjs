#!/usr/bin/env node
// Local API for the live twin page, running the real /api/twin handlers on an
// in-process Postgres with the production schema and a real Mosquitto broker
// (Docker), so nothing touches production. A plant simulator publishes a
// tank level, a pump speed and a pressure on plant/*.
//
//   node scripts/twin-dev-server.mjs [--port 3388]
//
// Prints one JSON line when ready: { port, twinId, cookie }. Point vite at it
// with DEV_API_PROXY=http://127.0.0.1:<port>. scripts/twin-browser-check.mjs
// starts this itself. It also serves the fixture scene at /api/twin-dev/plant.glb.
import http from 'node:http';
import mqtt from 'mqtt';

const args = process.argv.slice(2);
const port = Number(args.includes('--port') ? args[args.indexOf('--port') + 1] : 0);

process.env.JWT_SECRET ||= 'twin-dev-only-secret-0123456789abcdef0123';
process.env.NODE_ENV = 'development';
process.env.TWIN_ALLOW_LOCAL = '1';
delete process.env.REDIS_URL;
delete process.env.UPSTASH_REDIS_REST_URL;

const { startMosquitto } = await import('../tests/_helpers/mosquitto.js');
const broker = await startMosquitto();
const { useIsolatedDb } = await import('./lib/isolated-db.mjs');
const { sql } = await useIsolatedDb();
const { createSession } = await import('../api/_lib/auth.js');
const store = await import('../api/_lib/twin/store.js');
const { closeAll } = await import('../api/_lib/twin/runtime.js');

const [user] = await sql`insert into users (email, display_name) values ('twin-dev@example.invalid', 'Plant Owner') returning id`;
const cookie = await createSession({ userId: user.id, userAgent: 'twin-dev', ip: '127.0.0.1', recordActivity: false });

const twin = await store.createTwin({
	userId: user.id,
	label: 'Pump station',
	kind: 'mqtt',
	config: { host: '127.0.0.1', port: broker.port, protocol: 'mqtt', topics: ['plant/#'], writeTopics: ['plant/pump/cmd'] },
	scene: { glb_url: '/api/twin-dev/plant.glb', name: 'Pump station' },
	status: 'connected',
});

// Fixture scene: a tank and a pump as named boxes.
function plantGlb() {
	const P = [-1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1, -1, -1, -1, -1, 1, -1, 1, 1, -1, 1, -1, -1, -1, 1, -1, -1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, 1, -1, -1, 1, -1, 1, -1, -1, 1, 1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, -1, -1, -1, -1, -1, 1, -1, 1, 1, -1, 1, -1];
	const N = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0];
	const I = [];
	for (let f = 0; f < 6; f++) I.push(f * 4, f * 4 + 1, f * 4 + 2, f * 4, f * 4 + 2, f * 4 + 3);
	const pos = Buffer.from(new Float32Array(P).buffer);
	const nor = Buffer.from(new Float32Array(N).buffer);
	const idx = Buffer.from(new Uint16Array(I).buffer);
	const bin = Buffer.concat([pos, nor, idx]);
	const json = {
		asset: { version: '2.0' },
		scene: 0,
		scenes: [{ nodes: [0, 1] }],
		nodes: [
			{ name: 'Tank', mesh: 0, scale: [2, 1.5, 2], translation: [0, 1.5, 0] },
			{ name: 'Pump', mesh: 1, scale: [0.5, 0.5, 0.5], translation: [3, 0.5, 0] },
		],
		meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }, { primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 1 }] }],
		materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.6, 0.65, 0.7, 1], metallicFactor: 0.2 } }, { pbrMetallicRoughness: { baseColorFactor: [0.3, 0.5, 0.35, 1], metallicFactor: 0.2 } }],
		buffers: [{ byteLength: bin.length }],
		bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pos.length }, { buffer: 0, byteOffset: pos.length, byteLength: nor.length }, { buffer: 0, byteOffset: pos.length + nor.length, byteLength: idx.length }],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 24, type: 'VEC3', min: [-1, -1, -1], max: [1, 1, 1] },
			{ bufferView: 1, componentType: 5126, count: 24, type: 'VEC3' },
			{ bufferView: 2, componentType: 5123, count: 36, type: 'SCALAR' },
		],
	};
	let j = Buffer.from(JSON.stringify(json));
	j = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 0x20)]);
	const b = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
	const head = Buffer.alloc(12);
	head.writeUInt32LE(0x46546c67, 0);
	head.writeUInt32LE(2, 4);
	head.writeUInt32LE(12 + 8 + j.length + 8 + b.length, 8);
	const ch = (len, type) => {
		const h = Buffer.alloc(8);
		h.writeUInt32LE(len, 0);
		h.writeUInt32LE(type, 4);
		return h;
	};
	return Buffer.concat([head, ch(j.length, 0x4e4f534a), j, ch(b.length, 0x004e4942), b]);
}
const glb = plantGlb();

// Plant simulator.
const sim = mqtt.connect(`mqtt://127.0.0.1:${broker.port}`);
let tick = 0;
let simRunning = true;
const simTimer = setInterval(() => {
	if (!simRunning) return;
	tick++;
	const level = 50 + 45 * Math.sin(tick / 12);
	sim.publish('plant/tank/state', JSON.stringify({ level: Number(level.toFixed(2)), temp: 60 + (tick % 20) }));
	sim.publish('plant/pump/state', JSON.stringify({ rpm: Math.round(900 + 600 * Math.sin(tick / 8)) }));
}, 500);

const routes = {
	'/api/csrf-token': (await import('../api/csrf-token.js')).default,
	'/api/auth/me': (await import('../api/auth/[action].js')).default,
};
const handlers = {
	index: (await import('../api/twin/index.js')).default,
	item: (await import('../api/twin/[id].js')).default,
	browse: (await import('../api/twin/[id]/browse.js')).default,
	history: (await import('../api/twin/[id]/history.js')).default,
	stream: (await import('../api/twin/[id]/stream.js')).default,
	write: (await import('../api/twin/[id]/write.js')).default,
};

const server = http.createServer((req, res) => {
	const url = new URL(req.url, 'http://x');
	req.query = Object.fromEntries(url.searchParams);
	const p = url.pathname;
	if (p === '/api/twin-dev/sim') {
		simRunning = url.searchParams.get('run') !== '0';
		res.writeHead(200, { 'content-type': 'application/json' });
		return res.end(JSON.stringify({ running: simRunning }));
	}
	if (p === '/api/twin-dev/plant.glb') {
		res.writeHead(200, { 'content-type': 'model/gltf-binary', 'content-length': glb.length });
		return res.end(glb);
	}
	let handler = routes[p];
	const m = /^\/api\/twin(?:\/([0-9a-f-]{36})(?:\/(\w+))?)?\/?$/.exec(p);
	if (m) {
		if (!m[1]) handler = handlers.index;
		else {
			req.query.id = m[1];
			handler = m[2] ? handlers[m[2]] : handlers.item;
		}
	}
	if (!handler) {
		res.writeHead(404, { 'content-type': 'application/json' });
		return res.end('{"error":"not_found"}');
	}
	Promise.resolve(handler(req, res)).catch((err) => {
		console.error(err);
		if (!res.headersSent) res.writeHead(500);
		res.end();
	});
});
server.listen(port, '127.0.0.1', () => {
	console.log(JSON.stringify({ port: server.address().port, twinId: twin.id, cookie, brokerPort: broker.port }));
});
const stop = async () => {
	clearInterval(simTimer);
	sim.end(true);
	await closeAll().catch(() => {});
	broker.stop();
	process.exit(0);
};
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, stop);
