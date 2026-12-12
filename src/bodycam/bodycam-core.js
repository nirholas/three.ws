// src/bodycam/bodycam-core.js: the pure half of the three.ws bodycam.
//
// Everything that decides what a bodycam recording says about itself lives
// here, free of DOM and WebGL, so it is unit-tested rather than trusted to a
// render loop:
//   • the HUD text burned into every frame (unit, UTC time, elapsed, location)
//   • the recorder container/codec choice
//   • the evidence hash chain that commits to every byte of the file, and the
//     verifier that recomputes it from a file + manifest
//
// The hash chain is what makes a clip checkable. MediaRecorder hands us the file
// as a sequence of chunks (one per second). Each chunk is SHA-256'd and folded
// into a running link:
//
//   genesis = sha256(canonical(header))
//   link_i  = sha256(link_{i-1} bytes ‖ sha256(chunk_i) bytes)
//   head    = link_n (genesis for an empty recording)
//
// The chunks concatenated in order ARE the file, so anyone holding the file and
// the manifest can slice it by the recorded byte sizes, rehash, and arrive at
// the same head. Change one byte anywhere and the head moves. The recorder also
// sends intermediate heads to /api/bodycam/anchor while it records, so the
// server's receipt proves the footage existed no later than the receipt time.

export const MANIFEST_FORMAT = 'three.ws/bodycam-manifest@1';
export const BODYCAM_MAX_SECONDS = 30 * 60;
export const BODYCAM_TIMESLICE_MS = 1000;
export const BODYCAM_FPS = 30;
export const BODYCAM_VIDEO_BITRATE = 5_000_000; // 5 Mbps: clean 1080p over long takes
export const BODYCAM_MAX_WIDTH = 1920;
export const ANCHOR_INTERVAL_MS = 15_000;

const HEX_RE = /^[0-9a-f]{64}$/;

// ── HUD text ────────────────────────────────────────────────────────────────

function pad(n, width = 2) {
	return String(Math.trunc(Math.abs(n))).padStart(width, '0');
}

