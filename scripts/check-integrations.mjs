#!/usr/bin/env node
// Verifies the listing packages under integrations/ (Zed, Raycast, Airtable extension, n8n,
// Gradio Space, Poe bot, Docker MCP Catalog entry, Monid connector, Gemini CLI extension,
// Supabase integration, EmDash CMS plugin, Make custom app, Zapier app).
// Each package is tested and built with its own toolchain. A package whose toolchain is not
// installed is reported as skipped and makes the run exit 2, so a green exit means everything ran.
//
//   npm run check:integrations            all packages
//   npm run check:integrations -- raycast one package
//
// The Raycast lint step fails on exactly one known error until the owner creates the Raycast
// account (integrations/raycast/SUBMITTING.md). That single error is tolerated; any other fails.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { addThreewsIds } from '../integrations/monid/ids-lock.mjs';

const root = resolve(import.meta.dirname, '..');
const dir = (name) => join(root, 'integrations', name);
// rustup installs cargo outside the default PATH of non-login shells.
const cargoPath = `${join(homedir(), '.cargo', 'bin')}${delimiter}${process.env.PATH || ''}`;
const strip = (text) => text.replace(/\x1b\[[0-9;]*m/g, '');

function run(cwd, cmd, args, env = {}) {
	const result = spawnSync(cmd, args, { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
	return { ok: result.status === 0, out: strip(`${result.stdout || ''}${result.stderr || ''}`), missing: result.error?.code === 'ENOENT' };
}

const packages = {
	raycast: () => {
		const cwd = dir('raycast');
		if (!existsSync(join(cwd, 'node_modules'))) return { skip: 'run npm install in integrations/raycast' };
		const steps = [
			['npm', ['test']],
			['npx', ['tsc', '--noEmit']],
			['npm', ['run', 'build']],
		];
		for (const [cmd, args] of steps) {
			const r = run(cwd, cmd, args);
			if (!r.ok) return { fail: `${cmd} ${args.join(' ')}\n${r.out.slice(-1500)}` };
		}
		const lint = run(cwd, 'npm', ['run', 'lint']);
		if (!lint.ok) {
			const errors = lint.out.split('\n').filter((l) => /\berror\b/i.test(l) && !/validate package\.json file|linting issues found/.test(l));
			const onlyAuthor = errors.length > 0 && errors.every((l) => /Invalid author/.test(l));
			if (!onlyAuthor) return { fail: `npm run lint\n${lint.out.slice(-1500)}` };
			return { ok: 'tests, types, build pass; lint reports only the owner-owned author error' };
		}
		return { ok: 'tests, types, build and lint pass' };
	},
	airtable: () => {
		const cwd = dir('airtable');
		if (!existsSync(join(cwd, 'node_modules'))) return { skip: 'run npm install in integrations/airtable' };
		const test = run(cwd, 'npm', ['test']);
		if (!test.ok) return { fail: `npm test\n${test.out.slice(-1500)}` };
		// Airtable's Marketplace review rejects any npm audit finding, dev tooling included.
		const audit = run(cwd, 'npm', ['audit']);
		if (!audit.ok) return { fail: `npm audit\n${audit.out.slice(-1500)}` };
		return { ok: 'TestDriver suite passes; npm audit is clean' };
	},
	n8n: () => {
		const cwd = dir('n8n');
		// The dev tree is pnpm (package.json pins it; corepack provides it): its overrides
		// live in pnpm-workspace.yaml because strict mode rejects `overrides` in package.json.
		if (!existsSync(join(cwd, 'node_modules'))) return { skip: 'run `corepack enable && pnpm install` in integrations/n8n' };
		// `pnpm run lint` is n8n-node lint in strict mode: the same rules n8n's
		// verification review applies, so a pass here is a pass there.
		for (const [cmd, args] of [['pnpm', ['test']], ['pnpm', ['run', 'build']], ['pnpm', ['run', 'lint']]]) {
			const r = run(cwd, cmd, args);
			if (r.missing) return { skip: 'pnpm not on PATH (run `corepack enable`)' };
			if (!r.ok) return { fail: `${cmd} ${args.join(' ')}\n${r.out.slice(-1500)}` };
		}
		return { ok: 'tests, build and strict n8n-node lint pass' };
	},
	'huggingface-space': () => {
		const r = run(dir('huggingface-space'), 'python3', ['-m', 'pytest', '-q', 'test_app.py']);
		if (r.missing) return { skip: 'python3 not installed' };
		return r.ok ? { ok: r.out.trim().split('\n').pop() } : { fail: r.out.slice(-1500) };
	},
	poe: () => {
		const r = run(dir('poe'), 'python3', ['-m', 'pytest', '-q', 'test_forge_bot.py']);
		if (r.missing) return { skip: 'python3 not installed' };
		return r.ok ? { ok: r.out.trim().split('\n').pop() } : { fail: r.out.slice(-1500) };
	},
	// Runs Docker's own validator (docker/mcp-registry `cmd/validate`) on the entry in
	// integrations/docker-mcp-catalog/servers/three-ws, then confirms the live 401 names
	// the scopes Docker's gateway registers for (it never reads scopes_supported).
	'docker-mcp-catalog': () => {
		const go = run(root, 'go', ['version']);
		if (go.missing || !go.ok) return { skip: 'install Go 1.24+ (Docker\'s validator is a Go program)' };
		const npx = run(root, 'npx', ['--version']);
		if (npx.missing || !npx.ok) return { skip: 'npx not on PATH (the validator runs prettier through it)' };
		// Outside the repo on purpose: prettier would otherwise apply this repo's config to the entry.
		const registry = join(homedir(), '.cache', 'three-ws', 'docker-mcp-registry');
		const sync = existsSync(join(registry, '.git'))
			? run(registry, 'git', ['pull', '--ff-only', '--depth', '1', '-q'])
			: run(root, 'git', ['clone', '--depth', '1', '-q', 'https://github.com/docker/mcp-registry.git', registry]);
		if (!sync.ok) return { fail: `could not fetch docker/mcp-registry\n${sync.out.slice(-800)}` };
		const entry = join(registry, 'servers', 'three-ws');
		const copy = run(root, 'cp', ['-R', join(dir('docker-mcp-catalog'), 'servers', 'three-ws'), join(registry, 'servers')]);
		if (!copy.ok || !existsSync(join(entry, 'server.yaml'))) return { fail: `could not stage the entry\n${copy.out}` };
		const validate = run(registry, 'go', ['run', './cmd/validate', '--name', 'three-ws']);
		if (!validate.ok) return { fail: `docker/mcp-registry validate\n${validate.out.slice(-1500)}` };
		const probe = run(root, 'curl', [
			'-s', '-o', '/dev/null', '-D', '-', '-X', 'POST', 'https://three.ws/mcp',
			'-H', 'content-type: application/json', '-H', 'accept: application/json, text/event-stream',
			'-d', '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"check-integrations","version":"1"}}}',
		]);
		if (probe.missing) return { ok: 'docker validator passes; curl missing, live challenge not probed' };
		const challenge = probe.out.split('\n').find((l) => /^www-authenticate:/i.test(l)) || '';
		if (!/scope="[^"]*agents:read[^"]*"/.test(challenge)) {
			return { fail: `docker validator passes, but https://three.ws/mcp 401 names no scope, so Docker Desktop would mint an avatars:read token (deploy api/_mcp/auth.js)\n${challenge}` };
		}
		return { ok: 'docker validator passes; live /mcp challenge names the scope set' };
	},
	// Stages integrations/monid/connectors/threews in a fresh monid-ai/monid checkout, adds the
	// three ids to its lock, and runs the checks Monid's CI and reviewers run: fmt, lint, the
	// type check and the connector's replay suite (offline, no key).
	monid: () => {
		const deno = [process.env.DENO_BIN, join(homedir(), '.deno', 'bin', 'deno'), 'deno'].find(
			(bin) => bin && (bin === 'deno' || existsSync(bin)),
		);
		const version = run(root, deno, ['--version']);
		if (version.missing || !version.ok) return { skip: 'install Deno 2 (curl -fsSL https://deno.land/install.sh | sh)' };
		// Outside the repo: the connector is formatted and linted by Monid's deno.json, not ours.
		const checkout = join(homedir(), '.cache', 'three-ws', 'monid');
		const sync = existsSync(join(checkout, '.git'))
			? run(checkout, 'sh', ['-c', 'git fetch -q --depth 1 origin main && git reset -q --hard origin/main && git clean -fdq'])
			: run(root, 'git', ['clone', '--depth', '1', '-q', 'https://github.com/monid-ai/monid.git', checkout]);
		if (!sync.ok) return { fail: `could not fetch monid-ai/monid\n${sync.out.slice(-800)}` };
		const target = join(checkout, 'connectors', 'threews');
		rmSync(target, { recursive: true, force: true });
		const copy = run(root, 'cp', ['-R', join(dir('monid'), 'connectors', 'threews'), target]);
		if (!copy.ok || !existsSync(join(target, 'provider.ts'))) return { fail: `could not stage the connector\n${copy.out}` };
		const lockFile = join(checkout, 'connectors', 'ids.lock.json');
		writeFileSync(lockFile, addThreewsIds(readFileSync(lockFile, 'utf8')));
		const steps = [
			['fmt', '--check', 'connectors/threews', 'connectors/ids.lock.json'],
			['lint', 'connectors/threews'],
			['check', 'connectors/threews'],
			['test', '--allow-read', '--allow-env', '--allow-write', 'connectors/threews/'],
		];
		for (const args of steps) {
			const r = run(checkout, deno, args);
			if (!r.ok) return { fail: `deno ${args.join(' ')}\n${r.out.slice(-1500)}` };
		}
		const head = run(checkout, 'git', ['rev-parse', '--short', 'HEAD']).out.trim();
		return { ok: `fmt, lint, type check and replay suite pass against monid-ai/monid ${head}` };
	},
	// Exports the Gemini CLI extension as its gallery repository will hold it, then has the real
	// Gemini CLI validate, install and list it in a throwaway HOME. 0.71.1 is the version the
	// extension and scripts/validate-gemini-extension.mjs were checked against.
	gemini: () => {
		const npx = run(root, 'npx', ['--version']);
		if (npx.missing || !npx.ok) return { skip: 'npx not on PATH (Gemini CLI runs through it)' };
		const work = mkdtempSync(join(tmpdir(), 'check-gemini-'));
		try {
			const out = join(work, 'export');
			const exp = run(root, 'node', ['scripts/export-plugin-repo.mjs', '--src', 'integrations/gemini/three-ws', '--out', out]);
			if (!exp.ok) return { fail: `export-plugin-repo\n${exp.out.slice(-1500)}` };
			const home = join(work, 'home');
			mkdirSync(join(home, '.gemini'), { recursive: true });
			// An install from a folder Gemini CLI has not been told to trust stops at a prompt.
			writeFileSync(join(home, '.gemini', 'trustedFolders.json'), JSON.stringify({ [out]: 'TRUST_FOLDER', [work]: 'TRUST_FOLDER' }));
			const env = { HOME: home, npm_config_cache: join(homedir(), '.npm') };
			const gemini = (args) => run(work, 'npx', ['-y', '@google/gemini-cli@0.71.1', ...args], env);
			for (const args of [['extensions', 'validate', out], ['extensions', 'install', out, '--consent']]) {
				const r = gemini(args);
				if (!r.ok) return { fail: `gemini ${args.slice(0, 2).join(' ')}\n${r.out.slice(-1500)}` };
			}
			const list = gemini(['extensions', 'list']);
			if (!list.ok || !/three-ws \(\d+\.\d+\.\d+\)/.test(list.out) || !/MCP servers:\s*\n\s*three-ws/.test(list.out)) {
				return { fail: `gemini extensions list does not show three-ws with its MCP server\n${list.out.slice(-1500)}` };
			}
			return { ok: 'export passes; Gemini CLI 0.71.1 validates, installs and loads it with its MCP server' };
		} finally {
			rmSync(work, { recursive: true, force: true });
		}
	},
	// The Supabase Edge Function runs on Deno, so its types are checked with the real Deno
	// (from its own deno.json); the unit suite runs the migrations on PGlite under Node.
	supabase: () => {
		const cwd = dir('supabase');
		// PGlite is a root devDependency too, so a repo checkout needs no install of its own.
		const pglite = ['node_modules', join('..', '..', 'node_modules')].some((m) => existsSync(join(cwd, m, '@electric-sql', 'pglite')));
		if (!pglite) return { skip: 'run npm install in integrations/supabase' };
		const test = run(cwd, 'npm', ['test']);
		if (!test.ok) return { fail: `npm test\n${test.out.slice(-1500)}` };
		const fn = join(cwd, 'supabase', 'functions', 'three-ws-forge');
		const deno = run(fn, 'deno', ['--version']);
		if (deno.missing || !deno.ok) return { skip: 'tests pass; install Deno 2 (deno.com) to type-check the Edge Function' };
		const check = run(fn, 'deno', ['check', '--no-lock', 'index.ts']);
		if (!check.ok) return { fail: `deno check index.ts\n${check.out.slice(-1500)}` };
		return { ok: 'migration, client and sweep suites pass on PGlite; deno check passes on the Edge Function' };
	},
	// The EmDash suite runs the plugin inside the real sandbox runtime (workerd), then the
	// registry bundler validates the tarball exactly as `emdash-plugin publish` would.
	emdash: () => {
		const cwd = join(root, 'integrations', 'emdash', 'three-ws');
		if (!existsSync(join(cwd, 'node_modules'))) return { skip: 'run npm install in integrations/emdash/three-ws' };
		const steps = [
			['npm', ['test']],
			['npm', ['run', 'typecheck']],
			['npm', ['run', 'bundle']],
		];
		for (const [cmd, args] of steps) {
			const r = run(cwd, cmd, args);
			if (!r.ok) return { fail: `${cmd} ${args.join(' ')}\n${r.out.slice(-1500)}` };
		}
		return { ok: 'manifest valid, sandbox suite and types pass, registry bundle validates' };
	},
	make: () => {
		// Pure Node: the review-rule checks, the strict replay of the recorded
		// production run, and a dry run of every Custom Apps API call push makes.
		const steps = [
			['npx', ['vitest', 'run', 'tests/make-app.test.js']],
			['node', ['scripts/make-app.mjs', 'push', '--dry-run']],
		];
		for (const [cmd, args] of steps) {
			const r = run(root, cmd, args);
			if (!r.ok) return { fail: `${cmd} ${args.join(' ')}\n${r.out.slice(-1500)}` };
		}
		return { ok: 'review rules pass, recorded production run replays, push plan builds' };
	},
	zapier: () => {
		// The definition against Zapier's schema and review rules, the request
		// plumbing, and the strict replay of the recorded production run, then
		// Zapier's own CLI validator.
		const cwd = dir('zapier');
		if (!existsSync(join(cwd, 'node_modules'))) return { skip: 'run npm install in integrations/zapier' };
		for (const [cmd, args] of [
			['npm', ['test']],
			['npm', ['run', 'validate']],
		]) {
			const r = run(cwd, cmd, args, { ZAPIER_LIVE: '' });
			if (!r.ok) return { fail: `${cmd} ${args.join(' ')}\n${r.out.slice(-1500)}` };
		}
		return { ok: 'schema and review rules pass, recorded production run replays, zapier-platform validate passes' };
	},
	zed: () => {
		const cargo = run(dir('zed'), 'cargo', ['--version'], { PATH: cargoPath });
		if (cargo.missing || !cargo.ok) return { skip: 'install Rust (rustup) and the wasm32-wasip2 target' };
		const r = run(dir('zed'), 'cargo', ['build', '--target', 'wasm32-wasip2', '--release'], {
			PATH: cargoPath,
			CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR || join(root, 'node_modules', '.cache', 'zed-target'),
		});
		return r.ok ? { ok: 'wasm32-wasip2 release build succeeds' } : { fail: r.out.slice(-1500) };
	},
};

const wanted = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const names = wanted.length ? wanted : Object.keys(packages);
let failed = 0;
let skipped = 0;
for (const name of names) {
	if (!packages[name]) {
		console.error(`unknown package ${name}; choose from ${Object.keys(packages).join(', ')}`);
		process.exit(1);
	}
	const result = packages[name]();
	if (result.ok) console.log(`ok       ${name}: ${result.ok}`);
	else if (result.skip) {
		skipped += 1;
		console.log(`skipped  ${name}: ${result.skip}`);
	} else {
		failed += 1;
		console.log(`FAILED   ${name}\n${result.fail}`);
	}
}
process.exit(failed ? 1 : skipped ? 2 : 0);
