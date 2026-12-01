#!/usr/bin/env node
// Generate the ClawHub (OpenClaw skill registry) copy of the three.ws 3D skills.
//
//   npm run build:clawhub-skills     # regenerate integrations/clawhub/three-ws/skills
//   npm run check:clawhub-skills     # fail if the generated copy drifted
//
// Source: public/skills/3d-studio, the cross-platform-safe pack that
// scripts/build-openai-skills-bundle.mjs already filtered down to skills whose
// tools the studio endpoint really serves. Building from that copy means a
// skill that tells a model to call a missing tool can never reach ClawHub.
//
// Why a separate copy instead of publishing public/skills/3d-studio directly:
//
// 1. Runtime requirements. OpenClaw gates a skill on `metadata.openclaw.requires`
//    (env vars and binaries), and ClawHub's security analysis flags a skill whose
//    instructions use an env var its frontmatter does not declare. That block is
//    a nested map, which the Agent Skills spec forbids (metadata is a string map)
//    and `npm run check:skills-spec` would reject in the canonical pack. The
//    requirements are DERIVED from the skill text here, not hand-kept, so the
//    declaration cannot drift from what the instructions actually do.
//
// 2. License. Everything on ClawHub is MIT-0 and the registry rejects conflicting
//    per-skill terms, so the `license: MIT` line is dropped from this copy.
//
// 3. Setup. ClawHub renders the skill page from SKILL.md, so each skill gets an
//    OpenClaw-specific setup section: where to sign up, where to create the key,
//    and how to hand it to OpenClaw (env var or skills.entries.<name>.apiKey).
//
// Catalog metadata (display name, categories, topics) lives in
// integrations/clawhub/three-ws/clawhub.json. A pack skill without an entry
// there fails the build instead of being published with no category.

import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIR = join(ROOT, 'public', 'skills', '3d-studio');
const PACKAGE_DIR = join(ROOT, 'integrations', 'clawhub', 'three-ws');
const OUT_DIR = join(PACKAGE_DIR, 'skills');
const CATALOG_FILE = join(PACKAGE_DIR, 'clawhub.json');
const API_KEY_ENV = 'THREE_WS_API_KEY';

// ClawHub's browse categories (docs/publishing.md in openclaw/clawhub). The
// registry rejects an unknown slug at publish time, and `--dry-run` does not
// check them, so they are validated here instead.
const CATEGORIES = new Set([
	'integrations', 'automation', 'research', 'development', 'productivity', 'communication', 'creative',
	'knowledge', 'agents', 'operations', 'security', 'finance', 'lifestyle', 'other',
]);
const RESERVED_TOPICS = new Set([
	'approved', 'audited', 'certified', 'clawhub', 'community', 'curated', 'endorsed', 'featured', 'official',
	'officials', 'openclaw', 'recommended', 'staff-pick', 'trusted', 'trusted-publisher', 'verified',
]);

const checkOnly = process.argv.includes('--check');

function fail(message) {
	console.error(message);
	process.exit(1);
}

function walk(dir) {
	const out = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) out.push(...walk(full));
		else if (entry.isFile()) out.push(full);
	}
	return out.sort();
}

function splitFrontmatter(text) {
	const m = text.match(/^---\n([\s\S]*?)\n---\n/);
	if (!m) return null;
	return { data: YAML.parse(m[1]), body: text.slice(m[0].length) };
}

/** What the skill's instructions need at run time, read from the text itself. */
function deriveRequirements(markdownFiles) {
	const text = markdownFiles.join('\n');
	const shellBlocks = [...text.matchAll(/```(?:bash|sh|shell)\n([\s\S]*?)```/g)].map((m) => m[1]).join('\n');
	return {
		apiKey: text.includes(`$${API_KEY_ENV}`),
		curl: /(^|\s)curl\s/m.test(shellBlocks),
	};
}

function validateCatalogEntry(name, entry) {
	const problems = [];
	if (!entry) return [`no entry in ${relative(ROOT, CATALOG_FILE)}; add displayName, categories and topics`];
	if (!entry.displayName) problems.push('displayName is missing');
	const cats = entry.categories || [];
	if (!cats.length || cats.length > 3) problems.push('needs 1 to 3 categories');
	for (const c of cats) if (!CATEGORIES.has(c)) problems.push(`"${c}" is not a ClawHub category`);
	const topics = entry.topics || [];
	if (topics.length > 5) problems.push('at most 5 topics');
	for (const t of topics) {
		const norm = t.toLowerCase().replace(/\s+/g, '-');
		if (RESERVED_TOPICS.has(norm)) problems.push(`topic "${t}" is reserved by ClawHub`);
		if (t.length > 48) problems.push(`topic "${t}" exceeds 48 characters`);
	}
	return problems.map((p) => `${name}: ${p}`);
}

function setupSection(name, req, catalog) {
	if (req.apiKey) {
		return `## Setup

This skill calls the three.ws API with your own free account. Nothing is charged:
the platform covers provider cost on the free lanes.

1. Create a free account at ${catalog.signupUrl}
2. Create an API key at ${catalog.apiKeyUrl}
3. Give the key to OpenClaw, either as an environment variable:

   \`\`\`bash
   export ${API_KEY_ENV}=<your key>
   \`\`\`

   or in \`~/.openclaw/openclaw.json\`:

   \`\`\`json5
   { skills: { entries: { "${name}": { apiKey: "<your key>" } } } }
   \`\`\`

The examples below read it from \`$${API_KEY_ENV}\`. More about three.ws: ${catalog.homepage}

`;
	}
	const needs = req.curl ? ' It only needs `curl`.' : '';
	return `## Setup

No account, API key or payment is needed for this skill.${needs} More about three.ws:
${catalog.homepage}

`;
}

