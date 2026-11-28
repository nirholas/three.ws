// Firefox Add-ons (AMO) packaging for the two MV3 extensions:
// extensions/firefox/{manifest,build,targets}.mjs, the Firefox data consent
// helper in extensions/walk-avatar/data-consent.js, and the AMO listing
// metadata scripts/submit-firefox-addons.mjs sends. The linter run and the
// byte-identical source rebuild live in `npm run package:firefox`, which needs
// network for web-ext; everything here runs offline.
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildFirefoxTarget } from '../extensions/firefox/build.mjs';
import { toFirefoxManifest } from '../extensions/firefox/manifest.mjs';
import { DATA_CATEGORIES, FIREFOX_MIN_VERSION, TARGETS } from '../extensions/firefox/targets.mjs';
import { amoMetadata } from '../scripts/submit-firefox-addons.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const READABILITY_SHA256 = '61521a78d29e60def9623a14ebcc5a54aff88c61fd11326d7c016478a4f23047';
// Extension category slugs AMO accepts (GET /api/v5/addons/categories/, type extension).
const AMO_CATEGORIES = new Set([
	'alerts-updates',
	'appearance',
	'bookmarks',
	'download-management',
	'feeds-news-blogging',
	'games-entertainment',
	'language-support',
	'other',
	'photos-music-videos',
	'privacy-security',
	'search-tools',
	'shopping',
	'social-communication',
	'tabs',
	'web-development',
]);

function listFiles(dir, base = dir) {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
		e.isDirectory() ? listFiles(join(dir, e.name), base) : [join(dir, e.name).slice(base.length + 1)],
	);
}

function manifestFiles(m) {
	return [
		...(m.background?.scripts || []),
		m.action?.default_popup,
		m.options_ui?.page,
		...Object.values(m.icons || {}),
		...Object.values(m.action?.default_icon || {}),
		...(m.content_scripts || []).flatMap((c) => [...(c.js || []), ...(c.css || [])]),
		...(m.web_accessible_resources || []).flatMap((w) => w.resources),
	].filter(Boolean);
}

describe('toFirefoxManifest', () => {
	const chromium = {
		manifest_version: 3,
		name: 'x',
		version: '1.0.0',
		background: { service_worker: 'background.js', type: 'module' },
		options_page: 'options.html',
		minimum_chrome_version: '109',
		permissions: ['storage'],
	};
	const target = { id: 'x@three.ws', dataCollection: { required: ['none'], optional: ['websiteContent'] } };

	it('runs the service worker as an event page and keeps the full-tab options page', () => {
		const out = toFirefoxManifest(chromium, target);
		expect(out.background).toEqual({ scripts: ['background.js'], type: 'module' });
		expect(out.options_ui).toEqual({ page: 'options.html', open_in_tab: true });
		expect(out.options_page).toBeUndefined();
		expect(out.minimum_chrome_version).toBeUndefined();
		expect(out.permissions).toEqual(['storage']);
	});

	it('declares the permanent id, the Firefox floor and the data consent block', () => {
		expect(toFirefoxManifest(chromium, target).browser_specific_settings).toEqual({
			gecko: {
				id: 'x@three.ws',
				strict_min_version: FIREFOX_MIN_VERSION,
				data_collection_permissions: { required: ['none'], optional: ['websiteContent'] },
			},
		});
	});

	it('does not mutate the Chromium manifest and stamps the version', () => {
		const before = structuredClone(chromium);
		expect(toFirefoxManifest(chromium, target, { version: '1.5.2' }).version).toBe('1.5.2');
		expect(chromium).toEqual(before);
	});

	it('refuses what AMO would reject', () => {
		expect(() => toFirefoxManifest({ ...chromium, manifest_version: 2 }, target)).toThrow(/manifest_version 3/);
		expect(() => toFirefoxManifest(chromium, target, { version: '1.0.0-beta' })).toThrow(/not valid for AMO/);
		expect(() => toFirefoxManifest(chromium, { ...target, id: 'no-at-sign' })).toThrow(/gecko id/);
		expect(() =>
			toFirefoxManifest(chromium, { ...target, dataCollection: { required: ['none', 'websiteContent'] } }),
		).toThrow(/cannot be combined/);
		expect(() => toFirefoxManifest(chromium, { ...target, dataCollection: { required: ['cookies'] } })).toThrow(
			/unknown data category/,
		);
		expect(() => toFirefoxManifest(chromium, { ...target, dataCollection: { required: [] } })).toThrow(/must list/);
	});
});

