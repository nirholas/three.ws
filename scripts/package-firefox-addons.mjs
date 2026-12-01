#!/usr/bin/env node
// Build both MV3 extensions for Firefox Add-ons (AMO) and write upload-ready
// zips to dist/firefox/:
//
//   three-ws-walk-avatar-<version>.zip          the add-on (version from package.json)
//   three-ws-walk-avatar-<version>-source.zip   source + build steps (AMO requires it
//                                               for bundled code)
//   three-ws-checkout-companion-<version>.zip   the add-on (plain sources, no bundler)
//
// Every package passes Mozilla's own linter (addons-linter, through web-ext:
// the validator AMO runs on upload) with zero errors, and the source package is
// proven to rebuild the exact add-on, byte for byte, before this exits 0.
//
//   npm run package:firefox              # build, lint, zip, verify the source package
//   npm run package:firefox -- --no-lint # skip the linter (it is fetched with npx)
import { execFileSync } from 'node:child_process';
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildFirefoxTarget } from '../extensions/firefox/build.mjs';
import { TARGETS } from '../extensions/firefox/targets.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const OUT_DIR = join(root, 'dist', 'firefox');
// Pinned so a linter release can never change what passes between two runs.
export const WEB_EXT_VERSION = '10.8.0';

const READABILITY = {
	version: '0.5.0',
	sha256: '61521a78d29e60def9623a14ebcc5a54aff88c61fd11326d7c016478a4f23047',
	url: 'https://registry.npmjs.org/@mozilla/readability/-/readability-0.5.0.tgz',
};

function zipDir(dir, zipPath) {
	rmSync(zipPath, { force: true });
	// -X drops extra file attributes; manifest.json ends up at the zip root.
	execFileSync('zip', ['-X', '-r', '-q', zipPath, '.'], { cwd: dir });
	return statSync(zipPath).size;
}

function listFiles(dir, base = dir) {
	return readdirSync(dir, { withFileTypes: true })
		.flatMap((e) => (e.isDirectory() ? listFiles(join(dir, e.name), base) : [relative(base, join(dir, e.name))]))
		.sort();
}

/** Run addons-linter on a built directory. Throws on any error; returns the warnings. */
export function lintAddon(dir, label) {
	let raw;
	try {
		raw = execFileSync(
			'npx',
			['--yes', `web-ext@${WEB_EXT_VERSION}`, 'lint', '--source-dir', dir, '--output', 'json', '--no-config-discovery'],
			{ cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 },
		);
	} catch (err) {
		// web-ext exits non-zero when the linter reports errors; the JSON is still on stdout.
		raw = err.stdout || '';
		if (!raw.trim()) throw new Error(`${label}: web-ext lint failed to run: ${err.stderr || err.message}`);
	}
	const report = JSON.parse(raw.slice(raw.indexOf('{')));
	if (report.errors.length) {
		const lines = report.errors.map((e) => `  ${e.code} ${e.file || ''}:${e.line || ''} ${e.message}`);
		throw new Error(`${label}: addons-linter reported ${report.errors.length} error(s):\n${lines.join('\n')}`);
	}
	return report.warnings;
}

function sourceReadme({ name, version, esbuildVersion }) {
	return `# three.ws Walk Avatar ${version}: source for Firefox Add-ons review

This archive rebuilds the submitted add-on exactly. The add-on's JavaScript is
bundled (not minified) with esbuild; every input is in this archive.

## Build

Requirements: any OS with Node.js 20 or newer and npm (built here with Node
${process.version.replace(/^v/, '')}). Nothing else is needed.

\`\`\`sh
npm install
npm run build
\`\`\`

The add-on is written to \`dist/\`. Its files are byte-identical to the
uploaded package.

## What is in here

- \`extensions/${name}/\`: the extension source. \`build.config.json\` lists the
  bundled entrypoints and the files copied verbatim.
- \`extensions/firefox/build.mjs\`: the build (esbuild ${esbuildVersion}, pinned
  in \`package.json\`). \`manifest.mjs\` turns the Chromium manifest into the
  Firefox one; \`targets.mjs\` holds the add-on id and the data consent block.

## Third-party code

\`extensions/${name}/vendor/readability.js\` is Mozilla Readability
${READABILITY.version} (\`Readability.js\` from \`@mozilla/readability\`),
unmodified. SHA-256: \`${READABILITY.sha256}\`.
Upstream: ${READABILITY.url}
License: Apache-2.0 (\`vendor/LICENSE-readability.txt\`).
`;
}

