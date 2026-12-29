// Real glTF/GLB fetching and structural parsing, with no dependencies.
//
// Two jobs live here, and both are the paid tool's actual product:
//   1. fetchModel():  an SSRF-guarded, size-capped, timeout-bounded HTTPS fetch.
//   2. inspectModel(): parse the container (GLB binary or .gltf JSON) and report
//      what is inside it, plus optimization findings a caller can act on.
//
// The parser reads the glTF JSON chunk only. That is enough for every structural
// count, keeps the memory profile flat on large models, and never executes or
// trusts model content.

import dns from 'node:dns';
import { lookup } from 'node:dns/promises';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { pipeline } from 'node:stream';
import zlib from 'node:zlib';

const GLB_MAGIC = 0x46546c67; // "glTF" little-endian
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

export const MAX_BYTES = 32 * 1024 * 1024;
export const FETCH_TIMEOUT_MS = 20_000;

/** Errors this module throws carry a stable `code` so tools can map them to clean responses. */
export class ModelError extends Error {
	constructor(code, message) {
		super(message);
		this.name = 'ModelError';
		this.code = code;
	}
}

// Address ranges that are not on the public internet. BlockList reads an
// IPv4-mapped IPv6 address (::ffff:10.0.0.1, in any spelling) as its IPv4 address.
const PRIVATE = new BlockList();
for (const [network, prefix] of [
	['0.0.0.0', 8],
	['10.0.0.0', 8],
	['100.64.0.0', 10], // carrier-grade NAT
	['127.0.0.0', 8],
	['169.254.0.0', 16], // link local, cloud metadata
	['172.16.0.0', 12],
	['192.0.0.0', 24], // protocol assignments
	['192.168.0.0', 16],
	['198.18.0.0', 15], // network benchmarks
	['224.0.0.0', 3], // multicast, reserved, broadcast
]) {
	PRIVATE.addSubnet(network, prefix, 'ipv4');
	PRIVATE.addSubnet(`64:ff9b::${network}`, 96 + prefix, 'ipv6'); // the same range through NAT64
}
PRIVATE.addSubnet('::', 96, 'ipv6'); // unspecified, loopback, old IPv4-compatible
PRIVATE.addSubnet('::ffff:0:0:0', 96, 'ipv6'); // IPv4-translated
PRIVATE.addSubnet('64:ff9b:1::', 48, 'ipv6'); // NAT64 inside one network
PRIVATE.addSubnet('2001::', 32, 'ipv6'); // Teredo
PRIVATE.addSubnet('2002::', 16, 'ipv6'); // 6to4
PRIVATE.addSubnet('fc00::', 7, 'ipv6'); // unique local
PRIVATE.addSubnet('fe80::', 10, 'ipv6'); // link local
PRIVATE.addSubnet('fec0::', 10, 'ipv6'); // old site local
PRIVATE.addSubnet('ff00::', 8, 'ipv6'); // multicast

function isPrivateAddress(address, family) {
	return PRIVATE.check(address.split('%')[0], family === 6 ? 'ipv6' : 'ipv4');
}

/**
 * Reject anything that is not a public HTTPS origin before a single byte moves.
 * A paid endpoint that fetches arbitrary URLs is an internal-network probe unless
 * it does exactly this.
 */
export async function assertPublicHttpsUrl(rawUrl) {
	let url;
	try {
		url = new URL(rawUrl);
	} catch {
		throw new ModelError('invalid_url', `Not a valid URL: ${rawUrl}`);
	}
	if (url.protocol !== 'https:') {
		throw new ModelError('insecure_url', 'Only https:// model URLs are accepted.');
	}
	const host = url.hostname.replace(/^\[|\]$/g, '');
	const literalFamily = isIP(host);
	if (literalFamily) {
		if (isPrivateAddress(host, literalFamily)) {
			throw new ModelError('blocked_host', 'That address is not publicly routable.');
		}
		return url;
	}
	const records = await lookup(host, { all: true, verbatim: true });
	if (!records.length) throw new ModelError('dns_failed', `Could not resolve ${host}.`);
	for (const record of records) {
		if (isPrivateAddress(record.address, record.family)) {
			throw new ModelError('blocked_host', `${host} resolves to a private address.`);
		}
	}
	return url;
}

/**
 * The lookup the connection itself uses. A host can answer one lookup with a public
 * address and the next with a private one, so the address that is dialled is checked too.
 */
function publicLookup(host, options, callback) {
	dns.lookup(host, options, (err, address, family) => {
		if (err) return callback(err);
		const records = options.all ? address : [{ address, family }];
		if (records.some((record) => isPrivateAddress(record.address, record.family))) {
			return callback(new ModelError('blocked_host', `${host} resolves to a private address.`));
		}
		callback(null, address, family);
	});
}