function openclawMetadata(req, catalog) {
	const openclaw = { homepage: catalog.homepage };
	const requires = {};
	if (req.apiKey) requires.env = [API_KEY_ENV];
	if (req.curl) requires.bins = ['curl'];
	if (Object.keys(requires).length) openclaw.requires = requires;
	if (req.apiKey) {
		openclaw.primaryEnv = API_KEY_ENV;
		openclaw.envVars = [
			{
				name: API_KEY_ENV,
				required: true,
				description: `three.ws API key, sent as a Bearer token. Free: sign up at ${catalog.signupUrl}, then create one at ${catalog.apiKeyUrl}.`,
			},
		];
	}
	return openclaw;
}

/** Insert the setup section right after the first H1, so it leads the skill page. */
function withSetup(body, setup) {
	const lines = body.split('\n');
	const h1 = lines.findIndex((l) => /^# /.test(l));
	if (h1 === -1) return setup + body;
	let next = h1 + 1;
	while (next < lines.length && lines[next].trim() === '') next++;
	return [...lines.slice(0, h1 + 1), '', setup.trimEnd(), '', ...lines.slice(next)].join('\n');
}

const catalog = JSON.parse(readFileSync(CATALOG_FILE, 'utf8'));
if (!existsSync(SOURCE_DIR)) fail(`${relative(ROOT, SOURCE_DIR)} is missing. Run: npm run build:openai-skills`);

const skillNames = readdirSync(SOURCE_DIR, { withFileTypes: true })
	.filter((d) => d.isDirectory() && existsSync(join(SOURCE_DIR, d.name, 'SKILL.md')))
	.map((d) => d.name)
	.sort();
if (!skillNames.length) fail(`no skills found in ${relative(ROOT, SOURCE_DIR)}`);

const problems = skillNames.flatMap((n) => validateCatalogEntry(n, catalog.skills?.[n]));
for (const stale of Object.keys(catalog.skills || {})) {
	if (!skillNames.includes(stale)) problems.push(`${stale}: listed in clawhub.json but not in the published pack`);
}
if (problems.length) fail(`ClawHub catalog problems:\n  ${problems.join('\n  ')}`);

/** Generate the whole package tree into `dest`; returns per-skill summaries. */
function generate(dest) {
	rmSync(dest, { recursive: true, force: true });
	mkdirSync(dest, { recursive: true });
	const summaries = [];
	for (const name of skillNames) {
		const srcDir = join(SOURCE_DIR, name);
		const files = walk(srcDir);
		const req = deriveRequirements(files.filter((f) => f.endsWith('.md')).map((f) => readFileSync(f, 'utf8')));
		for (const file of files) {
			const rel = relative(srcDir, file);
			const out = join(dest, name, rel);
			mkdirSync(dirname(out), { recursive: true });
			if (rel !== 'SKILL.md') {
				writeFileSync(out, readFileSync(file));
				continue;
			}
			const parsed = splitFrontmatter(readFileSync(file, 'utf8'));
			if (!parsed) fail(`${relative(ROOT, file)} has no frontmatter`);
			const { name: fmName, description, when_to_use: whenToUse } = parsed.data;
			if (fmName !== name) fail(`${relative(ROOT, file)}: frontmatter name "${fmName}" does not match its directory`);
			const fm = { name, description };
			if (whenToUse) fm.when_to_use = whenToUse;
			fm.metadata = { openclaw: openclawMetadata(req, catalog) };
			const yaml = YAML.stringify(fm, { lineWidth: 0 }).trimEnd();
			writeFileSync(out, `---\n${yaml}\n---\n${withSetup(parsed.body, setupSection(name, req, catalog))}`);
		}
		summaries.push({ name, req, files: files.length });
	}
	return summaries;
}

if (checkOnly) {
	const tmp = join(ROOT, 'node_modules', '.cache', 'clawhub-skills-check');
	generate(tmp);
	const expected = walk(tmp).map((f) => relative(tmp, f));
	const actual = existsSync(OUT_DIR) ? walk(OUT_DIR).map((f) => relative(OUT_DIR, f)) : [];
	const drift = [];
	for (const rel of new Set([...expected, ...actual])) {
		const a = existsSync(join(tmp, rel)) ? readFileSync(join(tmp, rel)) : null;
		const b = existsSync(join(OUT_DIR, rel)) ? readFileSync(join(OUT_DIR, rel)) : null;
		if (!a) drift.push(`${rel}: present but no longer generated`);
		else if (!b) drift.push(`${rel}: generated but missing`);
		else if (!a.equals(b)) drift.push(`${rel}: content differs`);
	}
	rmSync(tmp, { recursive: true, force: true });
	if (drift.length) {
		console.error(`${relative(ROOT, OUT_DIR)} has drifted from ${relative(ROOT, SOURCE_DIR)}:`);
		for (const d of drift) console.error(`  ${d}`);
		fail('\nRun: npm run build:clawhub-skills');
	}
	console.log(`${relative(ROOT, OUT_DIR)} matches ${relative(ROOT, SOURCE_DIR)}.`);
	process.exit(0);
}

for (const s of generate(OUT_DIR)) {
	const needs = [s.req.apiKey && API_KEY_ENV, s.req.curl && 'curl'].filter(Boolean).join(', ') || 'nothing';
	console.log(`  ${s.name.padEnd(24)} ${s.files} file(s), requires ${needs}`);
}
console.log(`\ngenerated ${relative(ROOT, OUT_DIR)}`);
console.log('publish with: npm run clawhub:publish (dry run), then npm run clawhub:publish -- --live');
