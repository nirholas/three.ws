#!/usr/bin/env node
// Runs the grok-bot.directory submission checks with the directory's own code,
// downloaded unmodified from cursor/community-plugins at a pinned commit:
//
//   1. inspectMcpServer (packages/plugins/src/mcp-inspect.ts) against the live
//      MCP server URLs, over the network, exactly as the submit form does.
//   2. parseGitHubPlugin (packages/plugins/src/github.ts) against this repo on
//      GitHub, plus the app-parts rule the directory applies after it
//      (worksInGrokBot, and grokBotAddUrl: every server and skill usable and the
//      one-line "Add to Grok Bot" message within 1,000 characters). It reads
//      the public repository, so while the repo is private it reports
//      "repo not public yet" rather than pretending to pass.
//   3. A local preflight of the same parts on the working tree: each server in
//      .mcp.json through the directory's parseMcpSetup, and the add link built
//      from the local skills. It is labelled as local in the output; it is a
//      preflight, not a substitute for step 2.
//
//   npx tsx scripts/directory-check.mjs [mcp-url ...]                              (tsx 4, Node 22 or later)
//   node --experimental-transform-types scripts/directory-check.mjs [mcp-url ...]   (without tsx)
//   npx tsx scripts/directory-check.mjs --local http://127.0.0.1:<port>/api/mcp-studio/teams
//
// --local runs a second copy of inspectMcpServer whose two address guards
// (https only, public addresses only) also let http://127.0.0.1 through, and
// nothing else; every protocol check is the directory's own. It is for a
// handler served on this machine before a deploy, and its results are labelled
// "local" in the output. The unpatched copy is what the directory runs.
//
// Writes listings/directory-check.json. Exit code 1 when any live check fails.

import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const COMMUNITY_PLUGINS_SHA = '3fc94aabe4ff641fa1a76768f7f283cc65455bdb';
const FILES = ['github.ts', 'slug.ts', 'mcp-config.ts', 'grok-bot-add.ts', 'apps.ts', 'mcp-inspect.ts'];
const REPO = 'https://github.com/nirholas/three-ws-3d-studio';
const DEFAULT_SERVERS = ['https://three.ws/api/mcp-studio/teams?auth=oauth', 'https://three.ws/api/mcp-studio/teams'];

async function vendor() {
	// A fresh private directory every run: a file left in a shared, predictable
	// folder (by another user or an older version of this script) is never
	// imported as code. The download is pinned to a commit, which GitHub serves
	// immutably.
	const dir = mkdtempSync(join(tmpdir(), `community-plugins-${COMMUNITY_PLUGINS_SHA.slice(0, 12)}-`));
	for (const f of FILES) {
		const out = join(dir, f);
		const url = `https://raw.githubusercontent.com/cursor/community-plugins/${COMMUNITY_PLUGINS_SHA}/packages/plugins/src/${f}`;
		const res = await fetch(url);
		if (!res.ok) throw new Error(`could not download ${url}: HTTP ${res.status}`);
		// Node resolves ESM imports by exact file name, so the extensionless
		// relative imports the directory's bundler accepts get their .ts here.
		// Nothing else in the files changes.
		writeFileSync(out, (await res.text()).replace(/from "(\.\/[a-z0-9-]+)"/g, 'from "$1.ts"'));
	}
	return dir;
}

const dir = await vendor();
const mod = (f) => import(pathToFileURL(join(dir, f)).href);
const { parseGitHubPlugin } = await mod('github.ts');
const { worksInGrokBot } = await mod('apps.ts');
const { addParts, grokBotAddUrl } = await mod('grok-bot-add.ts');
const { parseMcpSetup } = await mod('mcp-config.ts');
const { resolveComponentSlug, slugify } = await mod('slug.ts');
const { inspectMcpServer: inspectPublic } = await mod('mcp-inspect.ts');

const LOCAL = process.argv.includes('--local');
async function localInspector() {
	const src = readFileSync(join(dir, 'mcp-inspect.ts'), 'utf8');
	const guardUrl = 'if (url.protocol !== "https:" || url.username || url.password) return null;';
	const guardHost = 'async function assertPublicHost(url: URL): Promise<void> {';
	if (!src.includes(guardUrl) || !src.includes(guardHost)) throw new Error('mcp-inspect.ts changed: the --local patch no longer applies');
	const patched = src
		.replace(guardUrl, 'if (url.protocol === "http:" && url.hostname === "127.0.0.1" && !url.username && !url.password) return url;\n  ' + guardUrl)
		.replace(guardHost, guardHost + '\n  if (url.hostname === "127.0.0.1") return;');
	writeFileSync(join(dir, 'mcp-inspect.local.ts'), patched);
	return (await mod('mcp-inspect.local.ts')).inspectMcpServer;
}
const inspectMcpServer = LOCAL ? await localInspector() : inspectPublic;

