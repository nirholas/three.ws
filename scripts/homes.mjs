// Builder-side tool for the home configurator (/homes/:plan). There is no admin
// page and no admin endpoint: a builder, or the operator acting for one, runs this
// from a workstation.
//
//   npm run homes -- trace <plan-image> --name "Larkspur" --labels labels.json --out plan.json
//       Trace a plan image with the same vectorizer the browser runs. labels.json is
//       [{ "name": "Kitchen", "x": 870, "y": 220 }] in image pixels.
//   npm run homes -- publish <slug> --plan plan.json --options options.json|options.csv
//        [--name "Larkspur"] [--builder "Acme Homes"] [--site https://...] [--lead-url https://...]
//        [--lead-secret <s>] [--new-ingest-token] [--furniture furniture.json] [--local] [--prod-env]
//       Validate and publish a home. Without --local it writes homes/<slug>/home.json to
//       object storage (--prod-env reads the storage credentials and the secret-box key
//       from Cloud Run into this process only). --local writes data/homes/<slug>/home.json
//       in the repo instead, and refuses lead settings: the repo is public.
//       The lead URL and secret are stored sealed (builder.lead_sealed), never in the clear,
//       because the storage bucket serves every key publicly.
//       --new-ingest-token prints a fresh ERP ingest token once and stores only its hash.
//   npm run homes -- ingest <slug> <export.csv> [--prod-env]
//       Apply an ERP CSV export to a published home (same code as the webhook).
//   npm run homes -- furnish <slug> [--forge] [--local] [--prod-env]
//       Resolve a furniture model for each room type from the catalog. --forge fills any
//       role the catalog lacks through the free Forge lane (needs THREE_WS_API_KEY).
//       Every model is then slimmed as in `slim` below.
//   npm run homes -- slim <slug> [--local] [--prod-env]
//       Bring each furniture model inside a phone budget (25k triangles, textures at most
//       1024 px as WebP, scripts/lib/slim-furniture.mjs), store the result at
//       homes/<slug>/furniture/<role>-<hash>.glb and point the home at its /cdn/ URL.
//       Models already inside the budget keep their URL. The models always go to object
//       storage, so --local still needs storage settings (--prod-env).
//   npm run homes -- show <slug> [--prod-env]
//       Print the published record without secrets.
//
// Exit codes: 0 ok; 1 a validation or publish failure with a message; 2 usage error.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVICE, loadCloudRunEnv } from './lib/cloud-run-env.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;

function usage(msg) {
	if (msg) console.error(`homes: ${msg}`);
	console.error('Usage: npm run homes -- trace|publish|ingest|furnish|slim|show <args>  (see the header of scripts/homes.mjs)');
	process.exit(2);
}

function fail(msg) {
	console.error(`homes: ${msg}`);
	process.exit(1);
}

function parse(argv) {
	const flags = {};
	const pos = [];
	const valued = new Set(['name', 'labels', 'out', 'plan', 'options', 'builder', 'site', 'lead-url', 'lead-secret', 'furniture']);
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (!a.startsWith('--')) pos.push(a);
		else if (valued.has(a.slice(2))) flags[a.slice(2)] = argv[++i] ?? usage(`${a} needs a value`);
		else flags[a.slice(2)] = true;
	}
	return { flags, pos };
}

function readJson(path) {
	try {
		return JSON.parse(readFileSync(resolve(path), 'utf8'));
	} catch (err) {
		fail(`cannot read ${path} as JSON: ${err.message}`);
	}
}