describe('Firefox builds', () => {
	const dirs = {};
	const manifests = {};

	beforeAll(async () => {
		for (const name of Object.keys(TARGETS)) {
			dirs[name] = mkdtempSync(join(tmpdir(), `ff-${name}-`));
			manifests[name] = await buildFirefoxTarget(name, dirs[name], { version: '9.8.7' });
		}
	});
	afterAll(() => {
		for (const d of Object.values(dirs)) rmSync(d, { recursive: true, force: true });
	});

	it.each(Object.keys(TARGETS))('%s: every file the manifest references is in the package', (name) => {
		const m = JSON.parse(readFileSync(join(dirs[name], 'manifest.json'), 'utf8'));
		expect(m).toEqual(manifests[name]);
		for (const f of manifestFiles(m)) expect(existsSync(join(dirs[name], f)), `${name}: missing ${f}`).toBe(true);
		expect(m.browser_specific_settings.gecko.id).toBe(TARGETS[name].id);
		expect(m.background.service_worker).toBeUndefined();
	});

	it('walk-avatar: bundles every entrypoint, inlines its imports, and ships Readability unmodified', () => {
		const dir = dirs['walk-avatar'];
		const config = JSON.parse(readFileSync(join(root, 'extensions/walk-avatar/build.config.json'), 'utf8'));
		for (const e of config.entrypoints) expect(existsSync(join(dir, e.file)), e.file).toBe(true);
		for (const c of config.copy) expect(existsSync(join(dir, c)), c).toBe(true);
		expect(readFileSync(join(dir, 'background.js'), 'utf8')).not.toMatch(/^\s*import\s/m);
		expect(readFileSync(join(dir, 'background.js'), 'utf8')).toContain('data_collection');
		const readability = readFileSync(join(dir, 'vendor/readability.js'));
		expect(createHash('sha256').update(readability).digest('hex')).toBe(READABILITY_SHA256);
		expect(manifests['walk-avatar'].version).toBe('9.8.7');
	});

	it('checkout-companion: ships the runtime files as written and leaves the docs out', () => {
		const files = listFiles(dirs['checkout-companion']);
		expect(files.some((f) => f.endsWith('.md'))).toBe(false);
		for (const f of ['background.js', 'content.js', 'extract.js', 'panel.js', 'popup.js', 'options.js']) {
			expect(readFileSync(join(dirs['checkout-companion'], f)).equals(
				readFileSync(join(root, 'extensions/checkout-companion', f)),
			)).toBe(true);
		}
	});
});

describe('data-consent (Firefox per-category consent)', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.resetModules();
	});

	function stubChrome(gecko) {
		const permissions = {
			request: vi.fn(async () => true),
			contains: vi.fn(async () => false),
		};
		vi.stubGlobal('chrome', {
			runtime: { getManifest: () => (gecko ? { browser_specific_settings: { gecko } } : {}) },
			permissions,
		});
		return permissions;
	}

	it('is a no-op on Chromium, which declares no data categories', async () => {
		const permissions = stubChrome(null);
		const dc = await import('../extensions/walk-avatar/data-consent.js');
		expect(dc.consentRequired(dc.NARRATION_DATA)).toBe(false);
		await expect(dc.requestDataConsent(dc.NARRATION_DATA)).resolves.toBe(true);
		await expect(dc.hasDataConsent(dc.SIGN_IN_DATA)).resolves.toBe(true);
		expect(permissions.request).not.toHaveBeenCalled();
	});

	it('asks Firefox for exactly the category the feature needs', async () => {
		const permissions = stubChrome({ data_collection_permissions: TARGETS['walk-avatar'].dataCollection });
		const dc = await import('../extensions/walk-avatar/data-consent.js');
		await dc.requestDataConsent(dc.NARRATION_DATA);
		expect(permissions.request).toHaveBeenCalledWith({ data_collection: ['websiteContent'] });
		await expect(dc.hasDataConsent(dc.SIGN_IN_DATA)).resolves.toBe(false);
		expect(permissions.contains).toHaveBeenCalledWith({ data_collection: ['authenticationInfo'] });
	});

	it('treats a rejected prompt as no consent', async () => {
		const permissions = stubChrome({ data_collection_permissions: TARGETS['walk-avatar'].dataCollection });
		permissions.request.mockRejectedValueOnce(new Error('not from a user gesture'));
		const dc = await import('../extensions/walk-avatar/data-consent.js');
		await expect(dc.requestDataConsent(dc.SIGN_IN_DATA)).resolves.toBe(false);
	});

	it('every category the extensions ask for is one Firefox knows', () => {
		// The two features that ask: narration (data-consent.js NARRATION_DATA) and sign-in (SIGN_IN_DATA).
		expect(TARGETS['walk-avatar'].dataCollection.optional).toEqual(['websiteContent', 'authenticationInfo']);
		for (const t of Object.values(TARGETS)) {
			for (const c of [...t.dataCollection.required, ...(t.dataCollection.optional || [])]) {
				if (c !== 'none') expect(DATA_CATEGORIES.has(c), c).toBe(true);
			}
		}
	});
});

describe('AMO listing metadata', () => {
	it.each(Object.keys(TARGETS))('%s: a valid first listed submission', (name) => {
		const meta = amoMetadata(name);
		expect(meta.slug).toMatch(/^[a-z0-9-]+$/);
		expect(meta.categories.firefox.length).toBeGreaterThan(0);
		for (const c of meta.categories.firefox) expect(AMO_CATEGORIES.has(c), c).toBe(true);
		expect(meta.summary['en-US'].length).toBeLessThanOrEqual(250);
		expect(meta.homepage['en-US']).toMatch(/^https:\/\/three\.ws\//);
		expect(meta.version.license).toBe('Apache-2.0');
		expect(meta.version.approval_notes.length).toBeGreaterThan(200);
		expect(JSON.stringify(meta)).not.toMatch(/[\u2013\u2014]/);
	});
});
