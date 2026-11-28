// scripts/build-forge-extension.mjs: bundle the three.ws Forge extension
// (extensions/forge) for load-unpacked testing or Chrome Web Store upload.
//
//   node scripts/build-forge-extension.mjs          dev build, with source maps
//   node scripts/build-forge-extension.mjs --prod   minified, checked, zipped
//
// Output: extensions/forge/dist/unpacked/ (load unpacked from here) and, with
// --prod, extensions/forge/dist/three-ws-forge-<version>.zip (upload this to the
// Web Store). It deliberately stays out of the site's dist/: the site build's
// closeBundle plugins walk every .html file under dist/ and inject site scripts
// into them, which would break an extension page living there.
// three.js is bundled into the popup so nothing is ever loaded from a remote
// origin, which the Web Store's MV3 remote-code policy requires.

import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'extensions', 'forge');
const out = join(src, 'dist', 'unpacked');
const isProd = process.argv.includes('--prod');

// Every script the manifest or an HTML page loads. All three are ES modules:
// the worker is declared "type": "module" and both pages use <script type="module">.
const ENTRYPOINTS = ['background.js', 'popup.js', 'options.js'];
// Static files copied as-is. Docs, the source icon and store assets stay out of the zip.
const COPY = ['manifest.json', 'popup.html', 'options.html', 'ui.css', 'icons'];
// The permissions the listing's justifications cover (see extensions/forge/STORE-LISTING.md).
// A build that drifts from these fails, so a new permission is always a deliberate change.
const EXPECTED_PERMISSIONS = ['alarms', 'contextMenus', 'notifications', 'storage'];
const EXPECTED_HOSTS = ['https://three.ws/*'];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await Promise.all(
	ENTRYPOINTS.map((file) =>
		build({
			entryPoints: [join(src, file)],
			outfile: join(out, file),
			bundle: true,
			format: 'esm',
			platform: 'browser',
			target: 'chrome116',
			minify: isProd,
			sourcemap: !isProd,
			legalComments: isProd ? 'eof' : 'inline',
			logLevel: 'warning',
		}),
	),
);

for (const name of COPY) cpSync(join(src, name), join(out, name), { recursive: true });

const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));

function checkManifest() {
	const problems = [];
	const same = (a = [], b) => [...a].sort().join(',') === [...b].sort().join(',');
	if (manifest.manifest_version !== 3) problems.push('manifest_version must be 3');
	if (!same(manifest.permissions, EXPECTED_PERMISSIONS)) {
		problems.push(`permissions are [${manifest.permissions}], expected [${EXPECTED_PERMISSIONS}]`);
	}
	if (!same(manifest.host_permissions, EXPECTED_HOSTS)) {
		problems.push(`host_permissions are [${manifest.host_permissions}], expected [${EXPECTED_HOSTS}]`);
	}
	if (manifest.content_scripts?.length) problems.push('content_scripts are not part of this extension');
	if ((manifest.description || '').length > 132) problems.push('description is over the 132 character store limit');
	if ((manifest.name || '').length > 75) problems.push('name is over the 75 character store limit');
	const referenced = [
		manifest.background?.service_worker,
		manifest.action?.default_popup,
		manifest.options_page,
		...Object.values(manifest.icons || {}),
		...Object.values(manifest.action?.default_icon || {}),
	].filter(Boolean);
	for (const file of referenced) if (!existsSync(join(out, file))) problems.push(`manifest references missing file ${file}`);
	return problems;
}

function listFiles(dir) {
	return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
		d.isDirectory() ? listFiles(join(dir, d.name)) : [join(dir, d.name)],
	);
}

const problems = checkManifest();
if (problems.length) {
	console.error(`Forge extension build failed its checks:\n  - ${problems.join('\n  - ')}`);
	process.exit(1);
}

const files = listFiles(out);
const totalKb = Math.round(files.reduce((n, f) => n + statSync(f).size, 0) / 1024);
console.log(`Forge extension ${manifest.version} built to ${relative(root, out)}/ (${isProd ? 'production' : 'dev'}, ${files.length} files, ${totalKb} KB)`);

if (isProd) {
	const leftovers = files.filter((f) => f.endsWith('.map'));
	if (leftovers.length) {
		console.error(`Production build contains source maps: ${leftovers.map((f) => relative(out, f)).join(', ')}`);
		process.exit(1);
	}
	const zipPath = join(src, 'dist', `three-ws-forge-${manifest.version}.zip`);
	// zip -r updates an existing archive in place, so start fresh to drop stale entries.
	rmSync(zipPath, { force: true });
	execFileSync('zip', ['-r', '-X', '-q', zipPath, '.'], { cwd: out });
	console.log(`Zipped for the Chrome Web Store: ${relative(root, zipPath)} (${Math.round(statSync(zipPath).size / 1024)} KB)`);
} else {
	console.log(`Load unpacked: chrome://extensions, turn on Developer mode, Load unpacked, pick ${relative(root, out)}/`);
}
