#!/usr/bin/env node
// Assembles the standalone, publishable Claude skill repos from the canonical
// packs in this monorepo, so an external user can install three.ws skills with
// one `/plugin marketplace add` against a small repo instead of cloning this one.
//
// Nothing is duplicated in git: every repo is generated into .data/ (gitignored)
// from .agents/skills/ on demand, which is the only way the copies cannot drift
// from the originals. Each output directory is a complete Claude Code plugin
// marketplace of one plugin: .claude-plugin/{marketplace,plugin}.json and icon.png, skills/,
// README.md, LICENSE, .gitignore.
//
// Usage:
//   node scripts/build-standalone-skill-repos.mjs            # build all
//   node scripts/build-standalone-skill-repos.mjs --check     # validate, write nothing
//   node scripts/build-standalone-skill-repos.mjs --only three-ws-3d-skills
//   node scripts/build-standalone-skill-repos.mjs --out <dir> # override output root
//   node scripts/build-standalone-skill-repos.mjs --owner <gh login>
//
// Publishing is owner-gated and deliberately NOT automated here: the script
// prints the exact `gh repo create` command per repo when it finishes.

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { collectSkills } from './build-skills-pack.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The GitHub account the repos live under, and the one every generated install
// line and repository URL points at. Override with --owner when publishing from
// a different account than the canonical one.
const DEFAULT_OWNER = 'nirholas';
const SKILL_FILES_SKIP = new Set(['.DS_Store']);

