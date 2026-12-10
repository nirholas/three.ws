#!/usr/bin/env node
/**
 * Launch-board submission runner: opens every launch board and directory that is
 * ready in data/listings.json (entries with a `submit_url`), pastes the copy from
 * data/launch-copy.json into its form, and records the result back in the registry.
 *
 * It never presses submit. Each submission publishes under the company name, so a
 * person signs in, reads the filled form, and sends it. The runner does the typing,
 * the tracking links, the uploads and the bookkeeping.
 *
 *   node scripts/launch-submit.mjs --list               the queue, tier 1 first
 *   node scripts/launch-submit.mjs                      run the queue in a visible browser
 *   node scripts/launch-submit.mjs --id devhunt,uneed   only these entries
 *   node scripts/launch-submit.mjs --tier 2             only tier 2
 *   node scripts/launch-submit.mjs --check [--out dir]  headless dry run: open, fill, screenshot,
 *                                                       report what was filled, touch nothing
 *
 * A real run refuses to start unless https://three.ws/ and /api/home-stats answer 200:
 * reviewers open the site before approving, and a launch day spent on a 503 is gone.
 *
 * Sign-ins persist between runs in a dedicated browser profile
 * (~/.cache/three-ws-launch-profile, or LAUNCH_PROFILE_DIR), so signing in with
 * Google or GitHub once covers every board that offers it.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { verifyListing } from '../api/_lib/listings-verify.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data/listings.json');
const COPY = join(ROOT, 'data/launch-copy.json');
const READY = new Set(['prerequisites', 'not_listed']);

// ---------------------------------------------------------------------------
// Pure helpers (tested in tests/launch-submit.test.js)
// ---------------------------------------------------------------------------

/** Entries the runner should open: explicit ids win, otherwise every ready entry with a submit_url. */
export function selectTargets(db, { ids = null, tier = null } = {}) {
	return db.entries
		.filter((e) => e.submit_url)
		.filter((e) => (ids ? ids.includes(e.id) : READY.has(e.status)))
		.filter((e) => (tier ? e.tier === tier : true))
		.sort((a, b) => (a.tier || 9) - (b.tier || 9) || a.name.localeCompare(b.name));
}

/** The copy with {models} filled in, or with the sentence that quotes it removed when no live count is known. */
export function resolveCopy(copy, models) {
	const long = models
		? copy.long.replace('{models}', `${(Math.floor(models / 1000) * 1000).toLocaleString('en-US')}`)
		: copy.long
				.split('\n\n')
				.filter((p) => !p.includes('{models}'))
				.join('\n\n');
	return { ...copy, long };
}

/** The tracking link for one directory. */
export function trackingUrl(copy, id) {
	return `${copy.website}?${copy.utm.replace('{id}', id)}`;
}

/** The longest candidate that fits maxLength (all candidates when there is no limit). */
export function fit(candidates, maxLength) {
	const list = candidates.filter(Boolean);
	if (!maxLength || maxLength <= 0) return list[0];
	return list.find((c) => c.length <= maxLength) ?? null;
}

const SKIP_TYPES = new Set(['password', 'search', 'hidden', 'checkbox', 'radio', 'submit', 'button', 'reset', 'number', 'date', 'datetime-local', 'time', 'range', 'color', 'tel']);

/**
 * What a form field is asking for, from its label, name, id, placeholder and type.
 * Returns null for anything the runner must leave to the person (their own name,
 * passwords, social links we do not have, free-form questions).
 */