/** GET without following redirects; a 3xx comes back like any other answer. */
function get(url, signal) {
	return new Promise((resolve, reject) => {
		const headers = {
			accept: 'model/gltf-binary, model/gltf+json, application/octet-stream, */*',
			'accept-encoding': 'identity',
			'user-agent': 'paid-mcp-server',
		};
		https
			.get(url, { signal, lookup: publicLookup, headers }, resolve)
			.on('error', reject)
			// A request can also end with neither an answer nor an error, for example after a 101.
			.on('close', () => reject(new Error('Model host closed the connection without an answer.')));
	});
}

const DECODERS = {
	gzip: zlib.createGunzip,
	'x-gzip': zlib.createGunzip,
	deflate: zlib.createInflate,
	br: zlib.createBrotliDecompress,
};

/** The body as the model's own bytes: some hosts compress even when asked not to. */
function decodedBody(res) {
	const encoding = String(res.headers['content-encoding'] ?? '').trim().toLowerCase();
	if (!Object.hasOwn(DECODERS, encoding)) return res;
	return pipeline(res, DECODERS[encoding](), () => {}); // the reader of the result gets any error
}

/** Fetch a model with a hard byte ceiling, so a hostile URL cannot exhaust memory. */
export async function fetchModel(rawUrl, { maxBytes = MAX_BYTES, timeoutMs = FETCH_TIMEOUT_MS } = {}) {
	const url = await assertPublicHttpsUrl(rawUrl);
	const signal = AbortSignal.timeout(timeoutMs);
	let res;
	try {
		res = await get(url, signal);
		if (res.statusCode < 200 || res.statusCode > 299) {
			throw new ModelError('fetch_failed', `Model host answered ${res.statusCode}.`);
		}
		const declared = Number(res.headers['content-length'] || 0);
		if (declared > maxBytes) {
			throw new ModelError('too_large', `Model is ${declared} bytes; the ceiling is ${maxBytes}.`);
		}
		const chunks = [];
		let size = 0;
		for await (const chunk of decodedBody(res)) {
			size += chunk.length;
			if (size > maxBytes) {
				throw new ModelError('too_large', `Model is larger than the ceiling of ${maxBytes} bytes.`);
			}
			chunks.push(chunk);
		}
		return Buffer.concat(chunks);
	} catch (err) {
		if (err instanceof ModelError) throw err;
		if (signal.aborted) {
			throw new ModelError('timeout', `Model fetch exceeded ${timeoutMs}ms.`);
		}
		throw new ModelError('fetch_failed', err?.message || 'Model fetch failed.');
	} finally {
		res?.destroy();
	}
}

/** Pull the glTF JSON document out of a GLB container, or parse a .gltf directly. */
export function readGltfDocument(buffer) {
	if (buffer.byteLength >= 12 && buffer.readUInt32LE(0) === GLB_MAGIC) {
		const version = buffer.readUInt32LE(4);
		if (version !== 2) {
			throw new ModelError('unsupported_version', `GLB container version ${version} is not supported (expected 2).`);
		}
		let offset = 12;
		let json = null;
		let binBytes = 0;
		while (offset + 8 <= buffer.byteLength) {
			const chunkLength = buffer.readUInt32LE(offset);
			const chunkType = buffer.readUInt32LE(offset + 4);
			const start = offset + 8;
			const end = start + chunkLength;
			if (end > buffer.byteLength) {
				throw new ModelError('corrupt', 'GLB chunk runs past the end of the file.');
			}
			if (chunkType === CHUNK_JSON) json = buffer.subarray(start, end).toString('utf8');
			else if (chunkType === CHUNK_BIN) binBytes = chunkLength;
			offset = end + ((4 - (chunkLength % 4)) % 4);
		}
		if (!json) throw new ModelError('corrupt', 'GLB container has no JSON chunk.');
		return { document: parseJson(json), container: 'glb', binBytes };
	}
	return { document: parseJson(buffer.toString('utf8')), container: 'gltf', binBytes: 0 };
}

function parseJson(text) {
	try {
		return JSON.parse(text);
	} catch {
		throw new ModelError('corrupt', 'Model JSON could not be parsed.');
	}
}

const count = (value) => (Array.isArray(value) ? value.length : 0);

/** Sum every primitive across every mesh: the number that actually predicts draw calls. */
function primitiveStats(document) {
	let primitives = 0;
	let indexed = 0;
	let modes = new Set();
	for (const mesh of document.meshes || []) {
		for (const primitive of mesh.primitives || []) {
			primitives += 1;
			if (primitive.indices !== undefined) indexed += 1;
			modes.add(primitive.mode ?? 4);
		}
	}
	return { primitives, indexed, modes: [...modes].sort((a, b) => a - b) };
}

/** Vertex and triangle totals, read from accessor counts rather than estimated. */
function geometryStats(document) {
	const accessors = document.accessors || [];
	let vertices = 0;
	let triangles = 0;
	for (const mesh of document.meshes || []) {
		for (const primitive of mesh.primitives || []) {
			const position = primitive.attributes?.POSITION;
			if (position !== undefined && accessors[position]) vertices += accessors[position].count || 0;
			const mode = primitive.mode ?? 4;
			if (mode !== 4) continue;
			if (primitive.indices !== undefined && accessors[primitive.indices]) {
				triangles += Math.floor((accessors[primitive.indices].count || 0) / 3);
			} else if (position !== undefined && accessors[position]) {
				triangles += Math.floor((accessors[position].count || 0) / 3);
			}
		}
	}
	return { vertices, triangles };
}