// Every repo selects skills from the canonical pack by predicate. Only
// three.ws-origin skills ship: vendored partner drops belong to their publishers,
// and the ops/production skill is for maintainers of this repo, not its users.
export const REPO_SPECS = [
	{
		repo: 'three-ws-skills',
		plugin: 'three-ws',
		displayName: 'three.ws Skills',
		description:
			'Every three.ws skill for Claude: generate and rig 3D models and avatars, build and monetize agents, and run a wallet in the x402 agent economy.',
		keywords: ['3d', 'avatar', 'agent', 'skills', 'x402', 'solana', 'mcp'],
		category: 'productivity',
		tagline:
			'One install gives Claude the whole platform: 3D creation, agent building, the marketplace, and the wallet.',
		select: (s) => s.origin === 'three.ws' && s.category !== 'ops/production',
	},
	{
		repo: 'three-ws-3d-skills',
		plugin: 'three-ws-3d',
		displayName: 'three.ws 3D Skills',
		// Published at github.com/nirholas/three-ws-3d-skills. Bump on every change
		// to what the repo ships, and cut a matching GitHub release.
		version: '1.1.0',
		description:
			'Agent Skills for text-to-3D in Claude Code, Codex and Cursor: generate textured GLB models, rigged animation-ready avatars, auto-rig an existing GLB, search a CC0 3D asset catalog, embed a live 3D avatar on any site, and explain machines as interactive 3D cutaways. Free; making a model needs a free three.ws account.',
		lead: (n) =>
			`**three.ws 3D Skills is a free set of ${n} Agent Skills that let Claude Code, Codex, Cursor and other coding agents generate textured 3D models (GLB) from text, create rigged avatars, auto-rig a model you already have, find ready-made CC0 3D assets, embed a live 3D avatar on a website, and explain machines as interactive 3D cutaways.**`,
		keywords: ['3d', 'glb', 'text-to-3d', 'avatar', 'rigging', 'threejs', '3d-assets', 'agent-skills'],
		// GitHub repository topics (at most 20). Set with the `gh repo edit` line
		// the build prints.
		topics: [
			'agent-skills', 'claude-code', 'claude-code-plugin', 'claude-skills', 'codex', 'cursor',
			'text-to-3d', 'ai-3d-generation', '3d-model', 'glb', 'gltf', '3d-avatar', 'rigging',
			'auto-rigging', 'threejs', '3d-assets', 'cc0', 'mcp', 'web-components', 'three-ws',
		],
		homepage: 'https://three.ws/docs/agent-skills',
		category: 'creative',
		tagline:
			'The crypto-free subset: no wallet, no payments, nothing to fund. Works on any Claude surface.',
		setup: `| Skill | Account |
| --- | --- |
| \`find-3d-assets\` | None. The catalog is free and public. |
| \`embed-three-ws-avatar\` | None to embed. \`brain="free"\` chat is paid for by the host. |
| \`anatomy\` | None to publish or view a cutaway. |
| \`dance-video-to-avatars\` | None. The video is captured on your own machine; only the FBX download needs an account. |
| \`make-a-2d-sprite-pack\` | None in the Asset Studio. Generating or rigging the character needs a free three.ws account. |
| \`generate-3d-model\` | A free three.ws account. |
| \`design-a-3d-character\` | A free three.ws account. |
| \`render-a-character-sheet\` | A free three.ws account. |
| \`build-a-character-select-scene\` | A free three.ws account. |
| \`create-3d-avatar\` | A free three.ws account. |
| \`rig-a-model\` | A free three.ws account. |
| \`design-a-3d-character\` | A free three.ws account (it generates with \`forge_avatar\`). |
| \`render-a-character-sheet\` | A free three.ws account. |
| \`make-a-2d-sprite-pack\` | A free three.ws account. |
| \`build-a-character-select-scene\` | A free three.ws account. |

Making or rigging a model costs nothing, but it needs an account so every model has an
owner who can find, publish or delete it. Sign in at [three.ws/login](https://three.ws/login),
create a key at [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys), and
export it in the shell that starts your agent:

\`\`\`bash
export THREE_WS_API_KEY='sk_live_...'
\`\`\`

The skills send it as \`Authorization: Bearer $THREE_WS_API_KEY\`. To give Claude Code the
MCP tools as well (\`forge_free\`, \`forge_avatar\`, \`rig_mesh\`, \`search_catalog\`), add the
free studio server to \`.mcp.json\`:

\`\`\`json
{
  "mcpServers": {
    "three-ws-studio": {
      "type": "http",
      "url": "https://three.ws/api/mcp-studio",
      "headers": { "Authorization": "Bearer \${THREE_WS_API_KEY}" }
    }
  }
}
\`\`\`

Clients that sign in with OAuth can use \`https://three.ws/api/mcp-studio?auth=oauth\` instead
of a key. Full setup: [three.ws/docs/mcp](https://three.ws/docs/mcp).`,
		faq: [
			[
				'What are three.ws 3D Skills?',
				'Folders that each hold a `SKILL.md`: instructions an agent loads when a request matches the skill\'s description. They teach the agent to call the hosted three.ws 3D service (text-to-3D, auto-rigging, the asset catalog, the avatar embed and the cutaway builder) and to hand back working links. There is no local code to run beyond the `curl` calls the skills show.',
			],
			[
				'Is it free?',
				'Yes. The skills are open source, and the free text-to-3D lane (NVIDIA NIM / Microsoft TRELLIS) costs nothing: three.ws pays the provider cost with its own server-side keys. The lane is shared, so it has per-IP rate limits and a global capacity breaker; the skills tell the agent to honor `retryAfter` and try again. Higher-fidelity paid lanes exist and are described in `skills/generate-3d-model/reference.md`.',
			],
			[
				'Do I need an account or an API key?',
				'Only to make or rig a model. Searching the asset catalog, embedding an avatar and publishing a cutaway work without one. Without a key, a create or rig call answers `sign_in_required`. See [Before you start](#before-you-start).',
			],
			[
				'Which agents can use these skills?',
				'Claude Code installs them as a plugin. Any runtime that reads the open Agent Skills layout (Codex, Cursor and others) installs them with `npx skills add`. In a Claude app, upload a skill folder under Project, Skills; with the Agent SDK, point its skills directory at `skills/`.',
			],
			[
				'What do I get back?',
				'A durable GLB URL (binary glTF 2.0) that imports into Blender, Unity, three.js or any glTF tool, plus a browser link: a viewer for a model, and a pose studio for a rigged avatar. Asset searches return the CDN file and paste-ready code. A cutaway is a permalink at `three.ws/anatomy/<id>`.',
			],
			[
				'Can it turn a photo into a 3D model?',
				'For characters, yes: `create-3d-avatar` accepts a reference image URL and returns a rigged avatar. The free text-to-3D lane for objects is text only; image and multi-view to 3D for objects run on the art-directed lanes in `skills/generate-3d-model/reference.md`.',
			],
			[
				'Can it rig any model?',
				'Auto-rigging adds a humanoid skeleton and skin weights, so it needs a roughly humanoid figure: head, torso, two arms, two legs, standing. Props, furniture and vehicles do not rig meaningfully; use them as static GLBs.',
			],
			[
				'Who can see the models I make?',
				'New models are unlisted. The link works for anyone you share it with, but the model stays out of the public showcase, feeds and search until you publish it from your account, and publishing runs a content check first.',
			],
			[
				'What license do the catalog assets have?',
				'The objects are CC0. Every catalog item carries its own `license` field, so the agent can report it with the file. Models you generate are saved to your account.',
			],
			[
				'How do I update?',
				'Run `npx skills add nirholas/three-ws-3d-skills` again, or in Claude Code run `/plugin marketplace update three-ws-3d`.',
			],
		],
		select: (s) => s.category === '3d/creative' && s.crossPlatformSafe,
	},
	{
		repo: 'three-ws-agent-economy-skills',
		plugin: 'three-ws-agent-economy',
		displayName: 'three.ws Agent Economy Skills',
		description:
			'The money half of three.ws for Claude: run a wallet, pay x402 endpoints, publish and price agent skills in $THREE, hire other agents, and monetize your own API.',
		keywords: ['x402', 'usdc', 'solana', 'wallet', 'payments', 'agent-economy', 'three'],
		category: 'payments',
		tagline: 'Agents that earn and spend, on real rails, with real receipts.',
		select: (s) =>
			s.origin === 'three.ws' &&
			(s.category === 'wallet/payments' || s.category === 'platform/agents'),
	},
];

