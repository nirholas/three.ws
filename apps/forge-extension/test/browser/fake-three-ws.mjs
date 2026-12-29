// A local stand-in for the three.ws endpoints the extension calls, over HTTPS
// with a throwaway certificate. Nothing in the tests reaches the real service.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { join } from 'node:path';

export const KEY = 'sk_test_synthetic0000browser';

/** A valid GLB holding one red box. */
export function boxGlb() {
	const corners = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1]);
	const faces = [0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5];
	const positions = Buffer.from(new Float32Array(corners).buffer);
	const indices = Buffer.from(new Uint16Array(faces).buffer);
	const doc = {
		asset: { version: '2.0' },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0 }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
		materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0.2, 0.2, 1], metallicFactor: 0 } }],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-1, -1, -1], max: [1, 1, 1] },
			{ bufferView: 1, componentType: 5123, count: faces.length, type: 'SCALAR' },
		],
		bufferViews: [
			{ buffer: 0, byteLength: positions.length },
			{ buffer: 0, byteOffset: positions.length, byteLength: indices.length },
		],
		buffers: [{ byteLength: positions.length + indices.length }],
	};
	let json = JSON.stringify(doc);
	json = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4, ' '));
	const chunk = (type, data) => {
		const head = Buffer.alloc(8);
		head.writeUInt32LE(data.length, 0);
		head.writeUInt32LE(type, 4);
		return Buffer.concat([head, data]);
	};
	const body = Buffer.concat([chunk(0x4e4f534a, json), chunk(0x004e4942, Buffer.concat([positions, indices]))]);
	const header = Buffer.alloc(12);
	header.writeUInt32LE(0x46546c67, 0);
	header.writeUInt32LE(2, 4);
	header.writeUInt32LE(12 + body.length, 8);
	return Buffer.concat([header, body]);
}

/**
 * Start the server on a free port.
 * `submit(body, count)` decides the answer to POST /api/forge and may be async;
 * it returns [status, json]. Every request is recorded in `requests`.
 */
export async function startFakeThreeWs({ dir, submit, pollsUntilDone = 1 }) {
	const keyFile = join(dir, 'tls.key');
	const certFile = join(dir, 'tls.crt');
	execFileSync('openssl', [
		'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=three.ws',
		'-keyout', keyFile, '-out', certFile,
	], { stdio: 'ignore' });

	const requests = [];
	const polls = new Map();
	let submits = 0;
	const server = createServer({ key: readFileSync(keyFile), cert: readFileSync(certFile) }, async (req, res) => {
		const url = new URL(req.url, 'https://three.ws');
		let text = '';
		for await (const chunk of req) text += chunk;
		const body = text ? JSON.parse(text) : null;
		requests.push({ method: req.method, path: url.pathname + url.search, headers: req.headers, body });
		const json = (status, data) => {
			res.writeHead(status, { 'content-type': 'application/json' });
			res.end(JSON.stringify(data));
		};
		const authorized = req.headers.authorization === `Bearer ${KEY}`;

		if (url.pathname === '/api/me') {
			return authorized ? json(200, { user: { id: 'u1', display_name: 'Ada' } }) : json(401, { error: 'unauthorized' });
		}
		if (url.pathname === '/api/forge' && req.method === 'POST') {
			if (!authorized) return json(401, { error: 'sign_in_required' });
			const [status, data] = await submit(body, ++submits);
			return json(status, data);
		}
		if (url.pathname === '/api/forge') {
			const id = url.searchParams.get('job');
			const seen = (polls.get(id) || 0) + 1;
			polls.set(id, seen);
			if (seen <= pollsUntilDone) return json(200, { status: 'running', elapsed_seconds: seen * 10, eta_remaining_seconds: 30 });
			return json(200, { status: 'done', glb_url: 'https://three.ws/cdn/model.glb' });
		}
		if (url.pathname === '/cdn/model.glb') {
			res.writeHead(200, { 'content-type': 'model/gltf-binary' });
			return res.end(boxGlb());
		}
		return json(404, { error: 'not_found' });
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	return {
		port: server.address().port,
		requests,
		close() {
			server.closeAllConnections();
			server.close();
		},
	};
}
