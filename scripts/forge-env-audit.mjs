#!/usr/bin/env node
// Which environment variables Forge needs for full free, paid and LLM capacity,
// whether each is set, and what live health says about the provider behind it.
//
//   npm run forge:env-audit                                   audit this process's env
//   npm run forge:env-audit -- --env-file /opt/three-ws/app.env
//                                                             audit the production env file
//                                                             (run on the server, with sudo)
//   npm run forge:env-audit -- --health                       add live provider health from
//                                                             https://three.ws/api/forge?health=1
//   npm run forge:env-audit -- --health-url <url>             health from another server
//   npm run forge:env-audit -- --offline                      skip the Replicate account check
//   npm run forge:env-audit -- --json                         machine-readable output
//   npm run forge:env-audit -- --check                        exit 1 when no free 3D lane or
//                                                             no LLM provider is configured
//
// When REPLICATE_API_TOKEN is set in the audited env, the audit also asks
// Replicate whose account it is and whether that account can start a run. Both
// questions are read-only and unbilled, and nothing is written to the shared
// lane state. The answer shows whether a top-up went to the account production
// uses: only its username and type are printed, never the token.
//
// It never prints a value, a prefix, a length or a hash of one: only "set" or
// "unset". The health columns come from the public health endpoint, which
// carries no secrets either.
//
// Production runs on the Oracle server behind the Cloudflare Tunnel
// (docs/ops/oracle-production.md); its env is /opt/three-ws/app.env.
//
// The 3D lane rows are read from BACKENDS in api/_lib/forge-tiers.js, the same
// table the router uses, so a lane added there appears here without an edit.
// The editing-worker rows are read the same way, from FORGE_TOOLS in
// api/_lib/forge-tool-availability.js. When any of them is missing, the audit
// prints the one server command that brings them all online.
//
// Exit codes: 0 audited, 1 --check found no free 3D lane or no LLM provider,
// 2 the env file or the health endpoint could not be read.

import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_HEALTH_URL = 'https://three.ws/api/forge?health=1';

// ── Env source ───────────────────────────────────────────────────────────────

