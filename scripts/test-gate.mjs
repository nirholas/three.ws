#!/usr/bin/env node
/**
 * Critical-path test gate for the deploy build.
 *
 * GitHub Actions is unavailable on this account, so the Vercel deploy build is
 * the only automated checkpoint (see scripts/build-vercel.mjs). The full vitest
 * suite (`npm test`) drives a real browser via Playwright and includes specs
 * that need live DB/RPC credentials — too heavy and too environment-dependent to
 * gate every deploy on. This runs a curated subset of fast, offline-safe,
 * mock-backed unit tests that cover the highest-consequence logic — money-path
 * confirmation handling, the HTTP cache/error boundary, custody spend guards,
 * payment verification — so a regression in any of them FAILS THE DEPLOY instead
 * of shipping silently.
 *
 * It also holds the coding-agent plugins to the server they connect. The plugin
 * manifests, README tool tables and bundled skills ship from this repository, and
 * /mcp/3d picks its tools from the registry by rule, so either side can change
 * without the other. Two drift checks run first and stop the gate in seconds
 * (tool tables in the Cursor, Grok Build and Claude Code plugin READMEs against
 * the registry, manifests against Cursor's schemas and the server they name),
 * then the plugin tests run with the rest.
 *
 * The same fast pre-test step keeps retired provider branding out of the
 * homepage and landing-page head metadata (scripts/check-landing-meta.mjs): a
 * `watsonx` or `Granite` in a <title>, <meta> or the catalog value one points at
 * fails the gate, so a stale X card or search snippet cannot ship again.
 *
 * Keep this list tight and green-offline. When you add a unit test that protects
 * a money/auth invariant and runs without external credentials, add it here.
 * Anything needing a live DB/RPC/browser belongs in `npm test`, not the gate.
 */
import { execFile, execFileSync } from 'child_process';
import { createRequire } from 'module';
import { existsSync } from 'fs';
import { resolve, dirname, join } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Resolve vitest's CLI entry through Node module resolution rather than relying
// on the `.bin/vitest` shim (or `npx`'s PATH lookup). Vercel restores a cached
// `node_modules` between builds but does NOT always recreate the `.bin/`
// symlinks — so the vitest *package* is present while `.bin/vitest` is missing,
// and `npx vitest` dies with "vitest: not found" in <1s, failing every deploy
// even though no test regressed. `node <pkg>/vitest.mjs` needs only the package
// directory, which survives the cache intact, so it is immune to the stripped
// bin. If the package itself is genuinely absent the install is broken and the
// deploy SHOULD fail — that case throws below with a clear message.
function resolveVitestCli() {
	const require = createRequire(import.meta.url);
	const pkgJsonPath = require.resolve('vitest/package.json');
	const bin = require(pkgJsonPath).bin;
	const rel = typeof bin === 'string' ? bin : bin?.vitest;
	if (!rel) throw new Error('vitest package.json has no `bin.vitest` entry');
	return join(dirname(pkgJsonPath), rel);
}

const GATE_TESTS = [
	'tests/solana-confirm.test.js',        // reverted-tx → throw (no false-success money path)
	'tests/http-cache-control.test.js',    // cache/no-store boundary; errors never cached
	'tests/agent-custody-guards.test.js',  // custodial ownership / spend guards
	'tests/agent-wallet-vanity.test.js',   // vanity flow guards
	'tests/api/x402.test.js',              // x402 payment manifest/verify surface
	'tests/api/three-token-leaderboard.test.js', // holder snapshot read path
	'tests/api/healthz.test.js',           // smoke
	'tests/mcp-3d-suite.test.js',          // /mcp/3d: which tools, no spend surface, sign-in never payment
	'tests/mcp-3d-models.test.js',         // /mcp/3d: the account's models, opt-in delete with preview, the viewer widget
	'tests/mcp-3d-sources.test.js',        // /mcp/3d proxied + mounted sets: breaker, timeouts, sessions, account scoping
	'tests/cursor-plugin.test.js',         // plugin manifest, server URL, skills identical to their source
	'tests/cursor-plugin-validate.test.js', // the validator names each thing Cursor's review would bounce
	'tests/cursor-plugin-export.test.js',  // the marketplace export builds, validates and is reproducible
	'tests/claude-plugin-3d.test.js',      // Claude Code plugin 2.0.0: only /mcp/3d, skills identical to their source
];