/** Stage, zip and prove the AMO source package for a bundled target. */
function writeSourcePackage(name, version, builtDir) {
	const target = TARGETS[name];
	const esbuildVersion = JSON.parse(readFileSync(join(root, 'node_modules', 'esbuild', 'package.json'), 'utf8')).version;
	const stage = mkdtempSync(join(tmpdir(), `amo-src-${name}-`));
	try {
		cpSync(join(root, target.source), join(stage, target.source), {
			recursive: true,
			// Store screenshots are listing art, not part of the add-on.
			filter: (p) => !p.includes(`${target.source}/store-assets`),
		});
		for (const f of ['build.mjs', 'manifest.mjs', 'targets.mjs']) {
			cpSync(join(root, 'extensions', 'firefox', f), join(stage, 'extensions', 'firefox', f));
		}
		cpSync(join(root, 'LICENSE'), join(stage, 'LICENSE'));
		writeFileSync(
			join(stage, 'package.json'),
			JSON.stringify(
				{
					name: `three-ws-${name}-firefox-source`,
					version,
					private: true,
					// The extension sources are ES modules; same module type as the
					// monorepo, so esbuild reads them identically in both places.
					type: 'module',
					license: 'Apache-2.0',
					engines: { node: '>=20' },
					scripts: { build: `node extensions/firefox/build.mjs ${name} dist --version ${version}` },
					devDependencies: { esbuild: esbuildVersion },
				},
				null,
				'\t',
			) + '\n',
		);
		writeFileSync(join(stage, 'SOURCE.md'), sourceReadme({ name, version, esbuildVersion }));

		const zipPath = join(OUT_DIR, `three-ws-${name}-${version}-source.zip`);
		const bytes = zipDir(stage, zipPath);
		verifySourceRebuild(zipPath, name, version, builtDir);
		return { zip: zipPath, bytes };
	} finally {
		rmSync(stage, { recursive: true, force: true });
	}
}

// Unzip the source package into a clean directory and rebuild from it with the
// pinned esbuild (linked from this checkout, same version), then demand the
// output match the add-on file for file and byte for byte.
function verifySourceRebuild(zipPath, name, version, builtDir) {
	const dir = mkdtempSync(join(tmpdir(), `amo-rebuild-${name}-`));
	try {
		execFileSync('unzip', ['-q', zipPath, '-d', dir]);
		symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
		execFileSync('node', ['extensions/firefox/build.mjs', name, 'dist', '--version', version], {
			cwd: dir,
			stdio: 'pipe',
		});
		const rebuilt = join(dir, 'dist');
		const a = listFiles(builtDir);
		const b = listFiles(rebuilt);
		if (a.join('\n') !== b.join('\n')) {
			throw new Error(`${name}: source package rebuilds a different file set:\n  package: ${a.join(', ')}\n  rebuilt: ${b.join(', ')}`);
		}
		for (const f of a) {
			if (!readFileSync(join(builtDir, f)).equals(readFileSync(join(rebuilt, f)))) {
				throw new Error(`${name}: source package rebuilds ${f} differently`);
			}
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

export async function packageFirefoxAddons({ lint = true, log = console.log } = {}) {
	rmSync(OUT_DIR, { recursive: true, force: true });
	mkdirSync(OUT_DIR, { recursive: true });
	const pkgVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
	const results = [];

	for (const [name, target] of Object.entries(TARGETS)) {
		const dir = join(OUT_DIR, name);
		// Walk Avatar ships the platform version on every store (as the Chromium
		// prod build does); Checkout Companion versions itself in its manifest.
		const manifest = await buildFirefoxTarget(name, dir, { version: target.bundled ? pkgVersion : undefined });
		const warnings = lint ? lintAddon(dir, name) : null;
		const zip = join(OUT_DIR, `three-ws-${name}-${manifest.version}.zip`);
		const result = { name, id: target.id, version: manifest.version, dir, zip, bytes: zipDir(dir, zip), warnings };
		if (target.bundled) result.source = writeSourcePackage(name, manifest.version, dir);
		results.push(result);
	}

	log('\nFirefox Add-ons packages:');
	for (const r of results) {
		log(`  ${r.name} ${r.version} (${r.id})`);
		log(`    add-on: ${relative(root, r.zip)} (${r.bytes} bytes)`);
		if (r.source) log(`    source: ${relative(root, r.source.zip)} (${r.source.bytes} bytes, rebuild verified byte-identical)`);
		if (r.warnings) {
			log(`    addons-linter: 0 errors, ${r.warnings.length} warning(s)`);
			for (const w of r.warnings) log(`      ${w.code} ${w.file || 'manifest'}${w.line ? ':' + w.line : ''}`);
		} else {
			log('    addons-linter: skipped (--no-lint)');
		}
	}
	return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	await packageFirefoxAddons({ lint: !process.argv.includes('--no-lint') });
}