/** Textures that ship as raw pixels inside the container, the usual size culprit. */
function imageStats(document) {
	let embedded = 0;
	let external = 0;
	let dataUri = 0;
	for (const image of document.images || []) {
		if (image.bufferView !== undefined) embedded += 1;
		else if (typeof image.uri === 'string' && image.uri.startsWith('data:')) dataUri += 1;
		else if (image.uri) external += 1;
	}
	return { embedded, external, dataUri };
}

function morphTargetCount(document) {
	let targets = 0;
	for (const mesh of document.meshes || []) {
		for (const primitive of mesh.primitives || []) {
			targets += count(primitive.targets);
		}
	}
	return targets;
}

/**
 * Turn the raw counts into findings worth paying for: each one names the problem,
 * the evidence, and the fix.
 */
function findings(stats) {
	const out = [];
	if (stats.geometry.triangles > 250_000) {
		out.push({
			severity: 'high',
			issue: 'Very high triangle count',
			detail: `${stats.geometry.triangles.toLocaleString()} triangles will stall low-end GPUs and mobile browsers.`,
			fix: 'Decimate the mesh or ship an LOD chain. Target 150k triangles or fewer for web delivery.',
		});
	}
	if (stats.images.embedded + stats.images.dataUri > 0 && stats.sizeBytes > 12 * 1024 * 1024) {
		out.push({
			severity: 'high',
			issue: 'Large file with embedded textures',
			detail: `${(stats.sizeBytes / 1024 / 1024).toFixed(1)} MB with ${stats.images.embedded + stats.images.dataUri} embedded image(s).`,
			fix: 'Compress textures to KTX2/Basis and enable Draco or Meshopt geometry compression.',
		});
	}
	if (!stats.extensionsUsed.some((e) => e.includes('draco') || e.includes('meshopt') || e.includes('EXT_meshopt'))) {
		out.push({
			severity: stats.sizeBytes > 4 * 1024 * 1024 ? 'medium' : 'low',
			issue: 'No geometry compression',
			detail: 'The model declares neither KHR_draco_mesh_compression nor EXT_meshopt_compression.',
			fix: 'Run gltf-transform with meshopt compression. Typical saving is 40 to 70 percent of the geometry payload.',
		});
	}
	if (stats.primitives.primitives > 0 && stats.primitives.indexed < stats.primitives.primitives) {
		out.push({
			severity: 'medium',
			issue: 'Unindexed primitives',
			detail: `${stats.primitives.primitives - stats.primitives.indexed} of ${stats.primitives.primitives} primitives ship without an index buffer.`,
			fix: 'Weld and index the geometry. Unindexed triangle soup wastes both bandwidth and vertex cache.',
		});
	}
	if (stats.materials > 24) {
		out.push({
			severity: 'medium',
			issue: 'High material count',
			detail: `${stats.materials} materials means at least ${stats.materials} draw calls per frame.`,
			fix: 'Atlas the textures and merge materials that differ only by base color.',
		});
	}
	if (stats.animations === 0 && stats.skins > 0) {
		out.push({
			severity: 'low',
			issue: 'Skinned mesh with no animation',
			detail: 'The model carries a skeleton but ships no animation clips.',
			fix: 'Retarget a clip onto the rig, or drop the skin if the model is meant to be static.',
		});
	}
	if (!out.length) {
		out.push({
			severity: 'none',
			issue: 'No structural problems found',
			detail: 'Counts, compression, and indexing all look healthy for web delivery.',
			fix: 'Ship it.',
		});
	}
	return out;
}

/** The paid tool's whole product: a structural report plus actionable findings. */
export function inspectModel(buffer, { sourceUrl } = {}) {
	const { document, container, binBytes } = readGltfDocument(buffer);
	const stats = {
		source: sourceUrl || null,
		container,
		sizeBytes: buffer.byteLength,
		binaryChunkBytes: binBytes,
		generator: document.asset?.generator || null,
		gltfVersion: document.asset?.version || null,
		scenes: count(document.scenes),
		nodes: count(document.nodes),
		meshes: count(document.meshes),
		materials: count(document.materials),
		textures: count(document.textures),
		images: imageStats(document),
		samplers: count(document.samplers),
		animations: count(document.animations),
		skins: count(document.skins),
		cameras: count(document.cameras),
		morphTargets: morphTargetCount(document),
		primitives: primitiveStats(document),
		geometry: geometryStats(document),
		extensionsUsed: document.extensionsUsed || [],
		extensionsRequired: document.extensionsRequired || [],
	};
	return { ...stats, findings: findings(stats) };
}