// data/standalone-mirrors.json is the one list of "which directory is which
// public repo"; REPO_SPECS carries the per-repo skill selection this exporter
// alone needs, so it is checked against the manifest rather than duplicated
// into it (the manifest schema has no room for a select() predicate).
const manifestRepos = new Set(
	JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'standalone-mirrors.json'), 'utf8'))
		.mirrors.filter((m) => m.exporter === 'skill-repos')
		.map((m) => m.repo),
);
for (const spec of REPO_SPECS) {
	if (!manifestRepos.has(spec.repo)) {
		throw new Error(`${spec.repo}: missing from data/standalone-mirrors.json (exporter: "skill-repos")`);
	}
}

// Importable as a library (the tests read REPO_SPECS): only build when this file
// is the entry point.
const invokedDirectly =
	process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) main();

function main() {
	const argv = process.argv.slice(2);
	const CHECK = argv.includes('--check');
	const OWNER = valueOf('--owner') || DEFAULT_OWNER;
	const only = valueOf('--only');
	const outRoot = path.resolve(ROOT, valueOf('--out') || path.join('.data', 'standalone-repos'));

	function valueOf(flag) {
		const i = argv.indexOf(flag);
		return i >= 0 ? argv[i + 1] : null;
	}

	const allSkills = collectSkills();
	const specs = only ? REPO_SPECS.filter((r) => r.repo === only) : REPO_SPECS;
	if (!specs.length) {
		console.error(`no repo spec named "${only}". Known: ${REPO_SPECS.map((r) => r.repo).join(', ')}`);
		process.exit(1);
	}

	const built = [];
	let failed = false;

	for (const spec of specs) {
		const skills = allSkills.filter(spec.select).sort((a, b) => a.name.localeCompare(b.name));
		if (!skills.length) {
			console.error(`${spec.repo}: selects no skills: the predicate no longer matches the pack`);
			failed = true;
			continue;
		}
		for (const skill of skills) {
			const src = path.join(ROOT, skill.path);
			if (!fs.existsSync(path.join(src, 'SKILL.md'))) {
				console.error(`${spec.repo}: ${skill.name} has no SKILL.md at ${skill.path}`);
				failed = true;
			}
		}
		if (failed) continue;

		const dest = CHECK ? path.join(outRoot, spec.repo) : buildSkillRepo({ spec, skills, outRoot, owner: OWNER });
		built.push({ spec, skills, dest });
	}

	if (failed) process.exit(1);

	for (const { spec, skills, dest } of built) {
		console.log(
			`${CHECK ? 'ok' : 'built'}  ${spec.repo}  ${skills.length} skills  ${
				CHECK ? '' : path.relative(ROOT, dest)
			}`.trimEnd(),
		);
		console.log(`        ${skills.map((s) => s.name).join(', ')}`);
	}

	if (CHECK) {
		console.log(`\n${built.length} repo spec(s) resolve against ${allSkills.length} packed skills.`);
		process.exit(0);
	}

	console.log('\nPublish one (owner-gated, run from the generated directory):\n');
	for (const { spec, dest } of built) {
		console.log(`  cd ${path.relative(ROOT, dest)} && git init -b main && git add -A \\`);
		console.log(`    && git commit -m 'feat: ${spec.displayName} for Claude' \\`);
		// Single-quote the description: a double-quoted shell string would expand
		// "$THREE" in any repo blurb that names the coin.
		console.log(
			`    && gh repo create ${OWNER}/${spec.repo} --public --source=. --push --description ${shellQuote(spec.description)}`,
		);
		console.log(`  ${repoSettingsCommand(spec, OWNER)}`);
		console.log('');
	}
	console.log(
		`Users then install with:\n  npx skills add ${OWNER}/${built[0].spec.repo}\n  /plugin marketplace add ${OWNER}/${built[0].spec.repo}`,
	);
}