function loadStorageEnv(flags) {
	if (flags['prod-env']) {
		// STORAGE_FALLBACK_BUCKET lets a write land in the GCS fallback while the R2 credential
		// is rejected, signed with this workstation's gcloud credentials.
		// The secret-box settings seal and open builder.lead_sealed under the key production holds.
		const n = loadCloudRunEnv({ wanted: /^(S3_(ENDPOINT|BUCKET|PUBLIC_DOMAIN|ACCESS_KEY_ID|SECRET_ACCESS_KEY|REGION)|STORAGE_FALLBACK_BUCKET|WALLET_ENCRYPTION_KEY(_PREVIOUS)?|WALLET_KMS_KEY(_PREVIOUS)?|WALLET_KMS_WRITES)$/, required: ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] });
		console.log(`homes: loaded ${n} storage and secret-box settings from ${SERVICE} into this process only`);
	}
}

let leadKeyChecked = false;
// Sealing under a key production does not hold would turn the builder's leads off
// without a word, so a storage write that carries lead settings needs the real key.
async function leadKeyReady() {
	if (leadKeyChecked) return;
	const { kmsConfigured, useGcloudKmsToken } = await import('./lib/operator-kms-token.mjs');
	if (!process.env.WALLET_ENCRYPTION_KEY && !kmsConfigured()) {
		fail('the lead URL and secret are stored sealed under the production secret-box key; pass --prod-env to load it');
	}
	if (kmsConfigured()) await useGcloudKmsToken();
	leadKeyChecked = true;
}

async function trace(pos, flags) {
	const [image] = pos;
	if (!image) usage('trace needs a plan image');
	const sharp = (await import('sharp')).default;
	const { vectorizePlan } = await import('../src/floorplan/vectorize.js');
	const { createPlan, computeRooms, snapLabelsToRooms, validatePlan } = await import('../src/floorplan/plan.js');
	// The same working size as the page: long side clamped to 1000..1600 px, traced against white paper.
	const meta = await sharp(resolve(image)).metadata();
	const side = Math.max(meta.width || 1400, meta.height || 1000);
	const k = side > 1600 ? 1600 / side : side < 1000 ? 1000 / side : 1;
	const w = Math.max(16, Math.round((meta.width || 1400) * k));
	const h = Math.max(16, Math.round((meta.height || 1000) * k));
	const { data } = await sharp(resolve(image), { density: 144 }).resize(w, h, { fit: 'fill' }).flatten({ background: '#ffffff' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	const vec = vectorizePlan(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), w, h);
	const plan = createPlan(vec, { name: flags.name || 'Floor plan' });
	if (flags.labels) {
		const sx = w / (meta.width || w);
		const sy = h / (meta.height || h);
		plan.labels = readJson(flags.labels).map((l) => ({ name: l.name, x: l.x * sx, y: l.y * sy }));
		snapLabelsToRooms(plan, computeRooms(plan));
	}
	const checked = validatePlan(plan);
	const rooms = computeRooms(checked);
	const out = resolve(flags.out || 'plan.json');
	writeFileSync(out, JSON.stringify(checked, null, '\t'));
	console.log(`traced ${checked.walls.length} walls, ${checked.openings.filter((o) => o.type === 'door').length} doors, ${checked.openings.filter((o) => o.type === 'window').length} windows, ${rooms.length} rooms (${rooms.map((r) => r.name).join(', ')}) -> ${out}`);
}

async function optionsFrom(path, base) {
	if (extname(path).toLowerCase() === '.csv') {
		const { csvToOptions } = await import('../src/homes/options-csv.js');
		return csvToOptions(readFileSync(resolve(path), 'utf8'), { base });
	}
	return readJson(path);
}

let operatorToken = false;
async function storage() {
	const r2 = await import('../api/_lib/r2.js');
	if (!r2.objectStorageConfigured()) fail('object storage is not configured here. Pass --prod-env, or --local to write into data/homes/.');
	// While R2 refuses its credential every write lands in the GCS fallback bucket. Off Cloud
	// Run, sign those writes as the operator (gcloud) rather than as this machine's metadata
	// identity, whose scopes do not include storage writes.
	if (!operatorToken && process.env.STORAGE_FALLBACK_BUCKET && !process.env.K_SERVICE) {
		const { useOperatorAccessToken } = await import('../api/_lib/gcp-auth.js');
		const r = spawnSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' });
		if (r.status !== 0) fail(`gcloud auth print-access-token failed (${(r.stderr || '').trim().split('\n').pop()}); run gcloud auth login or set CLOUDSDK_CORE_ACCOUNT`);
		useOperatorAccessToken(r.stdout);
		operatorToken = true;
	}
	return r2;
}

async function readHome(slug, flags) {
	if (flags.local) {
		try {
			return JSON.parse(readFileSync(resolve(ROOT, `data/homes/${slug}/home.json`), 'utf8'));
		} catch (err) {
			throw new Error(`no home "${slug}" in data/homes (${err.code || err.message})`);
		}
	}
	const r2 = await storage();
	let raw;
	try {
		raw = JSON.parse((await r2.getObjectBuffer(`homes/${slug}/home.json`)).toString('utf8'));
	} catch (err) {
		throw new Error(`no published home "${slug}" (${err?.name || err?.message})`);
	}
	if (!raw?.builder?.lead_sealed) return raw;
	await leadKeyReady();
	const { openHomeLead } = await import('../api/homes.js');
	const opened = await openHomeLead(raw);
	// Rewriting a record whose lead settings did not open would erase them.
	if (!opened.builder.lead_url && !opened.builder.lead_secret) fail(`the sealed lead settings of "${slug}" do not open with this key`);
	return opened;
}

async function writeHome(slug, record, flags) {
	const { validateHome, storedHome } = await import('../api/homes.js');
	const home = validateHome(record, slug);
	const hasLead = Boolean(home.builder.lead_url || home.builder.lead_secret);
	if (flags.local) {
		if (hasLead) fail('--local writes the public repo sample; publish lead settings to object storage instead (drop --local)');
		const body = JSON.stringify(home, null, '\t');
		const path = resolve(ROOT, `data/homes/${slug}/home.json`);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, `${body}\n`);
		console.log(`wrote ${path}`);
	} else {
		if (hasLead) await leadKeyReady();
		const body = JSON.stringify(await storedHome(home));
		const r2 = await storage();
		await r2.putObject({ key: `homes/${slug}/home.json`, body: Buffer.from(body), contentType: 'application/json', metadata: { source: 'homes-cli' } });
		console.log(`published homes/${slug}/home.json`);
	}
	return home;
}

