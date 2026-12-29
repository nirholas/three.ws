// Agent memory — file-based and human-readable.
// See specs/MEMORY_SPEC.md
//
// Supported modes (set via `<agent-3d memory="…">` or manifest `memory.mode`):
//
//   none           — ephemeral, no persistence
//   local          — persisted to localStorage[agent:<ns>:memory]
//   remote         — persisted via /api/agent-memory (per-agent, owner-only)
//   ipfs           — read-only manifest-bundled IPFS files
//   encrypted-ipfs — same as ipfs but every file, the index included, is
//                    AES-GCM encrypted with a derived key
//
// Unknown modes fall back to `local` with a single console.warn so a stale
// or typo'd config never breaks <agent-3d> boot.

import { encryptBlob, bytesToBase64, base64ToBytes } from './crypto.js';
import { apiFetch } from '../api.js';
import { log } from '../shared/log.js';

const FRONTMATTER_RE = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/;

// Built-in modes — reserved names a custom backend may not shadow.
const RESERVED_MODES = new Set(['none', 'local', 'remote', 'ipfs', 'encrypted-ipfs']);

// Hard ceiling on MEMORY.md lines injected into the LLM context, per
// specs/MEMORY_SPEC.md. The index bypasses the token budget by design, so this
// is the only thing standing between a runaway index and a runaway prompt.
const INDEX_CONTEXT_MAX_LINES = 200;

// Registry of custom backends: mode name -> backend definition.
// See Memory.registerBackend and specs/MEMORY_SPEC.md → "Custom backends".
const BACKENDS = new Map();

function parseFrontmatter(text) {
	const m = text.match(FRONTMATTER_RE);
	if (!m) return { meta: {}, body: text };
	const meta = {};
	for (const line of m[1].split('\n')) {
		const [k, ...rest] = line.split(':');
		if (!k) continue;
		meta[k.trim()] = rest.join(':').trim();
	}
	return { meta, body: m[2] };
}

function stringifyFrontmatter(meta, body) {
	const lines = ['---'];
	for (const [k, v] of Object.entries(meta)) lines.push(`${k}: ${v}`);
	lines.push('---', '', body);
	return lines.join('\n');
}

// Pack { nonce: Uint8Array(12), ciphertext: Uint8Array } → single Uint8Array: [12 bytes nonce][ciphertext]
function pack({ nonce, ciphertext }) {
	const out = new Uint8Array(12 + ciphertext.length);
	out.set(nonce, 0);
	out.set(ciphertext, 12);
	return out;
}

// Encrypt text into the form it is pinned in: base64 of nonce + ciphertext.
async function sealText(text, key) {
	return bytesToBase64(pack(await encryptBlob(new TextEncoder().encode(text), key)));
}

// Reverse of sealText. Throws a DOMException on a wrong key.
async function openText(data, key) {
	const packed = base64ToBytes(data);
	const iv = packed.slice(0, 12);
	const buf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, packed.slice(12));
	return new TextDecoder().decode(buf);
}

// The index of an encrypted bundle. Bundles saved before the index was encrypted
// hold it as plain markdown, or as the base64 of that markdown.
async function openIndex(data, key) {
	// No character fits two neighbouring parts, so the test stays fast on any input.
	if (!/^[A-Za-z0-9+/\s]+(?:=[=\s]*)?$/.test(data)) return data;
	const text = new TextDecoder().decode(base64ToBytes(data));
	return text.startsWith('# Memory') ? text : openText(data, key);
}

const SEMANTIC_MIN_SCORE = 0.3;
const RANK_TEXT_CHARS = 3900;
const RANK_MAX_ITEMS = 64;

/** Occurrence count of the whole query in each entry's name, description and body. */
function lexicalScores(entries, q) {
	const needle = q.toLowerCase();
	return entries.map(({ meta, body }) => {
		const hay = `${meta.name || ''} ${meta.description || ''} ${body}`.toLowerCase();
		return hay.split(needle).length - 1;
	});
}