/**
 * Write one standalone repo into outRoot/<repo> from the selected skills and
 * return its directory. The directory is replaced, so it holds exactly what
 * the repo should ship.
 */
export function buildSkillRepo({ spec, skills, outRoot, owner = DEFAULT_OWNER }) {
	const dest = path.join(outRoot, spec.repo);
	fs.rmSync(dest, { recursive: true, force: true });
	fs.mkdirSync(path.join(dest, '.claude-plugin'), { recursive: true });
	for (const skill of skills) {
		copyTree(path.join(ROOT, skill.path), path.join(dest, 'skills', skill.name));
	}
	write(path.join(dest, '.claude-plugin', 'marketplace.json'), marketplaceJson(spec, owner));
	write(path.join(dest, '.claude-plugin', 'plugin.json'), pluginJson(spec, owner));
	// The listing icon the plugin directory looks for: a square PNG of 512 to 2048 px.
	fs.copyFileSync(path.join(ROOT, 'public', 'pwa-512x512.png'), path.join(dest, '.claude-plugin', 'icon.png'));
	write(path.join(dest, 'README.md'), readme(spec, skills, owner));
	write(path.join(dest, 'AGENTS.md'), agentsMd(spec, skills, owner));
	write(path.join(dest, 'llms.txt'), llmsTxt(spec, skills, owner));
	write(path.join(dest, 'SECURITY.md'), securityMd(spec));
	fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(dest, 'LICENSE'));
	write(path.join(dest, '.gitignore'), 'node_modules/\n.DS_Store\n');
	return dest;
}