export function classifyField({ desc = '', type = 'text', tag = 'input', context = '' }) {
	const d = desc.toLowerCase().replace(/\s+/g, ' ').trim();
	if (tag === 'input' && SKIP_TYPES.has(type)) return null;
	// A newsletter box or a site search is never part of the submission form.
	if (/newsletter|subscribe|mailing list|^footer\b|role="?search|\bsearch\b/.test(context.toLowerCase())) return null;
	if (/newsletter|subscribe|\bsearch\b/.test(d)) return null;
	if (type === 'file') {
		if (/logo|icon|avatar|thumbnail|favicon/.test(d)) return 'logo';
		if (/screenshot|gallery|image|media|cover|banner|photo|preview/.test(d)) return 'screenshot';
		return null;
	}
	if (/(your|first|last|full|maker|founder|author|personal|contact)[ _-]?name|name of (you|the maker)/.test(d)) return null;
	if (type === 'email' || /e-?mail/.test(d)) return 'email';
	if (/github|repo(sitory)?\b|source code/.test(d)) return 'github';
	if (/twitter|x\.com|\bx (handle|profile|url|account|username|link)/.test(d)) return 'x';
	if (/linkedin|youtube|video|discord|telegram|instagram|facebook|tiktok|reddit|coupon|promo|discount|affiliate|phone|revenue|mrr|funding|employees|team size|location|country|city/.test(d)) return null;
	if (/first comment|maker'?s? comment|launch comment/.test(d)) return 'maker_comment';
	if (/\btags?\b|keywords?/.test(d)) return 'tags';
	if (/pric(e|ing)|business model|monetiz/.test(d)) return 'pricing';
	if (/categor|industry|topic/.test(d)) return 'category';
	if (/url\b|\burl|website|link|homepage|domain|\bsite\b/.test(d)) return 'website';
	if (/tagline|slogan|headline|one[- ]?liner|subtitle|short desc|pitch|catchphrase|summary|elevator/.test(d)) return 'tagline';
	if (/desc|about|detail|overview|what does|tell us|explain/.test(d)) return 'description';
	if (/\bname\b|title|\bproduct\b|\btool\b|startup|project|\bapp\b/.test(d)) return 'name';
	return null;
}

/** The value to type for a classified field, or null when nothing fits its length limit. */
export function valueFor(kind, copy, { id, maxLength = 0, multiline = false, desc = '', variant = null } = {}) {
	const dev = variant === 'developer' ? copy.developer : null;
	const t = copy.taglines;
	switch (kind) {
		case 'name':
			return fit([copy.name], maxLength);
		case 'email':
			return copy.email;
		case 'github':
			return copy.github;
		case 'x':
			return /handle|username/i.test(desc) ? copy.x_handle : copy.x;
		case 'website':
			return fit([trackingUrl(copy, id), copy.website], maxLength);
		case 'tagline':
			return maxLength
				? fit([dev?.tagline, t['80'], t['60'], t['40']], maxLength)
				: dev?.tagline || t['60'];
		case 'description': {
			const long = [copy.long, dev?.one_sentence, copy.short, copy.one_sentence, t['80'], t['60'], t['40']];
			const short = [dev?.one_sentence, copy.short, copy.one_sentence, t['80'], t['60'], t['40']];
			return fit(multiline || !maxLength || maxLength > 400 ? long : short, maxLength);
		}
		case 'maker_comment':
			return fit([copy.maker_comment], maxLength);
		case 'tags': {
			const tags = [...copy.tags];
			while (tags.length && maxLength && tags.join(', ').length > maxLength) tags.pop();
			return tags.length ? tags.join(', ') : null;
		}
		case 'pricing':
			return copy.pricing_model;
		case 'category': {
			const cats = [...copy.categories];
			while (cats.length && maxLength && cats.join(', ').length > maxLength) cats.pop();
			return cats.length ? cats.join(', ') : null;
		}
		default:
			return null;
	}
}

/** A checkbox that signs the submitter up for marketing mail, which a submission should never opt into. */
export function isMarketingOptIn(desc = '') {
	return /newsletter|subscribe|marketing (e-?mails?|updates|messages)|weekly (briefing|digest|email)|promotional|product updates/i.test(desc);
}

/** Pick the option of a <select> that matches what we would type, by preference order. */
export function pickOption(kind, options, copy) {
	const norm = options.map((o) => ({ ...o, l: `${o.label} ${o.value}`.toLowerCase() }));
	const prefs =
		kind === 'pricing' ? ['freemium', 'free'] : kind === 'category' ? copy.categories.map((c) => c.toLowerCase()) : [];
	for (const p of prefs) {
		const hit = norm.find((o) => o.l.includes(p));
		if (hit) return hit.value;
	}
	return null;
}

/** The registry after a submission: pending (or live when the pasted page already shows three.ws). */
export function markSubmitted(db, id, { url = null, verified = false, date }) {
	const entries = db.entries.map((e) => {
		if (e.id !== id) return e;
		const live = Boolean(url && verified);
		return {
			...e,
			status: live ? 'live' : 'pending',
			url: url || null,
			evidence: live
				? `Submitted ${date} with scripts/launch-submit.mjs; the listing page renders three.ws`
				: `Submitted ${date} with scripts/launch-submit.mjs; awaiting the site's review`,
			next: live
				? 'Keep it current; npm run listings:verify re-checks it'
				: 'When the page is public, record its URL and run node scripts/listings.mjs --verify --id ' + id,
			checked: date,
		};
	});
	return { ...db, entries };
}

// ---------------------------------------------------------------------------
// Browser side
// ---------------------------------------------------------------------------

/** Runs in the page: a description and the facts for every fillable element. */
function describeFields() {
	const text = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
	const visible = (el) => {
		const r = el.getBoundingClientRect();
		const s = getComputedStyle(el);
		return (r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none') || el.type === 'file';
	};
	const els = [...document.querySelectorAll('input, textarea, select, [contenteditable="true"], [contenteditable=""]')];
	return els.map((el, i) => {
		el.setAttribute('data-launch-submit', String(i));
		const parts = [];
		if (el.id) {
			const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
			if (l) parts.push(text(l));
		}
		const wrap = el.closest('label');
		if (wrap) parts.push(text(wrap));
		for (const id of (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)) parts.push(text(document.getElementById(id)));
		parts.push(el.getAttribute('aria-label') || '', el.getAttribute('placeholder') || '', el.getAttribute('name') || '', el.id || '');
		if (parts.join('').trim().length < 3) {
			let p = el.parentElement;
			for (let k = 0; k < 3 && p && !text(p); k++) p = p.parentElement;
			if (p) parts.push(text(p).slice(0, 120));
		}
		const form = el.closest('form, footer, [role="search"], section, aside');
		const context = form
			? [form.tagName.toLowerCase(), form.id, typeof form.className === 'string' ? form.className : '', form.getAttribute('action') || '', form.getAttribute('role') || '', text(form.querySelector('h1, h2, h3, h4, button, [type="submit"]')).slice(0, 60)]
					.filter(Boolean)
					.join(' ')
					.slice(0, 200)
			: '';
		const tag = el.isContentEditable && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' ? 'editor' : el.tagName.toLowerCase();
		return {
			index: i,
			tag,
			type: (el.getAttribute('type') || (tag === 'textarea' ? 'textarea' : tag)).toLowerCase(),
			desc: parts.filter(Boolean).join(' | ').slice(0, 300),
			context,
			maxLength: el.maxLength > 0 ? el.maxLength : 0,
			// A field a site pre-seeds with just "https://" is still empty.
			empty: tag === 'editor' ? !text(el) : tag === 'select' ? el.selectedIndex <= 0 : !el.value || /^\s*(https?:\/\/)?(www\.)?\s*$/i.test(el.value),
			checked: el.type === 'checkbox' ? el.checked : null,
			visible: visible(el),
			disabled: Boolean(el.disabled || el.readOnly),
			options: tag === 'select' ? [...el.options].map((o) => ({ label: o.label, value: o.value })) : null,
		};
	});
}

/** Per-action limit: a field that cannot be filled in this long (an off-screen ad frame, a stale node) is reported and passed over. */
const ACTION_MS = 5000;

function withTimeout(promise, ms) {
	let timer;
	return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)))]).finally(() => clearTimeout(timer));
}