/** Parse a dotenv-style file into { NAME: value }. Values stay in memory only. */
export function parseEnvFile(text) {
	const out = {};
	for (const raw of String(text || '').split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line.startsWith('#')) continue;
		const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
		if (!m) continue;
		let value = m[2];
		const quoted = value.match(/^(['"])([\s\S]*)\1$/);
		if (quoted) value = quoted[2];
		else value = value.replace(/\s+#.*$/, '');
		out[m[1]] = value;
	}
	return out;
}

/** Set means present and not blank or an empty quoted pair. */
export function isSet(source, name) {
	const v = source?.[name];
	if (typeof v !== 'string') return false;
	const t = v.trim();
	return t !== '' && t !== '""' && t !== "''";
}

// ── What Forge needs ─────────────────────────────────────────────────────────
// need: 'core' (Forge cannot run as designed without it), 'capacity' (another
// lane or rung, so one outage is not an outage), 'optional'.
// health: where the live verdict for this var lives in the health payload.

const LLM_ROWS = [
	['OPENROUTER_API_KEY', 'capacity', 'OpenRouter: paid rung (and the :free variants the chain leads with)', 'openrouter'],
	['OPENROUTER_FALLBACK_KEYS', 'optional', 'More OpenRouter keys, comma separated: separate free quota pools', null],
	['OPENAI_API_KEY', 'capacity', 'OpenAI: paid backstop at the tail of the chain', 'openai'],
	['ANTHROPIC_API_KEY', 'capacity', 'Anthropic: paid backstop', 'anthropic'],
	['GROQ_API_KEY', 'capacity', 'Groq: free rung that leads the chain', 'groq'],
	['CEREBRAS_API_KEY', 'capacity', 'Cerebras: free rung', 'cerebras'],
	['NVIDIA_API_KEY', 'capacity', 'NVIDIA NIM: free chat rung (also the free 3D lane, below)', 'nvidia'],
	['GEMINI_API_KEY', 'optional', 'Google AI Studio Gemini: free rung', 'gemini'],
	['SAMBANOVA_API_KEY', 'optional', 'SambaNova: free rung', 'sambanova'],
	['MISTRAL_API_KEY', 'optional', 'Mistral: free rung', 'mistral'],
	['ZAI_API_KEY', 'optional', 'Z.ai: free rung', 'zai'],
	['KILO_API_KEY', 'optional', 'Kilo: free rung', 'kilo'],
	['CLOUDFLARE_AI_API_TOKEN', 'optional', 'Cloudflare Workers AI rung (needs CLOUDFLARE_ACCOUNT_ID too)', 'cloudflare'],
	['CLOUDFLARE_ACCOUNT_ID', 'optional', 'Cloudflare account for the Workers AI rung', null],
	['GOOGLE_CLOUD_PROJECT', 'optional', 'Vertex Gemini rung: the project (needs a GCP credential too)', 'vertex-gemini'],
	['GCP_SERVICE_ACCOUNT_JSON', 'optional', 'GCP credential for Vertex (chat rung and Imagen reference images)', 'vertex-gemini'],
	['XAI_INTERNAL_KEY', 'optional', 'xAI Grok rung on the API server; open only inside admin requests (owner rule 2026-12-19)', 'xai'],
	['XAI_API_KEY', 'optional', 'xAI key name for scripts; the API server ignores it until the owner opens Grok to users', null],
	['GROK_API_KEY', 'optional', 'Same as XAI_API_KEY (older name)', null],
];

const REFERENCE_ROWS = [
	['NVIDIA_API_KEY', 'capacity', 'NIM FLUX: free rung that paints the reference image for a text prompt', 'image:nim'],
	['REPLICATE_API_TOKEN', 'capacity', 'Replicate FLUX: paid reference-image rung', 'image:replicate'],
	['GOOGLE_CLOUD_PROJECT', 'optional', 'Vertex Imagen reference-image rung (needs GCP_SERVICE_ACCOUNT_JSON)', 'image:vertex'],
	['POLLINATIONS_API_KEY', 'optional', 'Pollinations: reference images and a paid 3D lane', 'image:pollinations'],
];

const SHARED_ROWS = [
	['UPSTASH_REDIS_REST_URL', 'core', 'Shared store for lane cooldowns, breakers and the limiter (local Valkey via redis-http on Oracle)', 'state:limiter'],
	['UPSTASH_REDIS_REST_TOKEN', 'core', 'Token for that store', 'state:limiter'],
	['S3_ENDPOINT', 'core', 'Object storage (R2) endpoint: reference images and finished models', null],
	['S3_BUCKET', 'core', 'Object storage bucket', null],
	['S3_ACCESS_KEY_ID', 'core', 'Object storage key id', null],
	['S3_SECRET_ACCESS_KEY', 'core', 'Object storage secret', null],
	['S3_PUBLIC_DOMAIN', 'core', 'Public domain models are served from', null],
	['JWT_SECRET', 'core', 'Signs job handles and the territory relay', null],
	['GEO_EDGE', 'core', '"cloudflare" behind the tunnel, so the territory rule reads cf-ipcountry', null],
];

/** The 3D lane rows, from the router's own table: one row per variable per cost class. */
export function laneRows(BACKENDS) {
	const order = ['free', 'paid', 'house key'];
	const byKey = new Map();
	for (const b of Object.values(BACKENDS)) {
		if (b.byok && !b.houseKeyEnv) continue;
		const cost = b.byok ? 'house key' : b.free ? 'free' : 'paid';
		for (const name of (b.byok ? [b.houseKeyEnv] : b.requiresEnv) || []) {
			const key = `${cost}|${name}`;
			const row = byKey.get(key) || { cost, name, lanes: [] };
			row.lanes.push(b);
			byKey.set(key, row);
		}
	}
	return [...byKey.values()]
		.sort((a, b) => order.indexOf(a.cost) - order.indexOf(b.cost))
		.map(({ cost, name, lanes }) => ({
			group: `3D lanes (${cost})`,
			name,
			// The two hosted free lanes are the ones production serves from today.
			need: lanes.some((b) => b.id === 'huggingface' || b.id === 'nvidia') ? 'core' : 'capacity',
			purpose: lanes.map((b) => `${b.label} [${b.id}]`).join(', '),
			// A variable shared by several lanes reports the first lane's health.
			health: `lane:${lanes[0].id}`,
		}));
}

// What brings the CPU editing workers online. The first needs doing once ever:
// cpu-workers.sh will not connect the site to a worker whose public hostname
// does not answer, so without the tunnel routes it builds and starts them all
// and connects none.
export const WORKERS_UP_COMMAND = 'sudo bash /opt/three-ws/cpu-workers.sh up all';
export const WORKERS_SETUP_DOC = 'docs/ops/forge-editing-tools.md';

/**
 * The CPU editing workers (deploy/oracle/cpu-workers.sh): one URL and one key
 * row each. That script writes both, so neither is set by hand.
 */
export function workerRows(FORGE_TOOLS) {
	return FORGE_TOOLS.filter((t) => t.host === 'cpu' && !t.usd).flatMap((t) => {
		const url = t.altUrlEnv || t.urlEnv;
		const alt = t.altUrlEnv ? t.urlEnv : null;
		const base = { group: 'Editing workers (CPU, on the server)', need: 'capacity', tool: t.id, health: `editing:${t.id}` };
		return [
			{ ...base, name: url, alt, purpose: `${t.label} [${t.id}]: worker address` },
			{ ...base, name: url.replace(/_URL$/, '_KEY'), alt: alt ? alt.replace(/_URL$/, '_KEY') : null, purpose: `${t.label} [${t.id}]: worker key` },
		];
	});
}

function rowsFrom(group, list) {
	return list.map(([name, need, purpose, health]) => ({ group, name, need, purpose, health: health ? (health.includes(':') ? health : `llm:${health}`) : null }));
}

// ── Live health ──────────────────────────────────────────────────────────────

/** What the health payload says about one row, as { status, detail }, or null. */
export function healthFor(row, health) {
	if (!health || !row.health) return null;
	const [kind, id] = row.health.split(':');
	if (kind === 'lane') {
		const b = health.backends?.[id];
		if (!b) return null;
		const rotation = b.rotation && b.rotation !== 'in_rotation' ? `, ${b.rotation}${b.cooling_reason ? ` (${b.cooling_reason})` : ''}` : '';
		return { status: b.status, detail: `${b.message || ''}${rotation}`.trim(), http: b.http_status ?? null };
	}
	if (kind === 'llm') {
		const v = health.llm?.[id];
		if (!v) return null;
		return { status: v.status, detail: v.error || v.reason || (v.tier ? `${v.tier} rung` : ''), http: Number.parseInt(v.error, 10) || null };
	}
	if (kind === 'image') {
		const rung = (health.image_ladder || []).find((r) => r.rung === id);
		if (!rung) return null;
		return { status: rung.configured ? (rung.state === 'closed' ? 'ok' : `breaker ${rung.state}`) : 'unconfigured', detail: rung.last_failure_detail || '' };
	}
	if (kind === 'editing') {
		const tool = health.editing?.[id];
		return tool ? { status: tool.status, detail: tool.message || '' } : null;
	}
	if (kind === 'state' && id === 'limiter') {
		return health.limiter ? { status: health.limiter.status, detail: health.limiter.message || '' } : null;
	}
	return null;
}

/**
 * The owner action a row calls for, or null: set, top up, replace key, fix
 * billing. A fault live health reports wins over the local set/unset state, so
 * an audit run away from the server still names the account to top up.
 */
export function actionFor(row, set, h) {
	// Live health knows whether production has the worker; this env may be a laptop's.
	if (row.tool) return (h ? h.status === 'unconfigured' : !set) ? 'start worker' : null;
	const fault = h ? faultAction(row, h) : null;
	if (fault) return fault;
	return !set && row.need === 'core' ? 'set' : null;
}

function faultAction(row, h) {
	if (h.status === 'skipped' || h.status === 'held' || h.status === 'unconfigured' || h.status === 'byok') return null;
	const text = `${h.detail || ''}`;
	if (h.http === 402 || /out of credit|payment required|insufficient credit/i.test(text)) return 'top up';
	if (/billing_not_active|account is not active|billing details/i.test(text)) return 'fix billing';
	if (h.http === 429 && row.health?.startsWith('llm:')) return 'check quota or billing';
	if (h.http === 401 || h.http === 403 || /rejected the platform|invalid key|unauthori[sz]ed/i.test(text)) return 'replace key';
	if (/no gcp credentials/i.test(text)) return 'set a GCP credential, or deploy the credential gate';
	return null;
}

// ── Replicate account ────────────────────────────────────────────────────────

/**
 * Which Replicate account the token belongs to, and what the health probe says
 * about it: { account: { username, type } | null, account_error, probe }.
 * Null without a token. Nothing here can carry the token: only the two account
 * fields and the probe's own fixed sentences are copied out.
 */
export async function replicateCheck(source) {
	if (!isSet(source, 'REPLICATE_API_TOKEN')) return null;
	const token = source.REPLICATE_API_TOKEN.trim();
	const { probeReplicate } = await import(pathToFileURL(path.join(ROOT, 'api/_lib/forge-health.js')).href);
	const [who, probe] = await Promise.all([
		fetch('https://api.replicate.com/v1/account', { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) })
			.then(async (res) => (res.ok ? { body: await res.json() } : { error: `HTTP ${res.status}` }))
			.catch(() => ({ error: 'no answer' })),
		probeReplicate({ token, record: false }),
	]);
	const { username, type } = who.body || {};
	return {
		account: username ? { username: String(username), type: String(type ?? 'unknown') } : null,
		account_error: username ? null : who.error || 'no username in the answer',
		probe: { passed: probe.status === 'ok', status: probe.status, http_status: probe.http_status ?? null, message: probe.message },
	};
}

function printReplicate(check) {
	const { account, account_error: error, probe } = check;
	console.log('\nReplicate account behind REPLICATE_API_TOKEN');
	console.log(account ? `  username ${account.username}, type ${account.type}` : `  unknown (${error})`);
	console.log(`  probe    ${probe.passed ? 'passed' : `NOT passed (${probe.status}${probe.http_status ? `, HTTP ${probe.http_status}` : ''})`}: ${probe.message}`);
	if (probe.http_status === 402) {
		console.log(`  -> add credit to ${account ? `the account "${account.username}"` : 'this account'}, or set the token of the account that has it`);
	} else if (probe.http_status === 401 || probe.http_status === 403) {
		console.log('  -> replace the token');
	}
}

// ── Audit ────────────────────────────────────────────────────────────────────

export function buildAudit({ source, BACKENDS, FORGE_TOOLS = [], health = null }) {
	const rows = [
		...laneRows(BACKENDS),
		...rowsFrom('Reference image (text prompts)', REFERENCE_ROWS),
		...rowsFrom('LLM chain (prompt direction)', LLM_ROWS),
		...rowsFrom('Shared state and storage', SHARED_ROWS),
		...workerRows(FORGE_TOOLS),
	].map((row) => {
		const set = isSet(source, row.name) || Boolean(row.alt && isSet(source, row.alt));
		const h = healthFor(row, health);
		return { ...row, set, health_status: h?.status ?? null, health_detail: h?.detail ?? null, action: actionFor(row, set, h) };
	});
	const freeLane = Object.values(BACKENDS).some((b) => b.free && !b.byok && b.requiresEnv.every((n) => isSet(source, n)));
	const llmNames = LLM_ROWS.map(([n]) => n).filter((n) => !['OPENROUTER_FALLBACK_KEYS', 'CLOUDFLARE_ACCOUNT_ID', 'GOOGLE_CLOUD_PROJECT', 'XAI_API_KEY', 'GROK_API_KEY'].includes(n));
	const llmProvider = llmNames.some((n) => isSet(source, n));
	const missing = [...new Set(rows.filter((r) => r.action === 'start worker').map((r) => r.tool))];
	return {
		rows,
		summary: {
			free_3d_lane_configured: freeLane,
			llm_provider_configured: llmProvider,
			editing_workers_missing: missing,
			editing_workers_command: missing.length ? WORKERS_UP_COMMAND : null,
		},
	};
}

function printTable(audit, { withHealth }) {
	let group = null;
	const pad = (s, n) => String(s ?? '').padEnd(n);
	for (const r of audit.rows) {
		if (r.group !== group) {
			group = r.group;
			console.log(`\n${group}`);
		}
		const state = r.set ? 'set  ' : 'UNSET';
		const health = withHealth && r.health_status ? `  [${r.health_status}${r.health_detail ? `: ${r.health_detail.slice(0, 90)}` : ''}]` : '';
		const action = r.action ? `  -> ${r.action}` : '';
		console.log(`  ${state}  ${pad(r.name, 28)} ${pad(r.need, 8)} ${r.purpose}${health}${action}`);
	}
	const { editing_workers_missing: missing, editing_workers_command: command } = audit.summary;
	const todo = audit.rows.filter((r) => r.action && !r.tool);
	const seen = new Set();
	console.log('\nTo do');
	if (!todo.length && !missing.length) console.log('  nothing: every core variable is set and no configured provider reports a key or billing fault');
	for (const r of todo) {
		const k = `${r.name}|${r.action}`;
		if (seen.has(k)) continue;
		seen.add(k);
		console.log(`  ${pad(r.action, 22)} ${r.name}  (${r.purpose})`);
	}
	if (missing.length) {
		console.log(`  ${pad('start workers', 22)} ${missing.join(', ')}`);
		console.log(`    on the server:  ${command}`);
		console.log(`    first, once:    the six tunnel hostnames and the script itself (${WORKERS_SETUP_DOC}, "CPU workers on the server")`);
	}
	console.log(`\nfree 3D lane configured: ${audit.summary.free_3d_lane_configured ? 'yes' : 'NO'}`);
	console.log(`LLM provider configured: ${audit.summary.llm_provider_configured ? 'yes' : 'NO'}`);
}

function argValue(argv, flag) {
	const i = argv.indexOf(flag);
	return i !== -1 ? argv[i + 1] : null;
}

export async function main(argv = process.argv.slice(2)) {
	const envFile = argValue(argv, '--env-file');
	let source = process.env;
	if (envFile) {
		try {
			source = parseEnvFile(readFileSync(envFile, 'utf8'));
		} catch (err) {
			console.error(`could not read ${envFile}: ${err.code || err.message}`);
			return 2;
		}
	}
	const healthUrl = argValue(argv, '--health-url') || (argv.includes('--health') ? DEFAULT_HEALTH_URL : null);
	let health = null;
	if (healthUrl) {
		try {
			const res = await fetch(healthUrl, { signal: AbortSignal.timeout(30_000), headers: { accept: 'application/json' } });
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			health = await res.json();
		} catch (err) {
			console.error(`could not read health from ${healthUrl}: ${err.message}`);
			return 2;
		}
	}
	const { BACKENDS } = await import(pathToFileURL(path.join(ROOT, 'api/_lib/forge-tiers.js')).href);
	const { FORGE_TOOLS } = await import(pathToFileURL(path.join(ROOT, 'api/_lib/forge-tool-availability.js')).href);
	const audit = buildAudit({ source, BACKENDS, FORGE_TOOLS, health });
	const replicate = argv.includes('--offline') ? null : await replicateCheck(source);
	if (argv.includes('--json')) {
		console.log(JSON.stringify({ source: envFile || 'process.env', health_url: healthUrl, ...audit, replicate }, null, 2));
	} else {
		console.log(`Forge env audit: ${envFile || 'this process env'}${healthUrl ? `, health from ${healthUrl}` : ''}. Values are never printed.`);
		if (health) console.log(`Forge health: ${health.status}; LLM chain: ${health.llm?.overall ?? 'unknown'}`);
		printTable(audit, { withHealth: Boolean(health) });
		if (replicate) printReplicate(replicate);
	}
	if (argv.includes('--check') && !(audit.summary.free_3d_lane_configured && audit.summary.llm_provider_configured)) return 1;
	return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
	main().then((code) => process.exit(code));
}
