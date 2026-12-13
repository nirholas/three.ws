// Persistence for Foliage Studio: the plant library and the world live in
// IndexedDB in the visitor's browser (typed arrays stored natively), with
// project files for moving a world between machines.

const DB_NAME = 'three-ws-foliage';
const DB_VERSION = 1;

let dbPromise = null;

function openDb() {
	if (dbPromise) return dbPromise;
	dbPromise = new Promise((resolve, reject) => {
		if (!('indexedDB' in globalThis)) {
			reject(new Error('This browser has no IndexedDB, so the studio cannot save. Export a project file to keep your work.'));
			return;
		}
		const req = indexedDB.open(DB_NAME, DB_VERSION);
		req.onupgradeneeded = () => {
			const db = req.result;
			if (!db.objectStoreNames.contains('library')) db.createObjectStore('library', { keyPath: 'id' });
			if (!db.objectStoreNames.contains('worlds')) db.createObjectStore('worlds', { keyPath: 'id' });
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error || new Error('Could not open the studio database.'));
		req.onblocked = () => reject(new Error('Another tab is upgrading the studio database. Close other Foliage Studio tabs and reload.'));
	});
	return dbPromise;
}

function tx(store, mode, fn) {
	return openDb().then(
		(db) =>
			new Promise((resolve, reject) => {
				const t = db.transaction(store, mode);
				const s = t.objectStore(store);
				let result;
				Promise.resolve(fn(s)).then((r) => (result = r));
				t.oncomplete = () => resolve(result);
				t.onerror = () => reject(t.error);
				t.onabort = () => reject(t.error || new Error('The save was aborted (storage may be full).'));
			}),
	);
}

const reqP = (req) =>
	new Promise((resolve, reject) => {
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});

export const library = {
	all: () => tx('library', 'readonly', (s) => reqP(s.getAll())),
	put: (entry) => tx('library', 'readwrite', (s) => reqP(s.put(entry))),
	remove: (id) => tx('library', 'readwrite', (s) => reqP(s.delete(id))),
};

export const worlds = {
	get: (id) => tx('worlds', 'readonly', (s) => reqP(s.get(id))),
	put: (world) => tx('worlds', 'readwrite', (s) => reqP(s.put(world))),
};

// ── Project files ────────────────────────────────────────────────────────────

function b64(bytes) {
	let s = '';
	const chunk = 0x8000;
	for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
	return btoa(s);
}

function unb64(text) {
	const bin = atob(text);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

/** World record → JSON-safe object (typed arrays as base64). */
export function encodeProject(world, plants) {
	const instances = {};
	for (const [id, s] of Object.entries(world.instances)) {
		instances[id] = { count: s.count, data: b64(new Uint8Array(s.data.buffer, s.data.byteOffset, s.data.byteLength)), layer: b64(s.layer) };
	}
	return {
		format: 'three.ws/foliage-project',
		version: 1,
		savedAt: new Date().toISOString(),
		world: { ...world, terrain: { ...world.terrain, heights: b64(new Uint8Array(world.terrain.heights.buffer, world.terrain.heights.byteOffset, world.terrain.heights.byteLength)) }, instances },
		plants,
	};
}

/** Inverse of encodeProject; throws a readable error on a foreign file. */
export function decodeProject(json) {
	if (!json || json.format !== 'three.ws/foliage-project') throw new Error('That file is not a Foliage Studio project.');
	if (json.version !== 1) throw new Error(`This project was saved by a newer studio (version ${json.version}). Reload the page to update.`);
	const w = json.world;
	const hb = unb64(w.terrain.heights);
	const instances = {};
	for (const [id, s] of Object.entries(w.instances || {})) {
		const db = unb64(s.data);
		instances[id] = { count: s.count, data: new Float32Array(db.buffer, 0, db.byteLength / 4), layer: unb64(s.layer) };
	}
	return {
		world: { ...w, terrain: { ...w.terrain, heights: new Float32Array(hb.buffer, 0, hb.byteLength / 4) }, instances },
		plants: Array.isArray(json.plants) ? json.plants : [],
	};
}

export function newId() {
	return crypto.randomUUID();
}