/** `2026-12-11 20:41:07 UTC`, always UTC so footage from any timezone lines up. */
export function formatHudTimestamp(date) {
	const d = date instanceof Date ? date : new Date(date);
	return (
		`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
		`${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`
	);
}

/** Elapsed recording time as `HH:MM:SS`. Negative or non-finite input reads 00:00:00. */
export function formatElapsed(ms) {
	const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

// FNV-1a, 32-bit. A stable short number for a unit badge, not a security hash.
function fnv1a(str) {
	let h = 0x811c9dc5;
	for (let i = 0; i < str.length; i++) {
		h ^= str.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h >>> 0;
}

/**
 * The unit designation stamped on the footage: `TWS-<NAME>-<4 digits>`. The
 * digits come from the full name, so two people who both shorten to the same
 * eight letters still carry different badges.
 */
export function unitIdFor(name) {
	const raw = String(name ?? '').trim();
	const clean = raw
		.normalize('NFKD')
		.replace(/[^A-Za-z0-9]/g, '')
		.toUpperCase()
		.slice(0, 8);
	const tag = clean || 'GUEST';
	const num = String(fnv1a(raw.toLowerCase() || 'guest') % 10000).padStart(4, '0');
	return `TWS-${tag}-${num}`;
}

/** World position as a signed, fixed-width grid reference: `+012.4 / -003.1`. */
export function formatGrid(x, z) {
	const f = (v) => {
		const n = Number.isFinite(v) ? v : 0;
		const sign = n < 0 ? '-' : '+';
		const [int, frac] = Math.abs(n).toFixed(1).split('.');
		return `${sign}${int.padStart(3, '0')}.${frac}`;
	};
	return `${f(x)} / ${f(z)}`;
}

/**
 * The four corners of the HUD as plain text lines.
 * @param {{ unit:string, now:Date|number, elapsedMs:number, location:string,
 *   grid?:string|null, audio:boolean, recording:boolean, maxMs?:number,
 *   overrides?:{ topRight?:string[], bottomRight?:string[] } }} info
 */
export function hudLines(info) {
	const remainingMs = Math.max(0, (info.maxMs ?? BODYCAM_MAX_SECONDS * 1000) - (info.elapsedMs || 0));
	const topLeft = [info.recording ? `● REC  ${formatElapsed(info.elapsedMs)}` : '○ STANDBY', info.unit];
	const topRight = [formatHudTimestamp(info.now), info.audio ? 'AUDIO ON' : 'AUDIO OFF'];
	const bottomLeft = [String(info.location || '').slice(0, 48)];
	if (info.grid) bottomLeft.push(`GRID ${info.grid}`);
	const bottomRight = ['THREE.WS BODYCAM', info.recording ? `${formatElapsed(remainingMs)} LEFT` : 'READY'];
	// A replayed agent tape has no time limit or microphone: its viewer swaps
	// those corners for the frame counter and the seal status.
	const o = info.overrides || {};
	return {
		topLeft,
		topRight: o.topRight || topRight,
		bottomLeft,
		bottomRight: o.bottomRight || bottomRight,
	};
}

/**
 * Burn the HUD into a 2D canvas context. Monospace, high-contrast, shadowed so
 * it reads over bright sky and dark interiors alike, sized off the frame width
 * so a 720p and a 4K recording look the same.
 */
export function drawBodycamHud(ctx, w, h, lines, { blinkOn = true } = {}) {
	const fs = Math.max(12, Math.round(w * 0.0175));
	const lh = Math.round(fs * 1.3);
	const m = Math.round(fs * 1.1);
	ctx.save();
	ctx.font = `700 ${fs}px ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace`;
	ctx.textBaseline = 'top';
	ctx.shadowColor = 'rgba(0,0,0,0.85)';
	ctx.shadowBlur = Math.round(fs * 0.35);
	ctx.shadowOffsetX = 1;
	ctx.shadowOffsetY = 1;

	const draw = (text, x, y, align, color = 'rgba(255,255,255,0.94)') => {
		ctx.textAlign = align;
		ctx.fillStyle = color;
		ctx.fillText(text, x, y);
	};

	lines.topLeft.forEach((t, i) => {
		const isRec = i === 0 && t.startsWith('●');
		if (isRec && !blinkOn) {
			draw(t.replace('●', ' '), m, m + i * lh, 'left', '#ff4d4d');
		} else {
			draw(t, m, m + i * lh, 'left', isRec ? '#ff4d4d' : undefined);
		}
	});
	lines.topRight.forEach((t, i) => draw(t, w - m, m + i * lh, 'right'));
	const bl = lines.bottomLeft;
	bl.forEach((t, i) => draw(t, m, h - m - (bl.length - i) * lh, 'left'));
	const br = lines.bottomRight;
	br.forEach((t, i) => draw(t, w - m, h - m - (br.length - i) * lh, 'right'));

	// Corner brackets: the viewfinder frame.
	ctx.shadowBlur = 0;
	ctx.strokeStyle = 'rgba(255,255,255,0.55)';
	ctx.lineWidth = Math.max(1.5, w * 0.0018);
	const b = Math.round(w * 0.035);
	const inset = Math.round(m * 0.45);
	const corners = [
		[inset, inset, 1, 1],
		[w - inset, inset, -1, 1],
		[inset, h - inset, 1, -1],
		[w - inset, h - inset, -1, -1],
	];
	for (const [x, y, sx, sy] of corners) {
		ctx.beginPath();
		ctx.moveTo(x, y + sy * b);
		ctx.lineTo(x, y);
		ctx.lineTo(x + sx * b, y);
		ctx.stroke();
	}
	ctx.restore();
}

/** Fit a source size under the recording width cap, keeping even dimensions for H.264. */
export function fitRecordingSize(srcW, srcH, maxW = BODYCAM_MAX_WIDTH) {
	const w0 = Math.max(2, Math.round(srcW || 0));
	const h0 = Math.max(2, Math.round(srcH || 0));
	const scale = w0 > maxW ? maxW / w0 : 1;
	const even = (n) => Math.max(2, Math.round(n / 2) * 2);
	return { width: even(w0 * scale), height: even(h0 * scale) };
}

// ── Recorder format ─────────────────────────────────────────────────────────

/**
 * First container the browser can record, MP4 first (plays everywhere), audio
 * codecs named explicitly so a recording with a mic track keeps its audio.
 * Bodycam footage is never transmuxed afterwards: re-encoding would change the
 * bytes the hash chain commits to.
 */
export function pickBodycamMime(MR = globalThis.MediaRecorder, { audio = false } = {}) {
	if (typeof MR === 'undefined' || !MR || typeof MR.isTypeSupported !== 'function') return null;
	const withAudio = [
		'video/mp4;codecs=avc1.42E01F,mp4a.40.2',
		'video/mp4;codecs=avc1,mp4a.40.2',
		'video/webm;codecs=vp9,opus',
		'video/webm;codecs=vp8,opus',
	];
	const videoOnly = ['video/mp4;codecs=avc1.42E01F', 'video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8'];
	const candidates = [...(audio ? withAudio : videoOnly), 'video/mp4', 'video/webm'];
	for (const t of candidates) {
		try {
			if (MR.isTypeSupported(t)) return t;
		} catch {
			/* a browser that throws on a codec string simply does not support it */
		}
	}
	return '';
}

export function extensionForMime(mime) {
	return String(mime || '').includes('mp4') ? 'mp4' : 'webm';
}

// ── Hashing ─────────────────────────────────────────────────────────────────

function subtle() {
	const s = globalThis.crypto?.subtle;
	if (!s) throw new Error('Web Crypto is unavailable (a bodycam needs a secure https context)');
	return s;
}

export function bytesToHex(buf) {
	const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
	let out = '';
	for (let i = 0; i < u8.length; i++) out += u8[i].toString(16).padStart(2, '0');
	return out;
}

export function hexToBytes(hex) {
	if (!HEX_RE.test(hex)) throw new Error(`not a sha-256 hex digest: ${String(hex).slice(0, 16)}…`);
	const out = new Uint8Array(32);
	for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	return out;
}

export async function sha256Hex(data) {
	const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
	return bytesToHex(await subtle().digest('SHA-256', bytes));
}

/** Deterministic JSON: keys sorted recursively, so a header always hashes the same. */
export function canonicalJson(value) {
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
	if (value && typeof value === 'object') {
		return `{${Object.keys(value)
			.sort()
			.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
			.join(',')}}`;
	}
	return JSON.stringify(value === undefined ? null : value);
}

/** The header fields the genesis link commits to. Anything else is advisory. */
export function manifestHeader(h) {
	return {
		format: MANIFEST_FORMAT,
		recordingId: String(h.recordingId),
		unit: String(h.unit),
		source: h.source === 'site' ? 'site' : 'world',
		location: String(h.location ?? ''),
		startedAt: String(h.startedAt),
		mime: String(h.mime ?? ''),
		width: Number(h.width) || 0,
		height: Number(h.height) || 0,
		fps: Number(h.fps) || 0,
		audio: !!h.audio,
	};
}

export async function chainLink(prevHex, chunkHex) {
	const buf = new Uint8Array(64);
	buf.set(hexToBytes(prevHex), 0);
	buf.set(hexToBytes(chunkHex), 32);
	return sha256Hex(buf);
}

/**
 * Incremental chain builder. `add()` calls are serialised internally, so the
 * recorder can fire one per `dataavailable` without awaiting each.
 */
export function createHashChain(header) {
	const fixedHeader = manifestHeader(header);
	const chunks = [];
	let head = null;
	let queue = sha256Hex(canonicalJson(fixedHeader)).then((g) => {
		head = g;
		return g;
	});
	const genesis = queue;

	return {
		header: fixedHeader,
		genesis,
		/** Fold one chunk in; resolves to the new head. */
		add(bytes) {
			queue = queue.then(async () => {
				const digest = await sha256Hex(bytes);
				head = await chainLink(head, digest);
				chunks.push({ bytes: bytes.byteLength, sha256: digest });
				return head;
			});
			return queue;
		},
		/** Resolves once every queued chunk is folded in. */
		async settle() {
			await queue;
			return { head, chunks: chunks.slice() };
		},
		get length() {
			return chunks.length;
		},
	};
}

/**
 * Recompute a manifest's chain from the file itself.
 * @param {Blob|Uint8Array} file the recorded video
 * @param {object} manifest the JSON the recorder saved beside it
 * @returns {Promise<{ ok:boolean, reason?:string, head?:string, badChunk?:number, prefixHeads?:string[] }>}
 */
export async function verifyRecording(file, manifest) {
	if (!manifest || manifest.format !== MANIFEST_FORMAT) {
		return { ok: false, reason: 'not a three.ws bodycam manifest' };
	}
	const chunks = Array.isArray(manifest.chunks) ? manifest.chunks : [];
	const size = file instanceof Uint8Array ? file.byteLength : file.size;
	const declared = chunks.reduce((n, c) => n + (Number(c.bytes) || 0), 0);
	if (declared !== size) {
		return { ok: false, reason: `file is ${size} bytes but the manifest accounts for ${declared}` };
	}
	let head = await sha256Hex(canonicalJson(manifestHeader(manifest.header || {})));
	if (manifest.genesis && manifest.genesis !== head) {
		return { ok: false, reason: 'the manifest header was edited after recording' };
	}
	// prefixHeads[n] is the chain head after the first n chunks, so a server
	// receipt for an intermediate head can be matched to the footage it covers.
	const prefixHeads = [head];
	let offset = 0;
	for (let i = 0; i < chunks.length; i++) {
		const end = offset + Number(chunks[i].bytes);
		const part = file instanceof Uint8Array
			? file.subarray(offset, end)
			: new Uint8Array(await file.slice(offset, end).arrayBuffer());
		const digest = await sha256Hex(part);
		if (digest !== chunks[i].sha256) {
			return { ok: false, reason: `bytes ${offset}–${end} do not match the recording`, badChunk: i };
		}
		head = await chainLink(head, digest);
		prefixHeads.push(head);
		offset = end;
	}
	if (head !== manifest.chainHead) {
		return { ok: false, reason: 'the chunk list was reordered or edited', head };
	}
	return { ok: true, head, prefixHeads };
}

/** Build the final manifest object the recorder saves beside the video. */
export function buildManifest({ header, genesis, chain, endedAt, durationMs, anchors = [] }) {
	return {
		format: MANIFEST_FORMAT,
		header: manifestHeader(header),
		genesis,
		chainHead: chain.head,
		chunks: chain.chunks,
		endedAt: String(endedAt),
		durationMs: Math.max(0, Math.round(durationMs || 0)),
		bytes: chain.chunks.reduce((n, c) => n + c.bytes, 0),
		anchors,
	};
}

/** A short, url-safe recording id (time-ordered prefix + randomness). */
export function newRecordingId(now = Date.now(), rand = globalThis.crypto) {
	const r = new Uint8Array(6);
	rand.getRandomValues(r);
	return `bc_${now.toString(36)}${bytesToHex(r)}`;
}

export function isRecordingId(s) {
	return typeof s === 'string' && /^bc_[0-9a-z]{6,12}[0-9a-f]{12}$/.test(s);
}

export function isSha256Hex(s) {
	return typeof s === 'string' && HEX_RE.test(s);
}

/**
 * Match server receipts to a verified recording. A receipt counts only when its
 * head equals the recomputed head after exactly that many chunks: then the
 * server saw those seconds of footage no later than `receivedAt`.
 * @param {string[]} prefixHeads from verifyRecording
 * @param {{ head:string, chunks:number, receivedAt:string, final?:boolean }[]} receipts from the server
 */
export function matchReceipts(prefixHeads, receipts, durationMs = 0) {
	const total = prefixHeads.length - 1;
	const out = [];
	for (const r of receipts || []) {
		const n = Number(r.chunks);
		if (!Number.isInteger(n) || n < 0 || n > total) continue;
		if (prefixHeads[n] !== r.head) continue;
		out.push({
			head: r.head,
			chunks: n,
			receivedAt: r.receivedAt,
			final: !!r.final,
			coversAll: n === total,
			coveredMs: total ? Math.round((durationMs * n) / total) : 0,
		});
	}
	out.sort((a, b) => a.chunks - b.chunks);
	return out;
}