/** The `gh repo edit` line that sets the description, homepage and topics a spec declares. */
export function repoSettingsCommand(spec, owner = DEFAULT_OWNER) {
	const topics = (spec.topics || []).map((t) => ` --add-topic ${t}`).join('');
	return `gh repo edit ${owner}/${spec.repo} --description ${shellQuote(spec.description)} --homepage ${specHomepage(spec)} --enable-projects=false --enable-wiki=false${topics}`;
}

// ── helpers ────────────────────────────────────────────────────────────────

function specVersion(spec) {
	return spec.version || '1.0.0';
}

function specHomepage(spec) {
	return spec.homepage || 'https://three.ws';
}

function shellQuote(value) {
	return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function write(file, body) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, body);
}

function copyTree(src, dest) {
	fs.mkdirSync(dest, { recursive: true });
	for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
		if (SKILL_FILES_SKIP.has(entry.name)) continue;
		const from = path.join(src, entry.name);
		const to = path.join(dest, entry.name);
		if (entry.isDirectory()) copyTree(from, to);
		else if (entry.isFile()) fs.copyFileSync(from, to);
	}
}

function pluginBody(spec, OWNER) {
	return {
		name: spec.plugin,
		description: spec.description,
		version: specVersion(spec),
		author: { name: OWNER },
		homepage: specHomepage(spec),
		license: 'Apache-2.0',
		repository: `https://github.com/${OWNER}/${spec.repo}`,
		keywords: spec.keywords,
	};
}

function pluginJson(spec, OWNER) {
	return `${JSON.stringify({ ...pluginBody(spec, OWNER), skills: './skills' }, null, '\t')}\n`;
}

function marketplaceJson(spec, OWNER) {
	return `${JSON.stringify(
		{
			name: spec.plugin,
			owner: { name: OWNER },
			description: spec.description,
			version: specVersion(spec),
			plugins: [
				{
					...pluginBody(spec, OWNER),
					source: './',
					displayName: spec.displayName,
					category: spec.category,
					tags: spec.keywords.slice(0, 4),
				},
			],
		},
		null,
		'\t',
	)}\n`;
}