async function publish(pos, flags) {
	const [slug] = pos;
	if (!slug || !SLUG_RE.test(slug)) usage('publish needs a slug of lowercase letters, digits and "-"');
	if (!flags.plan || !flags.options) usage('publish needs --plan and --options');
	loadStorageEnv(flags);
	const previous = await readHome(slug, flags).catch(() => null);
	const { validateOptions } = await import('../src/homes/rules.js');
	const options = validateOptions(await optionsFrom(flags.options, previous?.options));
	let ingest = previous?.builder?.ingest_token_hash || null;
	let token = null;
	if (flags['new-ingest-token']) {
		token = randomBytes(24).toString('base64url');
		ingest = createHash('sha256').update(token).digest('hex');
	}
	const record = {
		name: flags.name || previous?.name || slug,
		builder: {
			name: flags.builder ?? previous?.builder?.name ?? '',
			site: flags.site ?? previous?.builder?.site ?? null,
			lead_url: flags['lead-url'] ?? previous?.builder?.lead_url ?? null,
			lead_secret: flags['lead-secret'] ?? previous?.builder?.lead_secret ?? null,
			ingest_token_hash: ingest,
		},
		plan: readJson(flags.plan),
		options,
		furniture: flags.furniture ? readJson(flags.furniture) : previous?.furniture || [],
		updated_at: new Date().toISOString(),
	};
	const home = await writeHome(slug, record, flags);
	const n = home.options.groups.reduce((c, g) => c + g.options.length, 0);
	console.log(`ok: ${home.name}, ${home.plan.walls.length} walls, ${home.options.groups.length} option groups, ${n} options, version ${home.options.version}`);
	console.log(`page: https://three.ws/homes/${slug}`);
	if (token) {
		console.log('ingest token (shown once, store it in the ERP job):');
		console.log(token);
		console.log(`ingest URL: https://three.ws/api/homes?action=ingest&plan=${slug}`);
	}
}

