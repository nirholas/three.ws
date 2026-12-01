#!/usr/bin/env node
// Submit the three.ws extensions to Firefox Add-ons (addons.mozilla.org) as
// listed add-ons. This PUBLISHES to an external store, so it is owner-run only.
//
//   npm run firefox:submit -- --dry-run                 # build, lint, print exactly what would be sent
//   WEB_EXT_API_KEY=user:123:45 WEB_EXT_API_SECRET=... \
//     npm run firefox:submit                            # submit both
//   npm run firefox:submit -- --only walk-avatar        # submit one
//
// Credentials come from https://addons.mozilla.org/developers/addon/api/key/
// (the "JWT issuer" is WEB_EXT_API_KEY, the "JWT secret" is WEB_EXT_API_SECRET).
// They are read from the environment only and never written anywhere.
//
// Steps per add-on: package-firefox-addons builds, lints and zips it (and for
// Walk Avatar proves the source package rebuilds it byte for byte), then
// `web-ext sign --channel listed` uploads it with the listing metadata, the
// reviewer notes and, for bundled code, the source package. It does not wait
// for review (--approval-timeout 0); AMO emails the developer account when
// review finishes. Full runbook: extensions/FIREFOX.md.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LISTING_DEFAULTS, TARGETS } from '../extensions/firefox/targets.mjs';
import { OUT_DIR, WEB_EXT_VERSION, packageFirefoxAddons } from './package-firefox-addons.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Shown to the AMO reviewer with the version. Every addons-linter warning the
// package carries is explained here, so review does not stall on a question.
const APPROVAL_NOTES = {
	'walk-avatar': `three.ws Walk Avatar renders the user's 3D avatar (three.ws account optional) on tabs where the user switches it on. Nothing runs on a tab until the user clicks the toolbar button or allows the site in settings.

Data: required ["none"]. Two optional categories, each requested with permissions.request() from the click that turns the feature on:
- websiteContent: narration (off by default) sends the readable text of the section in view to https://three.ws/api/tts/speak for speech.
- authenticationInfo: optional sign-in stores a three.ws session token so the user's own avatar loads. Revoking either in about:addons turns the feature back off (permissions.onRemoved).

Source: the JavaScript is bundled, not minified, with esbuild. The attached source package rebuilds this exact package (npm install && npm run build, see SOURCE.md). vendor/readability.js is Mozilla Readability 0.5.0, unmodified (SHA-256 61521a78d29e60def9623a14ebcc5a54aff88c61fd11326d7c016478a4f23047).

Linter warnings:
- UNSAFE_VAR_ASSIGNMENT content.js (2): static SVG icon markup defined in the file, no external input.
- UNSAFE_VAR_ASSIGNMENT options.js (2): a static loading skeleton, and an error line whose message is escaped through textContent first.
- UNSAFE_VAR_ASSIGNMENT popup.js (1): a static loading skeleton string.
- UNSAFE_VAR_ASSIGNMENT vendor/readability.js (2): upstream Readability code, unmodified. Its output is parsed with DOMParser (inert document, no script or image loads) and only textContent is read.
- KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION: desktop only for now; no gecko_android block is declared on purpose.

Test: install, open any article page, click the toolbar button, then "Show on this site". Narration: settings page, "Read aloud".`,
	'checkout-companion': `three.ws Checkout Companion reads a payment page before the user pays: the real total against the price shown, whether the charge repeats, and what the fine print commits to.

The content script runs a local check on each http(s) page (URL pattern plus page wording, computed in the tab). A page that does not look like a checkout produces no request. On a checkout page it reads visible text only: extract.js never reads an input, textarea, select, iframe or editable region, so card fields are never read. Before sending, it redacts card numbers (Luhn), IBANs, security codes, emails, phone numbers, government ids and long tokens in the tab, and sends only the site's origin, never the path or query. The redacted text, the amounts and the origin go to https://three.ws/api/companion/checkout from the background script, authorized by the user's three.ws session or a bridge token. The user can switch it off in the popup. Declared data: websiteContent, financialAndPaymentInfo, browsingActivity, authenticationInfo (all required, they are the feature).

No bundler, no minification: the package is the source.

Linter warnings: UNSAFE_VAR_ASSIGNMENT panel.js (4): static markup strings, and values passed through the escaping helper in the same file before insertion. KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION: desktop only for now.

Test: sign in at https://three.ws in the same browser, then open any store's checkout page; the panel appears on its own.`,
};