const report = { checked_at: new Date().toISOString(), community_plugins_sha: COMMUNITY_PLUGINS_SHA, mode: LOCAL ? 'local (127.0.0.1 allowed through the address guards only)' : 'public', servers: [], github: null, local_preflight: null };
let failed = false;

// 1. inspectMcpServer, live.
const urlArgs = process.argv.slice(2).filter((a) => a !== '--local');
for (const url of urlArgs.length ? urlArgs : DEFAULT_SERVERS) {
	const started = Date.now();
	const inspection = await inspectMcpServer(url);
	report.servers.push({ url, ms: Date.now() - started, ...inspection });
	if (!inspection.ok) failed = true;
}

function appRule(name, components) {
	const parts = addParts(components.map((c) => ({ type: c.type, name: c.name, slug: resolveComponentSlug(c), content: c.content ?? null, metadata: c.metadata ?? null })));
	const addUrl = grokBotAddUrl(slugify(name) || 'app', parts);
	return {
		usable: worksInGrokBot(components.map((c) => c.type)) && addUrl !== null,
		mcp_setups: parts.filter((p) => p.type === 'mcp_server').map((p) => p.setup),
		add_to_grok_bot_url: addUrl,
		add_message_length: addUrl ? decodeURIComponent(addUrl.split('?text=')[1]).length : null,
	};
}

// 2. parseGitHubPlugin on the real repository.
try {
	const parsed = await parseGitHubPlugin(REPO, { maxWaitMs: 3000 });
	const rule = appRule(parsed.name, parsed.components);
	report.github = { ok: rule.usable, name: parsed.name, description: parsed.description, logo: parsed.logo ?? null, components: parsed.components.map((c) => ({ type: c.type, name: c.name, slug: c.slug })), ...rule };
	if (!rule.usable) failed = true;
} catch (err) {
	const notPublic = err?.code === 'repo_unreadable';
	report.github = notPublic
		? { ok: null, status: 'repo not public yet', detail: 'parseGitHubPlugin reads the public repository; rerun after the repo is made public.' }
		: { ok: false, error: `${err?.code || err?.name}: ${err?.message}` };
	if (!notPublic) failed = true;
}

// 3. Local preflight: the same parts, read from the working tree.
const manifest = JSON.parse(readFileSync(join(ROOT, '.cursor-plugin/plugin.json'), 'utf8'));
const components = [];
const mcp = JSON.parse(readFileSync(join(ROOT, '.mcp.json'), 'utf8'));
for (const [name, cfg] of Object.entries(mcp.mcpServers ?? mcp)) {
	components.push({ type: 'mcp_server', name, slug: slugify(name), content: JSON.stringify(cfg, null, 2), metadata: { name } });
}
for (const d of readdirSync(join(ROOT, 'skills'))) {
	const raw = readFileSync(join(ROOT, 'skills', d, 'SKILL.md'), 'utf8');
	const name = raw.match(/^name:\s*(.+)$/m)?.[1]?.trim() || d;
	components.push({ type: 'skill', name, slug: slugify(d), content: raw.replace(/^---[\s\S]*?---\s*/, '').trim(), metadata: {} });
}
report.local_preflight = {
	label: 'local working tree, directory rules (not a GitHub read)',
	name: manifest.displayName || manifest.name,
	components: components.map((c) => ({ type: c.type, slug: c.slug })),
	mcp_setup_parse: components.filter((c) => c.type === 'mcp_server').map((c) => parseMcpSetup(c.name, c.content, c.metadata)),
	...appRule(manifest.displayName || manifest.name, components),
};

writeFileSync(join(ROOT, 'listings/directory-check.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({
	mode: report.mode,
	servers: report.servers.map((s) => ({ url: s.url, ok: s.ok, auth: s.auth, server: s.server?.name ?? null, tools: s.tools ? s.tools.length : null, error: s.error, ms: s.ms })),
	github: report.github.ok === null ? report.github.status : report.github.ok ? { ok: true, components: report.github.components.length, add_message_length: report.github.add_message_length } : report.github,
	local_preflight: { usable: report.local_preflight.usable, setups: report.local_preflight.mcp_setup_parse, add_message_length: report.local_preflight.add_message_length },
}, null, 2));
process.exit(failed ? 1 : 0);