function readme(spec, skills, OWNER) {
	const rows = skills
		.map((s) => `| \`${s.name}\` | ${s.description.replace(/\|/g, '\\|').replace(/\s+/g, ' ')} |`)
		.join('\n');
	const licenses = [...new Set(skills.map((s) => skillLicense(s)).filter(Boolean))];
	const sections = [
		`# ${spec.displayName}`,
		// The lead is the bold "X is a Y that does Z" sentence; without one the
		// description stands in for it.
		spec.lead ? spec.lead(countWord(skills.length)) : spec.description,
		spec.tagline,
		`Generated from the canonical packs in [${OWNER}/three.ws](https://github.com/${OWNER}/three.ws)
(\`.agents/skills/\`), so these folders are always byte-identical to what the platform
itself ships. Every skill follows the [Agent Skills spec](https://agentskills.io/specification):
a \`SKILL.md\` whose frontmatter \`description\` is the trigger the model reads when
deciding to load it.`,
		`## Install

Any agent runtime that reads the open Agent Skills layout (Claude Code, Codex, Cursor and
others), one command:

\`\`\`bash
npx skills add ${OWNER}/${spec.repo}
\`\`\`

In Claude Code, as a plugin:

\`\`\`
/plugin marketplace add ${OWNER}/${spec.repo}
/plugin install ${spec.plugin}@${spec.plugin}
\`\`\`

Then start a request in plain language. Skills are model-invoked, so you do not have to
name one, but you can: \`/${spec.plugin}:${skills[0].name}\`.

In a Claude app, upload a skill folder under **Project → Skills**. For the Agent SDK,
point its skills directory at \`skills/\`. Or drop a single folder into any project:

\`\`\`bash
cp -r skills/${skills[0].name} ~/my-project/.claude/skills/
\`\`\``,
		spec.setup ? `## Before you start\n\n${spec.setup}` : null,
		`## Skills

| Skill | What it does and when it loads |
| --- | --- |
${rows}`,
		spec.faq?.length ? `## FAQ\n\n${spec.faq.map(([q, a]) => `### ${q}\n\n${a}`).join('\n\n')}` : null,
		`## Links

- Platform: [three.ws](https://three.ws)
- Docs: [three.ws/docs/agent-skills](https://three.ws/docs/agent-skills)
- MCP servers: [three.ws/docs/mcp](https://three.ws/docs/mcp)
- Source of truth: [${OWNER}/three.ws](https://github.com/${OWNER}/three.ws)
- Security: [SECURITY.md](SECURITY.md)`,
		`## License

Apache-2.0. See [LICENSE](LICENSE).${
			licenses.length && !(licenses.length === 1 && licenses[0] === 'Apache-2.0')
				? ` Each skill's \`SKILL.md\` also declares a license in its frontmatter (${licenses.map((l) => `\`${l}\``).join(', ')}).`
				: ''
		}`,
	];
	return `${sections.filter(Boolean).join('\n\n')}\n`;
}

function countWord(n) {
	return ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][n] ?? String(n);
}

/** The `license:` a skill's SKILL.md frontmatter declares, or null. */
function skillLicense(skill) {
	const md = fs.readFileSync(path.join(ROOT, skill.path, 'SKILL.md'), 'utf8');
	const front = md.match(/^---\n([\s\S]*?)\n---/);
	return front?.[1].match(/^license:\s*(\S+)\s*$/m)?.[1] ?? null;
}

function agentsMd(spec, skills, OWNER) {
	const rows = [
		['.claude-plugin/plugin.json', `Claude Code plugin manifest (\`${spec.plugin}\` ${specVersion(spec)})`],
		['.claude-plugin/marketplace.json', 'Marketplace of one plugin, so `/plugin marketplace add` works against this repo'],
		['.claude-plugin/icon.png', 'Listing icon (512x512)'],
		...skills.map((s) => [`skills/${s.name}/`, `The \`${s.name}\` skill: \`SKILL.md\` plus any reference files it loads`]),
		['README.md', 'Install steps, the skill table and the FAQ'],
		['AGENTS.md', 'This file: where to make changes and how to rebuild'],
		['SECURITY.md', 'How to report a vulnerability privately'],
		['llms.txt', 'Index of this repository for AI agents'],
		['LICENSE', 'Apache-2.0'],
	];
	return `# AGENTS.md

This is \`${spec.repo}\`, the ${spec.displayName} plugin (\`${spec.plugin}\` ${specVersion(spec)}): ${countWord(skills.length)} Agent Skills for Claude Code and any runtime that reads the open Agent Skills layout.

## Source of truth

Nothing here is edited by hand. Every file is generated by
[\`scripts/build-standalone-skill-repos.mjs\`](https://github.com/${OWNER}/three.ws/blob/main/scripts/build-standalone-skill-repos.mjs)
in [${OWNER}/three.ws](https://github.com/${OWNER}/three.ws):

- A skill's text: edit \`.agents/skills/<name>/\` there. The copies in \`skills/\` are byte-identical.
- The manifests, README, FAQ, version, description and topics: edit the \`${spec.repo}\` entry of
  \`REPO_SPECS\` in that script.

Then rebuild and copy the output over this repository:

\`\`\`sh
# writes .data/standalone-repos/${spec.repo}
node scripts/build-standalone-skill-repos.mjs --only ${spec.repo}
# checks every skill against the Agent Skills spec
npm run check:skills-spec
\`\`\`

## Layout

| Path | What it is |
| --- | --- |
${rows.map(([p, w]) => `| \`${p}\` | ${w} |`).join('\n')}

## Rules