async function fillPage(page, entry, copy) {
	const filled = [];
	const unfilled = [];
	const files = new Set();
	let total = 0;
	// Every frame: many boards embed their form from a form builder in an iframe.
	for (const frame of page.frames()) {
		if (frame !== page.mainFrame() && !/^https?:/.test(frame.url())) continue;
		const fields = await withTimeout(frame.evaluate(describeFields), 5000).catch(() => []);
		total += fields.length;
		await fillFrame(frame, page, fields, entry, copy, { filled, unfilled, files });
	}
	return { fields: total, filled, unfilled, files: [...files] };
}

async function fillFrame(frame, page, fields, entry, copy, { filled, unfilled, files }) {
	for (const f of fields) {
		if (f.type === 'checkbox' && f.checked && f.visible && !f.disabled && isMarketingOptIn(f.desc)) {
			const box = frame.locator(`[data-launch-submit="${f.index}"]`).first();
			try {
				// A cookie banner or sticky footer often sits over the box, so fall back to clearing it directly.
				await box.uncheck({ timeout: ACTION_MS }).catch(() =>
					box.evaluate((n) => {
						n.checked = false;
						n.dispatchEvent(new Event('input', { bubbles: true }));
						n.dispatchEvent(new Event('change', { bubbles: true }));
					}),
				);
				filled.push({ kind: 'opt-out', desc: f.desc, value: 'unticked a pre-ticked newsletter box' });
			} catch (err) {
				filled.push({ kind: 'opt-out', desc: f.desc, error: `could not untick it, untick it by hand (${err instanceof Error ? err.message.split('\n')[0] : err})` });
			}
			continue;
		}
		if (!f.visible || f.disabled || !f.empty) continue;
		const kind = classifyField(f);
		if (!kind) {
			if (!SKIP_TYPES.has(f.type)) unfilled.push(f);
			continue;
		}
		const el = frame.locator(`[data-launch-submit="${f.index}"]`).first();
		try {
			if (kind === 'logo' || kind === 'screenshot') {
				const paths = kind === 'logo' ? [copy.logo] : copy.screenshots;
				const multiple = await el.evaluate((n) => n.multiple, null, { timeout: ACTION_MS });
				const pick = (multiple ? paths : paths.slice(0, 1)).map((p) => join(ROOT, p));
				await el.setInputFiles(pick, { timeout: ACTION_MS });
				pick.forEach((p) => files.add(p));
				filled.push({ kind, desc: f.desc, value: `${pick.length} file(s)` });
				continue;
			}
			if (f.tag === 'select') {
				const value = pickOption(kind, f.options, copy);
				if (value == null) continue;
				await el.selectOption(value, { timeout: ACTION_MS });
				filled.push({ kind, desc: f.desc, value });
				continue;
			}
			const value = valueFor(kind, copy, {
				id: entry.id,
				maxLength: f.maxLength,
				multiline: f.tag === 'textarea' || f.tag === 'editor',
				desc: f.desc,
				variant: entry.copy_variant || null,
			});
			if (!value) continue;
			if (f.tag === 'editor') {
				await el.click({ timeout: ACTION_MS });
				await page.keyboard.insertText(value);
			} else {
				await el.fill(value, { timeout: ACTION_MS });
			}
			filled.push({ kind, desc: f.desc, value: value.length > 70 ? `${value.slice(0, 67)}...` : value });
		} catch (err) {
			filled.push({ kind, desc: f.desc, error: err instanceof Error ? err.message.split('\n')[0] : String(err) });
		}
	}
}