export class Memory {
	constructor({ mode = 'local', namespace, index = {}, files = {}, timeline = [], cryptoKey = null, remoteIds = {}, backend = null } = {}) {
		this.mode = mode;
		this.namespace = namespace;
		this.files = new Map(Object.entries(files));
		this.timeline = timeline;
		// `index` accepts either the legacy `{ text }` shape or a bare string
		// (the snapshot contract), so a snapshot round-trips cleanly.
		this.indexText = typeof index === 'string' ? index : index?.text || '';
		this.cryptoKey = cryptoKey;
		// remote mode: filename -> backend entry id, for upsert round-trip
		this._remoteIds = new Map(Object.entries(remoteIds));
		// Custom backend definition when `mode` resolves to a registered backend;
		// null for built-in modes. Drives _persist / recall / save delegation.
		this._backend = backend;
		this._dirty = false;
		// Set by Memory.load; '' keeps API calls relative to the page.
		this.apiOrigin = '';
	}

	/**
	 * Register a custom memory backend so `mode: "<name>"` resolves to it —
	 * the documented way to plug a vector store, episodic log, or any external
	 * store without forking the Memory class.
	 *
	 * @param {string} name - Mode name used in the manifest / `<agent-3d memory>`.
	 *   May not shadow a built-in mode (none/local/remote/ipfs/encrypted-ipfs).
	 * @param {Object} backend
	 * @param {(opts) => Promise<{files?, timeline?, index?}>} backend.load -
	 *   Hydrate persisted state. Receives the full `Memory.load` opts
	 *   (`namespace`, `manifestURI`, `fetchFn`, plus any extras you pass).
	 * @param {(memory: Memory) => void|Promise<void>} [backend.persist] -
	 *   Called after every `write` and `note`. Inspect `memory.files`
	 *   (Map) and `memory.timeline` (array) to ship state to your store.
	 * @param {(query: string, memory: Memory, opts) => Promise<Array>} [backend.recall] -
	 *   Semantic search. Return ranked `{ file, meta, body, score }` hits.
	 *   Falls back to the built-in substring matcher if it throws.
	 */
	static registerBackend(name, backend) {
		if (RESERVED_MODES.has(name))
			throw new Error(`"${name}" is a built-in memory mode and cannot be overridden`);
		if (!backend || typeof backend.load !== 'function')
			throw new Error('memory backend must implement load(opts)');
		BACKENDS.set(name, backend);
	}

	static unregisterBackend(name) {
		return BACKENDS.delete(name);
	}

	static backends() {
		return [...BACKENDS.keys()];
	}

	/**
	 * Load a Memory instance for the given mode. See file header for the
	 * mode table. Unknown modes warn once and fall back to `local`.
	 *
	 * @param {Object} opts
	 * @param {'none'|'local'|'remote'|'ipfs'|'encrypted-ipfs'|string} [opts.mode] -
	 *   A built-in mode, or the name of a backend registered via registerBackend.
	 * @param {string} opts.namespace            - Stable id (usually agent UUID)
	 * @param {string} [opts.manifestURI]        - Required for ipfs / encrypted-ipfs
	 * @param {typeof fetch} [opts.fetchFn]      - Override fetch (tests / SSR)
	 * @param {() => Promise<CryptoKey>} [opts.deriveKey] - Required for encrypted-ipfs
	 * @returns {Promise<Memory>}
	 */
	static async load(opts = {}) {
		const mem = await Memory._loadForMode(opts);
		// Remote and pinned modes call the three.ws API after boot. An embed on
		// another site passes the API origin here so those calls leave the host
		// page's origin alone; three.ws's own pages leave it empty (relative).
		mem.apiOrigin = opts.apiOrigin || '';
		return mem;
	}

	static async _loadForMode(opts) {
		const { mode = 'local', namespace, manifestURI, fetchFn, deriveKey } = opts;
		if (mode === 'none') return new Memory({ mode: 'none', namespace });
		if (mode === 'local') return Memory._loadLocal(namespace);
		if (mode === 'remote') return Memory._loadRemote({ namespace, fetchFn, apiOrigin: opts.apiOrigin });
		if (mode === 'ipfs' || mode === 'encrypted-ipfs') {
			if (mode === 'encrypted-ipfs' && !deriveKey)
				throw new Error('encrypted-ipfs mode requires a deriveKey function');
			return Memory._loadIPFS({ mode, namespace, manifestURI, fetchFn, deriveKey });
		}
		const backend = BACKENDS.get(mode);
		if (backend) return Memory._loadBackend(backend, opts);
		log.warn(`[memory] unknown mode "${mode}"; falling back to "local"`);
		return Memory._loadLocal(namespace);
	}