- Change a skill in the monorepo, never only here, or the next sync overwrites it.
- Bump \`version\` in the spec for every change that ships, and cut a GitHub release with the same tag.
- Skills call the hosted three.ws API. Keep keys in environment variables (\`THREE_WS_API_KEY\`), never in a file.
`;
}

/** llms.txt for a skill repo: what it is, how to install it, one line per skill, and where to read more. */
function llmsTxt(spec, skills, OWNER) {
	const base = `https://github.com/${OWNER}/${spec.repo}`;
	const blob = (p) => `${base}/blob/HEAD/${p}`;
	const oneLine = (t) => t.replace(/\s+/g, ' ').replace(/\s*[\u2013\u2014]\s*/g, ', ').trim();
	const firstSentence = (t) => oneLine(t).match(/^.*?[.!?](?=\s|$)/)?.[0] ?? oneLine(t);
	const count = countWord(skills.length);
	return [
		`# ${spec.displayName}`,
		'',
		`> ${oneLine(spec.description)}`,
		'',
		`${count[0].toUpperCase()}${count.slice(1)} Agent Skills. Each skill is a folder under \`skills/\` with a \`SKILL.md\` that follows the Agent Skills spec (https://agentskills.io/specification); the agent loads it when a request matches its frontmatter \`description\`. The repository is also a Claude Code plugin marketplace of one plugin (\`${spec.plugin}\`). Apache-2.0. Every file is generated from the three.ws monorepo.`,
		'',
		'## Install',
		'',
		`- Any Agent Skills runtime: \`npx skills add ${OWNER}/${spec.repo}\``,
		`- Claude Code: \`/plugin marketplace add ${OWNER}/${spec.repo}\`, then \`/plugin install ${spec.plugin}@${spec.plugin}\``,
		'',
		'## Skills',
		'',
		...skills.map((s) => `- [${s.name}](${blob(`skills/${s.name}/SKILL.md`)}): ${firstSentence(s.description)}`),
		'',
		'## Docs',
		'',
		`- [README](${blob('README.md')}): install, skills and FAQ`,
		`- [Install](${blob('README.md')}#install)`,
		...(spec.setup ? [`- [Before you start](${blob('README.md')}#before-you-start): which skills need an account`] : []),
		`- [Skills](${blob('README.md')}#skills)`,
		...(spec.faq?.length ? [`- [FAQ](${blob('README.md')}#faq)`] : []),
		`- [AGENTS.md](${blob('AGENTS.md')}): guidance for coding agents`,
		'- [Agent Skills docs](https://three.ws/docs/agent-skills)',
		'- [three.ws MCP servers](https://three.ws/docs/mcp)',
		'',
		'## Project',
		'',
		`- [Source](${base})`,
		`- [Issues](${base}/issues)`,
		`- [Homepage](${specHomepage(spec)})`,
		`- [three.ws](https://three.ws): the platform this is part of; the source of truth is [${OWNER}/three.ws](https://github.com/${OWNER}/three.ws)`,
		`- [All repositories by ${OWNER}](https://github.com/${OWNER}/${OWNER}#readme)`,
		'',
	].join('\n');
}

function securityMd(spec) {
	return `# Security policy

Do not open a public issue for a vulnerability. Report it privately, either way:

- GitHub: **Security, Report a vulnerability** on this repository.
- Email: [security@three.ws](mailto:security@three.ws). The disclosure policy is at
  [three.ws/trust](https://three.ws/trust#disclosure).

Include the \`${spec.plugin}\` version you have installed, the agent and its version, and the steps to reproduce.

## Scope

This repository has no executable code: it is Markdown skills and JSON manifests. The skills
tell an agent to call the hosted three.ws API (\`https://three.ws/api/...\`) with \`curl\` or
MCP, sending the user's API key from an environment variable. A skill that would lead an agent
to leak that key, send it to another host, or run something the user did not ask for is in
scope.

The three.ws API, its sign-in and the files it generates are run by three.ws, and reports about
them use the same channels. Only the latest version receives fixes.
`;
}