async function ingestCmd(pos, flags) {
	const [slug, file] = pos;
	if (!slug || !file) usage('ingest needs a slug and a CSV file');
	loadStorageEnv(flags);
	const home = await readHome(slug, flags);
	const { csvToOptions } = await import('../src/homes/options-csv.js');
	const options = csvToOptions(readFileSync(resolve(file), 'utf8'), { base: home.options });
	await writeHome(slug, { ...home, options, updated_at: new Date().toISOString() }, flags);
	console.log(`ok: version ${options.version}, ${options.groups.length} groups`);
}

async function furnish(pos, flags) {
	const [slug] = pos;
	if (!slug) usage('furnish needs a slug');
	loadStorageEnv(flags);
	const home = await readHome(slug, flags);
	const { roleQueries, rolesNeeded, AVOID_TAGS, PREFER } = await import('../src/homes/furnish-roles.js');
	const { computeRooms } = await import('../src/floorplan/plan.js');
	const furniture = [];
	for (const { role } of rolesNeeded(computeRooms(home.plan))) {
		let found = null;
		if (PREFER[role]) {
			const r = await fetch(`https://three.ws/api/catalog?id=${encodeURIComponent(`object:${PREFER[role]}`)}`).then((x) => (x.ok ? x.json() : null));
			if (r?.item) found = { role, url: r.item.url, title: r.item.title, source: 'catalog' };
		}
		for (const q of found ? [] : roleQueries(role)) {
			const r = await fetch(`https://three.ws/api/catalog?kind=object&limit=12&q=${encodeURIComponent(q)}`).then((x) => x.json());
			// A modern home skips period pieces; a relaxed search means nothing matched the words.
			const hit = r?.relaxed === true ? null : (r?.items || []).find((i) => !i.tags.some((t) => AVOID_TAGS.includes(String(t).toLowerCase())) && i.name.toLowerCase().includes(q.split(' ').pop()));
			if (hit) {
				found = { role, url: hit.url, title: hit.title, source: 'catalog' };
				break;
			}
		}
		const earlier = (home.furniture || []).find((f) => f.role === role && f.source === 'forge');
		if (!found && earlier) found = earlier;
		if (!found && flags.forge) found = await forgeFill(role);
		if (found) furniture.push(found);
		console.log(`${role}: ${found ? `${found.source} ${found.title || found.url}` : 'no model (rerun with --forge)'}`);
	}
	await writeHome(slug, { ...home, furniture: await slimFurniture(slug, furniture), updated_at: new Date().toISOString() }, flags);
	if (qaKey) await (await import('./lib/qa-api-key.mjs')).revokeQaKey(qaKey);
}

// Slim every model the home references and return the entries with their new URLs. A model
// that fails to download or slim keeps its original URL, so one bad file never unfurnishes
// a house; the failure is printed for the operator.
async function slimFurniture(slug, furniture) {
	const { slimGlb } = await import('./lib/slim-furniture.mjs');
	const r2 = await storage();
	const mb = (n) => `${(n / 1e6).toFixed(2)} MB`;
	const out = [];
	for (const entry of furniture) {
		try {
			const res = await fetch(entry.url);
			if (!res.ok) throw new Error(`download answered ${res.status}`);
			const { glb, before, after, changed } = await slimGlb(new Uint8Array(await res.arrayBuffer()));
			if (!changed) {
				console.log(`${entry.role}: already inside the budget (${before.tris} triangles, ${before.texture} px, ${mb(before.bytes)})`);
				out.push(entry);
				continue;
			}
			const key = `homes/${slug}/furniture/${entry.role}-${createHash('sha256').update(glb).digest('hex').slice(0, 12)}.glb`;
			await r2.putObject({ key, body: Buffer.from(glb), contentType: 'model/gltf-binary', metadata: { source: 'homes-cli' } });
			console.log(`${entry.role}: ${before.tris} -> ${after.tris} triangles, ${before.texture} -> ${after.texture} px, ${mb(before.bytes)} -> ${mb(after.bytes)}`);
			out.push({ ...entry, url: `https://three.ws/cdn/${key}` });
		} catch (err) {
			console.error(`${entry.role}: kept the original model, slimming failed: ${err?.message || err}`);
			out.push(entry);
		}
	}
	return out;
}