	static async _loadBackend(backend, opts) {
		const { mode, namespace } = opts;
		let data = {};
		try {
			data = (await backend.load(opts)) || {};
		} catch (e) {
			log.warn(`[memory] backend "${mode}" load failed; starting empty`, e);
		}
		const mem = new Memory({
			mode,
			namespace,
			files: data.files || {},
			timeline: data.timeline || [],
			index: data.index || '',
			backend,
		});
		// Backend supplied files but no index — derive one so MEMORY.md is present.
		if (!mem.indexText && mem.files.size) mem._rebuildIndex();
		return mem;
	}

	static async _loadRemote({ namespace, fetchFn, apiOrigin = '' }) {
		const f = fetchFn || fetch.bind(globalThis);
		if (!namespace) return new Memory({ mode: 'remote', namespace });
		try {
			const resp = await f(`${apiOrigin}/api/agent-memory?agentId=${encodeURIComponent(namespace)}&limit=500`, {
				credentials: 'include',
			});
			if (!resp.ok) return new Memory({ mode: 'remote', namespace });
			const { entries } = await resp.json();
			const files = {};
			const remoteIds = {};
			for (const entry of entries || []) {
				const filename = entry.context?.filename
					|| (entry.id ? `${entry.id}.md` : null);
				if (!filename) continue;
				files[filename] = entry.content || '';
				if (entry.id) remoteIds[filename] = entry.id;
			}
			const mem = new Memory({ mode: 'remote', namespace, files, remoteIds });
			mem._rebuildIndex();
			return mem;
		} catch {
			return new Memory({ mode: 'remote', namespace });
		}
	}

	static _loadLocal(namespace) {
		const key = `agent:${namespace}:memory`;
		try {
			const raw = localStorage.getItem(key);
			if (!raw) return new Memory({ mode: 'local', namespace });
			const data = JSON.parse(raw);
			return new Memory({ mode: 'local', namespace, ...data });
		} catch {
			return new Memory({ mode: 'local', namespace });
		}
	}