// Read by the tests or checks above but not test files themselves, so a build
// context that strips them fails with an unrelated-looking error.
const GATE_SUPPORT = [
	'tests/setup.home-seam.js',            // vitest.config.js setupFiles
	'tests/setup.llm-cooldowns.js',        // vitest.config.js setupFiles
	'tests/_helpers/home-instance.js',     // imported by setup.home-seam.js
	'tests/fixtures/cursor-plugin/plugin.schema.json',
	'tests/fixtures/cursor-plugin/marketplace.schema.json',
];

// Offline scripts that compare what the plugins ship with what the server serves.
// The first is `npm run check:plugin-tools`, called through node for the same
// reason vitest is: no dependency on npm or `.bin` in the build context.
const DRIFT_CHECKS = [
	{ label: 'plugin tool tables', args: ['scripts/build-plugin-tool-tables.mjs', '--check'] },
	{ label: 'Cursor marketplace and plugin manifests', args: ['scripts/validate-cursor-plugin.mjs'] },
	{ label: 'landing-page metadata (no watsonx / Granite)', args: ['scripts/check-landing-meta.mjs'] },
];

// The exporter builds its CHANGELOG and commit from git history, so its test
// cannot run in a checkout that has no .git (an exported tarball). Say so
// instead of failing on a missing repository. Only a missing .git counts: any
// other git failure still fails the test.
const NEEDS_GIT = 'tests/cursor-plugin-export.test.js';

// deploy/oracle/up.sh builds each release from a full git checkout, so every
// gate file should be present. If one is missing (deleted or renamed without
// updating the lists below), vitest would just print a cryptic "No test files
// found" and exit 1, indistinguishable from a real regression. Detect it
// ourselves and fail with a message that names the file and the fix.
const missing = [...GATE_TESTS, ...GATE_SUPPORT].filter((t) => !existsSync(resolve(ROOT, t)));
if (missing.length) {
	console.error(`[test-gate] ✗ ${missing.length} gate file(s) absent from the build context:`);
	for (const m of missing) console.error(`[test-gate]     ${m}`);
	console.error('[test-gate]   Restore each file, or update GATE_TESTS and GATE_SUPPORT in scripts/test-gate.mjs to match.');
	process.exit(1);
}

const seconds = (since) => `${((Date.now() - since) / 1000).toFixed(1)}s`;

function runCheck({ label, args }) {
	const start = Date.now();
	return new Promise((done) => {
		execFile(process.execPath, args, { cwd: ROOT, env: process.env, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
			console.log(`[test-gate] ${err ? '✗' : '✓'} ${label} (${seconds(start)})`);
			if (err) console.error(`${stdout}${stderr}`.trimEnd() || err.message);
			done(!err);
		});
	});
}

// Both run before a verdict, so one pass reports every kind of drift.
console.log(`[test-gate] running ${DRIFT_CHECKS.length} drift checks…`);
const checks = await Promise.all(DRIFT_CHECKS.map(runCheck));
if (checks.includes(false)) {
	console.error('[test-gate] ✗ drift checks failed (details above), blocking deploy');
	process.exit(1);
}

const tests = GATE_TESTS.filter((t) => t !== NEEDS_GIT || existsSync(resolve(ROOT, '.git')));
if (tests.length < GATE_TESTS.length) console.warn(`[test-gate] ! SKIPPED ${NEEDS_GIT}: no .git here, and the export is built from git history`);

let vitestCli;
try {
	vitestCli = resolveVitestCli();
} catch (err) {
	// The vitest package could not be resolved at all — a genuinely broken
	// install, not a code regression. Fail the deploy loudly rather than skip the
	// only automated checkpoint: a silent pass here would let a real money/auth
	// regression ship unguarded.
	console.error(`[test-gate] ✗ cannot resolve the vitest runner: ${err.message}`);
	console.error('[test-gate]   the test runner is missing from node_modules — the install is broken; blocking deploy');
	process.exit(1);
}

const testsStart = Date.now();
console.log(`[test-gate] running ${tests.length} critical-path test files…`);
try {
	execFileSync(process.execPath, [vitestCli, 'run', ...tests], {
		cwd: ROOT,
		stdio: 'inherit',
		env: process.env,
	});
	console.log(`[test-gate] ✓ all critical-path tests passed (${seconds(testsStart)})`);
} catch {
	console.error('[test-gate] ✗ critical-path tests failed, blocking deploy');
	process.exit(1);
}