/** The AMO API body for the first listed submission of `name` (and the version on later ones). */
export function amoMetadata(name) {
	const t = TARGETS[name];
	if (!t) throw new Error(`unknown extension "${name}"`);
	return {
		slug: t.listing.slug,
		categories: { firefox: [...t.listing.categories] },
		summary: { 'en-US': t.listing.summary },
		homepage: { 'en-US': t.listing.homepage },
		support_email: { 'en-US': LISTING_DEFAULTS.supportEmail },
		version: { license: LISTING_DEFAULTS.license, approval_notes: APPROVAL_NOTES[name] },
	};
}

function parseArgs(argv) {
	const oi = argv.indexOf('--only');
	const only = oi >= 0 ? argv[oi + 1] : null;
	if (oi >= 0 && !TARGETS[only]) {
		throw new Error(`--only expects one of: ${Object.keys(TARGETS).join(', ')}`);
	}
	return { dryRun: argv.includes('--dry-run'), only };
}

export async function submitFirefoxAddons(argv = process.argv.slice(2)) {
	const { dryRun, only } = parseArgs(argv);
	const key = process.env.WEB_EXT_API_KEY;
	const secret = process.env.WEB_EXT_API_SECRET;
	if (!dryRun && (!key || !secret)) {
		throw new Error(
			'WEB_EXT_API_KEY and WEB_EXT_API_SECRET are not set. Create them at ' +
				'https://addons.mozilla.org/developers/addon/api/key/ and export both, ' +
				'or run with --dry-run to see what would be submitted.',
		);
	}

	const packages = (await packageFirefoxAddons()).filter((p) => !only || p.name === only);
	const metaDir = join(OUT_DIR, 'amo-metadata');
	mkdirSync(metaDir, { recursive: true });

	for (const p of packages) {
		const metaPath = join(metaDir, `${p.name}.json`);
		writeFileSync(metaPath, JSON.stringify(amoMetadata(p.name), null, '\t') + '\n');
		const args = [
			'--yes',
			`web-ext@${WEB_EXT_VERSION}`,
			'sign',
			'--no-config-discovery',
			'--channel',
			'listed',
			'--source-dir',
			p.dir,
			'--artifacts-dir',
			join(OUT_DIR, 'signed'),
			'--amo-metadata',
			metaPath,
			'--approval-timeout',
			'0',
		];
		if (p.source) args.push('--upload-source-code', p.source.zip);

		console.log(`\n${p.name} ${p.version} (${p.id}) -> addons.mozilla.org, listed channel`);
		console.log(`  listing: https://addons.mozilla.org/firefox/addon/${TARGETS[p.name].listing.slug}/`);
		console.log(`  metadata: ${relative(root, metaPath)}`);
		if (p.source) console.log(`  source package: ${relative(root, p.source.zip)}`);
		if (dryRun) {
			console.log(`  dry run, would run: npx ${args.join(' ')}`);
			continue;
		}
		execFileSync('npx', args, { cwd: root, stdio: 'inherit', env: process.env });
		console.log(`  submitted. Set the privacy policy (${TARGETS[p.name].listing.privacyUrl}) and screenshots in the AMO dashboard.`);
	}
	if (dryRun) console.log('\nDry run: nothing was sent to addons.mozilla.org.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	try {
		await submitFirefoxAddons();
	} catch (err) {
		console.error(`firefox:submit: ${err.message}`);
		process.exit(1);
	}
}