	static async _loadIPFS({ mode, namespace, manifestURI, fetchFn, deriveKey }) {
		const isEncrypted = mode === 'encrypted-ipfs';
		const cryptoKey = isEncrypted ? await deriveKey() : null;

		const base = manifestURI.replace(/manifest\.json$/, '');
		try {
			const idxRes = await fetchFn(`${base}memory/MEMORY.md`);
			let indexText = idxRes.ok ? await idxRes.text() : '';
			const files = {};

			if (isEncrypted) {
				indexText = await openIndex(indexText, cryptoKey);
				// For encrypted-ipfs: links are [filename.md](ipfs://QmCid)
				// Link text is the filename key; href is the IPFS URI to fetch.
				const linkRe = /\[([^\]]*\.md)\]\((ipfs:\/\/[^)]+)\)/g;
				let m;
				while ((m = linkRe.exec(indexText))) {
					const filename = m[1];
					const ipfsUri = m[2];
					try {
						const r = await fetchFn(ipfsUri);
						if (r.ok) files[filename] = await r.text(); // base64-encoded encrypted bytes
					} catch { /* skip missing */ }
				}
				// Decrypt all fetched files. Let DOMException propagate on wrong key.
				for (const filename of Object.keys(files)) {
					files[filename] = await openText(files[filename], cryptoKey);
				}
			} else {
				// Plaintext IPFS mode (unchanged): links are [Friendly Name](filename.md)
				const linkRe = /\[([^\]]+)\]\(([^)]+\.md)\)/g;
				let m;
				while ((m = linkRe.exec(indexText))) {
					const file = m[2];
					try {
						const r = await fetchFn(`${base}memory/${file}`);
						if (r.ok) files[file] = await r.text();
					} catch { /* skip missing */ }
				}
			}

			return new Memory({ mode, namespace, index: { text: indexText }, files, cryptoKey });
		} catch (err) {
			// Re-throw decryption errors so callers can detect wrong-key; swallow fetch/parse failures.
			if (err instanceof DOMException) throw err;
			return new Memory({ mode, namespace, cryptoKey });
		}
	}

	read(key) {
		const file = key.endsWith('.md') ? key : `${key}.md`;
		const raw = this.files.get(file);
		if (!raw) return null;
		return parseFrontmatter(raw);
	}

	write(key, { name, description, type, body, decay }) {
		const file = key.endsWith('.md') ? key : `${key}.md`;
		const now = new Date().toISOString().slice(0, 10);
		const existing = this.files.get(file);
		const created = existing ? parseFrontmatter(existing).meta.created || now : now;
		const meta = { name, description, type, created, updated: now };
		if (decay) meta.decay = decay;
		const raw = stringifyFrontmatter(meta, body || '');
		this.files.set(file, raw);
		this._rebuildIndex();
		this._dirty = true;
		this._persist();
		if (this.mode === 'remote') this._remoteUpsert(file, type, raw);
	}

	note(type, data) {
		const entry = { ts: new Date().toISOString(), type, ...data };
		this.timeline.push(entry);
		// Cap timeline to 1000 entries in-memory
		if (this.timeline.length > 1000) this.timeline = this.timeline.slice(-1000);
		this._dirty = true;
		this._persist();
	}

	async recall(query, opts = {}) {
		// A registered backend can supply real semantic search (vector store);
		// fall back to the built-in substring matcher if it errors.
		if (this._backend?.recall) {
			try {
				return await this._backend.recall(query, this, opts);
			} catch (e) {
				log.warn('[memory] backend recall failed; using substring fallback', e);
			}
		}
		const { limit = 5 } = opts;
		const q = String(query || '').trim();
		if (!q) return [];
		const entries = [];
		for (const [file, raw] of this.files) {
			const { meta, body } = parseFrontmatter(raw);
			entries.push({ file, meta, body });
		}
		const lexical = lexicalScores(entries, q);
		let semantic = null;
		// Encrypted memory is ranked only by a ranker the host supplies: the server
		// one would need the readable text.
		const canRank = this.mode !== 'none' && (this.mode !== 'encrypted-ipfs' || typeof this.rankFn === 'function');
		if (canRank && entries.length >= 2) {
			try {
				semantic = await this._rank(q, entries);
			} catch (e) {
				log.warn('[memory] semantic rank unavailable; using substring recall', e);
			}
		}
		const minScore = Number.isFinite(opts.minScore) ? opts.minScore : semantic ? SEMANTIC_MIN_SCORE : 0;
		const hits = [];
		entries.forEach((entry, i) => {
			let score;
			if (semantic) {
				// An exact phrase match is the strongest signal there is, so it
				// outranks any cosine score; everything else ranks by similarity.
				score = lexical[i] > 0 ? Math.max(1, semantic.get(entry.file) ?? 0) : semantic.get(entry.file) ?? 0;
			} else {
				score = lexical[i];
			}
			if (score <= 0 || score < minScore) return;
			hits.push({ ...entry, text: entry.body, score });
		});
		return hits.sort((a, b) => b.score - a.score).slice(0, limit);
	}

	/**
	 * Cosine scores from the server embedder, keyed by file name. Overridable per
	 * instance (`memory.rankFn`) for hosts that bring their own embedder. Throws on
	 * any network error or non-2xx (including 503 embeddings_unconfigured) so the
	 * caller falls back to substring matching.
	 */
	async _rank(query, entries) {
		if (typeof this.rankFn === 'function') return this.rankFn(query, entries);
		const items = entries.map((e) => ({
			id: e.file,
			text: `${e.meta.name || ''}. ${e.meta.description || ''}\n${e.body}`.trim().slice(0, RANK_TEXT_CHARS),
		}));
		const resp = await apiFetch(`${this.apiOrigin}/api/memory/rank`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			credentials: 'include',
			body: JSON.stringify({ query: query.slice(0, 1000), items: items.slice(0, RANK_MAX_ITEMS) }),
			allowAnonymous: true,
			timeoutMs: 8000,
		});
		if (!resp.ok) throw new Error(`rank failed: ${resp.status}`);
		const { results } = await resp.json();
		return new Map((results || []).map((r) => [r.id, r.score]));
	}

	_rebuildIndex() {
		const byType = { user: [], feedback: [], project: [], reference: [] };
		for (const [file, raw] of this.files) {
			const { meta } = parseFrontmatter(raw);
			const t = meta.type || 'user';
			if (!byType[t]) byType[t] = [];
			byType[t].push({ file, name: meta.name || file, description: meta.description || '' });
		}
		const lines = ['# Memory', ''];
		const headings = {
			user: '## User',
			feedback: '## Feedback',
			project: '## Project',
			reference: '## Reference',
		};
		for (const [t, items] of Object.entries(byType)) {
			if (!items.length) continue;
			lines.push(headings[t] || `## ${t}`);
			for (const it of items) lines.push(`- [${it.name}](${it.file}) — ${it.description}`);
			lines.push('');
		}
		this.indexText = lines.join('\n');
	}

	// Like _rebuildIndex but uses filename as link text and ipfs://cid as href.
	_rebuildEncryptedIndex(cids) {
		const byType = { user: [], feedback: [], project: [], reference: [] };
		for (const [file, raw] of this.files) {
			const { meta } = parseFrontmatter(raw);
			const t = meta.type || 'user';
			if (!byType[t]) byType[t] = [];
			byType[t].push({ file, description: meta.description || '', cid: cids[file] });
		}
		const lines = ['# Memory', ''];
		const headings = {
			user: '## User',
			feedback: '## Feedback',
			project: '## Project',
			reference: '## Reference',
		};
		for (const [t, items] of Object.entries(byType)) {
			if (!items.length) continue;
			lines.push(headings[t] || `## ${t}`);
			for (const it of items) {
				const href = it.cid ? `ipfs://${it.cid}` : it.file;
				lines.push(`- [${it.file}](${href}) — ${it.description}`);
			}
			lines.push('');
		}
		this.indexText = lines.join('\n');
	}

	_persist() {
		// Custom backend owns persistence — fire-and-forget so write()/note()
		// stay synchronous, matching local/remote semantics.
		if (this._backend?.persist) {
			try {
				Promise.resolve(this._backend.persist(this)).catch((e) =>
					log.warn('[memory] backend persist failed', e),
				);
			} catch (e) {
				log.warn('[memory] backend persist failed', e);
			}
			return;
		}
		if (this.mode !== 'local' || !this.namespace) return;
		const key = `agent:${this.namespace}:memory`;
		const data = {
			index: { text: this.indexText },
			files: Object.fromEntries(this.files),
			timeline: this.timeline.slice(-200), // persist only recent timeline
		};
		try {
			localStorage.setItem(key, JSON.stringify(data));
		} catch (e) {
			log.warn('[memory] persist failed', e);
		}
	}

	// Fire-and-forget upsert of one file to /api/agent-memory.
	// Backend validates type ∈ {user, feedback, project, reference}; falls back to 'project'.
	async _remoteUpsert(file, type, raw) {
		if (!this.namespace) return;
		const validTypes = ['user', 'feedback', 'project', 'reference'];
		const memType = validTypes.includes(type) ? type : 'project';
		const entry = {
			type: memType,
			content: raw,
			context: { filename: file },
		};
		const existingId = this._remoteIds.get(file);
		if (existingId) entry.id = existingId;
		try {
			// allowAnonymous: this background sync swallows failures silently; a 401
			// must stay a silent no-op, not a login redirect.
			const resp = await apiFetch(`${this.apiOrigin}/api/agent-memory`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				credentials: 'include',
				body: JSON.stringify({ agentId: this.namespace, entry }),
				allowAnonymous: true,
			});
			if (!resp.ok) return;
			const { entry: saved } = await resp.json();
			if (saved?.id) this._remoteIds.set(file, saved.id);
		} catch {
			// network unavailable — in-memory state is the fallback
		}
	}

	// Encrypt all files and pin to IPFS. Returns { cids, memoryCid }.
	// For local mode, falls back to synchronous _persist(). Noop for other modes.
	async save() {
		// Custom backend: await its persist so callers can rely on durability.
		if (this._backend?.persist) {
			await this._backend.persist(this);
			this._dirty = false;
			return;
		}
		if (this.mode === 'local') {
			this._persist();
			return;
		}
		if (this.mode === 'remote') {
			for (const [file, raw] of this.files) {
				const { meta } = parseFrontmatter(raw);
				await this._remoteUpsert(file, meta.type, raw);
			}
			this._dirty = false;
			return;
		}
		if (this.mode !== 'encrypted-ipfs') return;
		if (!this.cryptoKey) throw new Error('No cryptoKey — derive key before calling save()');
		if (!this.namespace) throw new Error('namespace required for encrypted-ipfs save');

		// The pin service sees the name it is given, and a key can say what a memory
		// is about, so files go out numbered. The encrypted index maps keys to CIDs.
		const cids = {};
		for (const [file, content] of this.files) {
			const filename = `memory-${Object.keys(cids).length + 1}.md`;
			const data = await sealText(content, this.cryptoKey);
			const resp = await fetch(`${this.apiOrigin}/api/agents/${this.namespace}/memory/pin`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				credentials: 'include',
				body: JSON.stringify({ filename, data }),
			});
			if (!resp.ok) throw new Error(`Failed to pin ${file}: ${resp.status}`);
			const result = await resp.json();
			cids[file] = result.cid;
		}

		this._rebuildEncryptedIndex(cids);

		// Pin the updated MEMORY.md index, encrypted too: it names and describes every memory.
		const indexData = await sealText(this.indexText, this.cryptoKey);
		const indexResp = await fetch(`${this.apiOrigin}/api/agents/${this.namespace}/memory/pin`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			credentials: 'include',
			body: JSON.stringify({ filename: 'MEMORY.md', data: indexData }),
		});
		if (!indexResp.ok) throw new Error(`Failed to pin MEMORY.md: ${indexResp.status}`);
		const { cid: memoryCid } = await indexResp.json();

		this._dirty = false;
		return { cids, memoryCid };
	}

	/**
	 * The index as the LLM sees it. MEMORY.md is injected in full regardless of
	 * the token budget, so an index that grows without bound is the one part of
	 * the block that can crowd out everything else. specs/MEMORY_SPEC.md caps it
	 * at 200 lines; enforce that here, at injection time, so an oversized index
	 * on disk still yields a bounded prompt.
	 * @returns {string}
	 */
	_indexForContext() {
		const lines = this.indexText.split('\n');
		if (lines.length <= INDEX_CONTEXT_MAX_LINES) return this.indexText;
		const dropped = lines.length - INDEX_CONTEXT_MAX_LINES;
		return [
			...lines.slice(0, INDEX_CONTEXT_MAX_LINES),
			`_(${dropped} more index ${dropped === 1 ? 'line' : 'lines'} truncated; keep MEMORY.md under ${INDEX_CONTEXT_MAX_LINES} lines)_`,
		].join('\n');
	}

	// Budget-aware context serialization for LLM injection
	contextBlock({ maxTokens = 8192 } = {}) {
		// Rough token estimate: 4 chars/token
		const budget = maxTokens * 4;
		const parts = ['# Agent Memory', '', this._indexForContext()];
		let used = parts.join('\n').length;
		// Include top-matching file bodies until budget exhausted
		for (const [file, raw] of this.files) {
			if (used + raw.length > budget) break;
			parts.push('', `## ${file}`, raw);
			used += raw.length;
		}
		if (this.timeline.length) {
			const recent = this.timeline.slice(-20);
			const tl = recent.map((e) => JSON.stringify(e)).join('\n');
			if (used + tl.length < budget) {
				parts.push('', '## Recent timeline', '```', tl, '```');
			}
		}
		return parts.join('\n');
	}

	/**
	 * Canonical serializable snapshot — the `memory/0.1` contract. Synchronous
	 * and JSON-safe, so embedded widgets can persist it to sessionStorage or
	 * postMessage it across reloads, then rehydrate with Memory.fromSnapshot.
	 *
	 * @returns {{version, mode, namespace, index, files, timeline}}
	 */
	snapshot() {
		return {
			version: 'memory/0.1',
			mode: this.mode,
			namespace: this.namespace,
			index: this.indexText,
			files: Object.fromEntries(this.files),
			timeline: this.timeline,
		};
	}

	/**
	 * Rehydrate a Memory from a snapshot() blob. `mode`/`namespace` overrides
	 * win over the snapshot's own values (e.g. restoring into a fresh agent id).
	 *
	 * @param {ReturnType<Memory['snapshot']>} snapshot
	 * @param {{mode?: string, namespace?: string}} [overrides]
	 * @returns {Memory}
	 */
	static fromSnapshot(snapshot = {}, { mode, namespace } = {}) {
		const mem = new Memory({
			mode: mode || snapshot.mode || 'local',
			namespace: namespace || snapshot.namespace,
			index: snapshot.index || '',
			files: snapshot.files || {},
			timeline: snapshot.timeline || [],
		});
		if (!mem.indexText && mem.files.size) mem._rebuildIndex();
		return mem;
	}

	// Async alias for snapshot() — retained for back-compat with the
	// export()/import() pair documented in MEMORY_SPEC.md.
	async export() {
		return this.snapshot();
	}

	async import(blob, { strategy = 'merge' } = {}) {
		if (strategy === 'replace') {
			this.files = new Map(Object.entries(blob.files || {}));
			this.timeline = blob.timeline || [];
		} else {
			for (const [k, v] of Object.entries(blob.files || {})) {
				if (!this.files.has(k)) this.files.set(k, v);
			}
			this.timeline = [...this.timeline, ...(blob.timeline || [])].slice(-1000);
		}
		this._rebuildIndex();
		this._persist();
	}
}