function report(entry, result, verbose = false) {
	console.log(`\n[${entry.id}] ${entry.name}  (tier ${entry.tier ?? '-'})  ${entry.submit_url}`);
	console.log(`  ${result.fields} field(s) on the page, ${result.filled.length} filled`);
	for (const f of result.filled) console.log(`  ${f.error ? 'FAILED' : 'filled'} ${f.kind.padEnd(13)} ${f.error || f.value}   <- ${f.desc.slice(0, 60)}`);
	for (const f of result.unfilled) console.log(`  ${verbose ? 'left' : 'left  '} ${f.tag}/${f.type} ${verbose ? `[${f.context}] ` : ''}${f.desc.slice(0, verbose ? 160 : 60)}`);
}

async function productionStats() {
	try {
		const [home, stats] = await Promise.all([
			fetch('https://three.ws/', { signal: AbortSignal.timeout(20000) }),
			fetch('https://three.ws/api/home-stats', { signal: AbortSignal.timeout(20000) }),
		]);
		if (home.status !== 200 || stats.status !== 200) return { ok: false, why: `three.ws answered ${home.status}, /api/home-stats answered ${stats.status}` };
		const body = await stats.json();
		return { ok: true, models: Number(body.forge_models) || null };
	} catch (err) {
		return { ok: false, why: `three.ws did not answer: ${err instanceof Error ? err.message : String(err)}` };
	}
}

function save(db) {
	writeFileSync(DATA, JSON.stringify(db, null, '\t') + '\n');
}