async function slim(pos, flags) {
	const [slug] = pos;
	if (!slug) usage('slim needs a slug');
	loadStorageEnv(flags);
	const home = await readHome(slug, flags);
	if (!home.furniture?.length) fail(`"${slug}" has no furniture yet. Run furnish first.`);
	await writeHome(slug, { ...home, furniture: await slimFurniture(slug, home.furniture), updated_at: new Date().toISOString() }, flags);
}

let qaKey = null;
async function forgeKey() {
	if (process.env.THREE_WS_API_KEY) return process.env.THREE_WS_API_KEY;
	const { mintQaKey } = await import('./lib/qa-api-key.mjs');
	qaKey ||= await mintQaKey({ name: 'homes furnish' });
	if (!qaKey) fail('--forge needs THREE_WS_API_KEY (a free three.ws account key) or AUDIT_EMAIL and AUDIT_PASSWORD in .env.');
	return qaKey.token;
}

async function forgeFill(role) {
	const key = await forgeKey();
	const { roleQueries, FORGE_PROMPTS } = await import('../src/homes/furnish-roles.js');
	const prompt = FORGE_PROMPTS[role] || `a ${roleQueries(role)[0]}, realistic, plain background`;
	const call = async (name, args) => {
		const res = await fetch('https://three.ws/api/mcp-studio', {
			method: 'POST',
			headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
		});
		return res.json();
	};
	const textOf = (r) => JSON.stringify(r?.error || r?.result?.content?.[0]?.text || r);
	const glbOf = (r) => r?.result?.structuredContent?.glbUrl || r?.result?.structuredContent?.glb_url;
	let j = await call('forge_free', { prompt, tier: 'standard' });
	for (let i = 0; i < 40 && !glbOf(j); i++) {
		const id = textOf(j).match(/job_id[^\w]{1,6}([\w-]{8,})/)?.[1] || j?.result?.structuredContent?.job_id;
		if (!id) break;
		await new Promise((r) => setTimeout(r, 15000));
		j = await call('get_job', { job_id: id });
	}
	const url = glbOf(j);
	if (!url) {
		console.error(`forge: ${role} failed: ${textOf(j).slice(0, 300)}`);
		return null;
	}
	return { role, url, title: `Forge: ${role}`, source: 'forge' };
}

async function show(pos, flags) {
	const [slug] = pos;
	if (!slug) usage('show needs a slug');
	loadStorageEnv(flags);
	const home = await readHome(slug, flags);
	const { publicHome } = await import('../api/homes.js');
	const pub = publicHome(home);
	console.log(JSON.stringify({ ...pub, plan: `${pub.plan.walls.length} walls`, options: `${pub.options.groups.length} groups, version ${pub.options.version}` }, null, 2));
}

const [cmd, ...rest] = process.argv.slice(2);
const { flags, pos } = parse(rest);
const commands = { trace, publish, ingest: ingestCmd, furnish, slim, show };
if (!commands[cmd]) usage(cmd ? `unknown command ${cmd}` : 'give a command');
try {
	await commands[cmd](pos, flags);
} catch (err) {
	fail(err?.message || String(err));
}
