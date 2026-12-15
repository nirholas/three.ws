// Pure helpers for scripts/forge-clip.mjs: argument parsing, output formats,
// the ffmpeg command line, and resolving a Forge job or generation to a GLB.
// Nothing here launches a browser or touches the disk, so it is unit tested
// in tests/forge-clip.test.js.

export const FORMATS = Object.freeze({
	square: { width: 1080, height: 1080 },
	portrait: { width: 1080, height: 1920 },
	landscape: { width: 1920, height: 1080 },
});

export const DEFAULTS = Object.freeze({
	seconds: 6,
	fps: 30,
	bg: '#0b0e14',
	format: 'square',
	origin: 'https://three.ws',
	pollMs: 4000,
	timeoutMs: 15 * 60 * 1000,
});

const HEX = /^#[0-9a-f]{6}$/i;

/** Parses argv into options; throws an Error whose message is the fix. */
export function parseArgs(argv) {
	const raw = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
		if (!m) throw new Error(`Unexpected argument "${a}". Run with --help.`);
		const [, key, inline] = m;
		if (['help', 'frames-only'].includes(key)) raw[key] = true;
		else {
			const v = inline ?? argv[++i];
			if (v == null || v.startsWith('--')) throw new Error(`--${key} needs a value.`);
			raw[key] = v;
		}
	}
	if (raw.help) return { help: true };

	const sources = ['glb', 'job', 'prompt', 'image-url'].filter((k) => raw[k] != null);
	if (sources.length !== 1) throw new Error('Give exactly one of --glb <file|url>, --job <forge job id>, --prompt "<text>" or --image-url <public url>.');

	const formats = String(raw.format || DEFAULTS.format)
		.split(',')
		.map((f) => f.trim())
		.flatMap((f) => (f === 'all' ? Object.keys(FORMATS) : [f]));
	for (const f of formats) if (!FORMATS[f]) throw new Error(`Unknown --format "${f}". Use square, portrait, landscape or all.`);

	const seconds = Number(raw.seconds ?? DEFAULTS.seconds);
	if (!(seconds >= 1 && seconds <= 60)) throw new Error('--seconds must be between 1 and 60.');
	const fps = Number(raw.fps ?? DEFAULTS.fps);
	if (![24, 25, 30, 60].includes(fps)) throw new Error('--fps must be 24, 25, 30 or 60.');
	const bg = raw.bg ?? DEFAULTS.bg;
	if (!HEX.test(bg)) throw new Error('--bg must be a colour like #0b0e14.');
	const caption = raw.caption == null ? '' : String(raw.caption).slice(0, 80);

	return {
		source: { kind: sources[0], value: raw[sources[0]] },
		formats: [...new Set(formats)],
		seconds,
		fps,
		bg,
		caption,
		out: raw.out || 'marketing/forge-clips/out',
		name: raw.name || null,
		origin: (raw.origin || DEFAULTS.origin).replace(/\/+$/, ''),
		framesOnly: Boolean(raw['frames-only']),
	};
}

/** Frame count for one full turn. */
export function frameCount(seconds, fps) {
	return Math.round(seconds * fps);
}

/** Model yaw in radians for frame `i` of `n`. The last frame stops one step short of the first, so the clip loops cleanly. */
export function frameAngle(i, n) {
	return (i / n) * Math.PI * 2;
}

/** ffmpeg arguments that read PNG frames on stdin and write an H.264 MP4 every social network accepts. */
export function ffmpegArgs({ fps, out }) {
	return ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-', '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out];
}

/** A file-name stem from a source, safe on every OS. */
export function clipName(source, override) {
	const base = override || (source.kind === 'glb' ? String(source.value).split(/[\\/]/).pop().replace(/\?.*$/, '').replace(/\.glb$/i, '') : source.kind === 'job' ? `job-${source.value}` : source.kind === 'prompt' ? source.value : 'image');
	return (
		String(base)
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 60) || 'clip'
	);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Polls GET /api/forge?job=<id> until the job is done, and returns its GLB
 * URL. Polling needs no account. Throws with the job's own error on failure.
 */
export async function waitForJob(jobId, { origin = DEFAULTS.origin, fetchImpl = fetch, pollMs = DEFAULTS.pollMs, timeoutMs = DEFAULTS.timeoutMs, onStatus = () => {}, now = Date.now, wait = sleep } = {}) {
	if (!/^[A-Za-z0-9_-]{4,128}$/.test(String(jobId))) throw new Error(`"${jobId}" does not look like a Forge job id.`);
	const deadline = now() + timeoutMs;
	for (;;) {
		const res = await fetchImpl(`${origin}/api/forge?job=${encodeURIComponent(jobId)}`, { headers: { accept: 'application/json' } });
		const body = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(`Forge answered ${res.status} for job ${jobId}: ${body.message || body.error || 'no detail'}`);
		onStatus(body.status);
		if (body.status === 'done') {
			if (!body.glb_url) throw new Error(`Job ${jobId} finished without a glb_url.`);
			return body.glb_url;
		}
		if (body.status === 'failed') throw new Error(`Job ${jobId} failed: ${body.message || body.error || 'no reason given'}`);
		if (now() > deadline) throw new Error(`Job ${jobId} was still "${body.status}" after ${Math.round(timeoutMs / 60000)} minutes.`);
		await wait(pollMs);
	}
}

/**
 * Starts a generation (POST /api/forge, which needs an API key) and returns
 * the GLB URL, polling when the lane answers with a job id.
 */
export async function generate(source, { origin = DEFAULTS.origin, apiKey, fetchImpl = fetch, ...pollOpts } = {}) {
	if (!apiKey) throw new Error('Making a model needs a three.ws API key in THREEWS_API_KEY (create one at https://three.ws/dashboard/api-keys). Polling an existing job with --job does not.');
	if (source.kind === 'image-url' && !/^https:\/\//i.test(source.value)) throw new Error('--image-url must be a public https URL.');
	const body = source.kind === 'prompt' ? { prompt: source.value, tier: 'draft' } : { image_urls: [source.value], tier: 'standard' };
	const res = await fetchImpl(`${origin}/api/forge`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}`, accept: 'application/json' },
		body: JSON.stringify(body),
	});
	const out = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(`Forge answered ${res.status}: ${out.message || out.error || 'no detail'}`);
	if (out.status === 'done' && out.glb_url) return out.glb_url;
	if (out.job_id) return waitForJob(out.job_id, { origin, fetchImpl, ...pollOpts });
	throw new Error('Forge answered without a glb_url or a job_id.');
}