async function main(argv) {
	const arg = (name) => {
		const i = argv.indexOf(name);
		return i >= 0 ? argv[i + 1] : null;
	};
	const ids = arg('--id') ? arg('--id').split(',').map((s) => s.trim()).filter(Boolean) : null;
	const tier = arg('--tier') ? Number(arg('--tier')) : null;
	const db = JSON.parse(readFileSync(DATA, 'utf8'));
	const targets = selectTargets(db, { ids, tier });
	if (ids) {
		const missing = ids.filter((id) => !targets.some((t) => t.id === id));
		if (missing.length) throw new Error(`no submit_url for: ${missing.join(', ')} (add one in data/listings.json)`);
	}

	if (argv.includes('--list')) {
		for (const t of targets) console.log(`tier ${t.tier ?? '-'}  ${t.id.padEnd(24)} ${t.submit_url}`);
		console.log(`${targets.length} ready`);
		return 0;
	}

	const check = argv.includes('--check');
	const prod = await productionStats();
	if (!prod.ok && !check) {
		console.error(`[launch-submit] refusing to start: ${prod.why}.`);
		console.error('Reviewers open the site before approving a listing. Bring production back first (a 503 "not available yet" on every service means the GCP billing account is closed: gcloud billing accounts list).');
		return 2;
	}
	const copy = JSON.parse(readFileSync(COPY, 'utf8'));
	const ready = resolveCopy(copy, prod.ok ? prod.models : null);
	const { chromium } = await import('playwright');

	if (check) {
		const out = arg('--out') || join(tmpdir(), 'launch-submit-check');
		mkdirSync(out, { recursive: true });
		const browser = await chromium.launch();
		for (const entry of targets) {
			const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			const page = await ctx.newPage();
			const started = Date.now();
			try {
				const res = await page.goto(entry.submit_url, { waitUntil: 'domcontentloaded', timeout: 45000 });
				await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
				const result = await fillPage(page, entry, ready);
				report(entry, result, argv.includes('--verbose'));
				console.log(`  HTTP ${res?.status()} at ${page.url()} in ${Math.round((Date.now() - started) / 1000)}s`);
				await page.screenshot({ path: join(out, `${entry.id}.png`), fullPage: true });
			} catch (err) {
				console.log(`\n[${entry.id}] could not open: ${err instanceof Error ? err.message.split('\n')[0] : err}`);
			}
			await ctx.close();
		}
		await browser.close();
		console.log(`\nScreenshots in ${out}. Nothing was submitted.`);
		return 0;
	}

	if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
		console.error('[launch-submit] a real run needs a visible browser: run it on a machine with a desktop (you sign in and press submit yourself).');
		return 2;
	}
	const profile = process.env.LAUNCH_PROFILE_DIR || join(homedir(), '.cache', 'three-ws-launch-profile');
	const ctx = await chromium.launchPersistentContext(profile, { headless: false, viewport: null });
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	let current = db;
	try {
		for (const entry of targets) {
			const page = await ctx.newPage();
			await page.goto(entry.submit_url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
			let result = await fillPage(page, entry, ready);
			report(entry, result);
			for (;;) {
				console.log('  Sign in if asked, check every field, attach anything missing (logo: ' + copy.logo + '), and submit.');
				const answer = (await rl.question('  [Enter] submitted  |  paste the listing URL  |  r refill  |  s skip  |  q quit > ')).trim();
				if (answer === 'q') return 0;
				if (answer === 's') break;
				if (answer === 'r') {
					result = await fillPage(page, entry, ready);
					report(entry, result);
					continue;
				}
				if (answer && !/^https?:\/\//.test(answer)) {
					console.log('  That is not a URL. Paste the public listing URL, or press Enter if it is awaiting review.');
					continue;
				}
				const date = new Date().toISOString().slice(0, 10);
				const verified = answer ? (await verifyListing({ url: answer })).ok === true : false;
				current = markSubmitted(current, entry.id, { url: answer || null, verified, date });
				save(current);
				console.log(`  recorded ${entry.id} as ${verified ? 'live' : 'pending'}`);
				break;
			}
			await page.close();
		}
	} finally {
		rl.close();
		await ctx.close();
		spawnSync(process.execPath, [join(ROOT, 'scripts/listings.mjs'), '--build'], { stdio: 'inherit' });
	}
	return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
	main(process.argv.slice(2)).then(
		(code) => process.exit(code),
		(err) => {
			console.error(`[launch-submit] ${err instanceof Error ? err.message : err}`);
			process.exit(1);
		},
	);
}
