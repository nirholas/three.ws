#!/usr/bin/env node
/**
 * Checks and packs the three.ws plugin for the OpenAI plugin directory.
 *
 *   node scripts/build-chatgpt-plugin.mjs                check, then write chatgpt-plugin/dist/three-ws-<version>.zip
 *   node scripts/build-chatgpt-plugin.mjs --check        check only
 *   node scripts/build-chatgpt-plugin.mjs --update-lock  accept the current tools as the published contract
 *
 * Every rule here is one OpenAI publishes, or one that has already held back a
 * submission from us. docs/chatgpt-plugin.md says which is which.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';

process.env.APP_ORIGIN ||= 'https://three.ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PLUGIN_DIR = path.join(ROOT, 'chatgpt-plugin', 'three-ws');
const LOCK = path.join(ROOT, 'chatgpt-plugin', 'tool-metadata.lock.json');
const DIST = path.join(ROOT, 'chatgpt-plugin', 'dist');

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const listFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]));

// The portal accepts these categories and no others (plugin_category_unknown).
const CATEGORIES = ['Productivity', 'Creativity', 'Developer Tools', 'Business & Operations', 'Data & Analytics', 'Communication', 'Education & Research', 'Security', 'Finance', 'Healthcare', 'Travel', 'Entertainment', 'Other'];

// A listing or tool text that names another assistant is returned by the portal.
const OTHER_ASSISTANT = /\b(?:copilot|chatgpt|gpt(?:-?\d[\w.]*)?|openai|claude|anthropic|gemini|bard|grok|perplexity|deepseek|siri|alexa|cortana)\b/i;
// Prices, upsells, betting, trading links and claims nobody can check.
const REJECTED_WORDING =
	/\bfree\b|no account|\bcredits?\b|upgrade|subscri|discount|\btrial\b|prediction market|polymarket|kalshi|casino|\bbets?\b|\bbest\b|recommend|guarantee|most accurate|deep link|prefilled|\$THREE|api key|bearer/i;

const strings = (value, key = '') => {
	if (key === 'required' || key === '$schema' || key === 'pattern') return [];
	if (typeof value === 'string') return [value];
	if (Array.isArray(value)) return value.flatMap((v) => strings(v));
	if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => strings(v, k));
	return [];
};

const luminance = (hex) => {
	const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
};

/** The inputs a published tool accepts: what a later version must keep accepting. */
export const contractOf = (tools) =>
	tools.map((t) => ({ name: t.name, inputs: Object.keys(t.inputSchema.properties || {}).sort(), required: [...(t.inputSchema.required || [])].sort() }));

/**
 * Every problem with the package and its tools, as sentences. Empty means ready.
 * @param {{ manifest: object, mcp: object, tools: object[], instructions: string, widgets: object[], files: string[], lock: object[]|null }} input
 */
export function problemsWith({ manifest, mcp, tools, instructions, widgets, files, lock }) {
	const found = [];
	const bad = (m) => found.push(m);
	const text = (label, v, max, min = 1) => {
		if (typeof v !== 'string' || v.trim().length < min) return bad(`${label} is missing`);
		if (v.length > max) bad(`${label} is ${v.length} characters, over the limit of ${max}`);
	};
	const wording = (label, value) => {
		for (const s of strings(value)) {
			const other = OTHER_ASSISTANT.exec(s)?.[0];
			if (other) bad(`${label} names another assistant: "${other}"`);
			const word = REJECTED_WORDING.exec(s)?.[0];
			if (word) bad(`${label} uses "${word}": ${s.slice(0, 90)}`);
		}
	};

	if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(manifest.name || '')) bad('plugin.json name is not valid');
	if (!/^\d+\.\d+\.\d+$/.test(manifest.version || '')) bad('plugin.json version must look like 1.2.3');
	text('plugin.json description', manifest.description, 1024);
	if (manifest.repository) bad('plugin.json must not list a repository');

	const o = manifest.extensions?.['com.openai'] || {};
	const ui = o.interface || {};
	text('displayName', ui.displayName, 30);
	text('shortDescription', ui.shortDescription, 30);
	text('longDescription', ui.longDescription, 4000);
	text('developerName', ui.developerName, 80);
	if (!CATEGORIES.includes(ui.category)) bad(`category must be one of: ${CATEGORIES.join(', ')}`);
	for (const k of ['displayName', 'shortDescription', 'developerName', 'category']) if (/[\r\n]/.test(ui[k] || '')) bad(`${k} must fit on one line`);
	text('author.name', manifest.author?.name, 120);
	if (!/^https:\/\//.test(manifest.homepage || '') || !/^https:\/\//.test(manifest.author?.url || '')) bad('homepage and author.url must be https links');
	if (/\b(?:mcp|plugin|server)\b/i.test(ui.displayName || '')) bad('displayName must not contain MCP, Plugin or Server');
	for (const k of ['websiteURL', 'supportURL', 'privacyPolicyURL', 'termsOfServiceURL']) {
		text(k, ui[k], 1024);
		if (!/^https:\/\/three\.ws(?:\/|$)/.test(ui[k] || '')) bad(`${k} must be a page on https://three.ws`);
	}
	if (!Array.isArray(ui.capabilities) || ui.capabilities.length > 20) bad('capabilities must be a list of at most 20');
	(ui.capabilities || []).forEach((c, i) => text(`capabilities[${i}]`, c, 120));
	const prompts = ui.defaultPrompt || [];
	if (prompts.length < 1 || prompts.length > 3 || new Set(prompts).size !== prompts.length) bad('defaultPrompt needs one to three different prompts');
	prompts.forEach((p, i) => {
		text(`defaultPrompt[${i}]`, p, 128);
		if (/(^|\s)@\w/.test(p)) bad(`defaultPrompt[${i}] must not contain an @mention`);
	});
	for (const [k, background] of [['brandColor', '#FFFFFF'], ['brandColorDark', '#212121']]) {
		if (!/^#[0-9a-f]{6}$/i.test(ui[k] || '')) bad(`${k} must look like #RRGGBB`);
		else if (contrast(ui[k], background) < 2) bad(`${k} does not stand out from ${background}`);
	}
	for (const k of ['logo', 'logoDark', 'composerIcon', 'composerIconDark']) {
		const rel = ui[k];
		const file = typeof rel === 'string' && rel.startsWith('./') && !rel.includes('..') ? path.join(PLUGIN_DIR, rel) : null;
		if (!file || !existsSync(file)) {
			bad(`${k} must point at a file in the package`);
			continue;
		}
		if (statSync(file).size > 5 * 1024 * 1024) bad(`${k} is over 5 MB`);
		const box = /viewBox="([^"]+)"/.exec(readFileSync(file, 'utf8'))?.[1].trim().split(/[\s,]+/).map(Number);
		if (!box || box.length !== 4 || box[2] !== box[3] || box[2] < 48) bad(`${k} must be a square SVG of at least 48 by 48`);
	}

	const servers = Object.values(mcp.mcpServers || {});
	if (servers.length !== 1) bad('mcp.json must declare exactly one server');
	for (const s of servers) {
		if (s.type !== 'streamable-http') bad('the server type must be streamable-http');
		if (!/^https:\/\/three\.ws\//.test(s.url || '')) bad('the server must be on https://three.ws');
		// Without this the portal shows "Configuration incomplete" and never scans.
		if (s.extensions?.['com.openai']?.auth?.type !== 'none') bad('mcp.json must declare auth type "none"');
		if (s.headers && Object.keys(s.headers).length) bad('mcp.json must not send headers');
	}

	const review = o.review || {};
	for (const k of ['test_credentials', 'reviewer_instructions']) if (k in review) bad(`review.${k} belongs in the portal, not the package`);
	if (review.commerce !== false) bad('review.commerce must be false');
	const names = new Set(tools.map((t) => t.name));
	const positive = review.test_cases?.positive || [];
	const negative = review.test_cases?.negative || [];
	if (positive.length !== 5) bad(`there must be 5 positive test cases, found ${positive.length}`);
	if (negative.length !== 3) bad(`there must be 3 negative test cases, found ${negative.length}`);
	positive.forEach((c, i) => {
		for (const k of ['description', 'prompt', 'tools_triggered', 'expected_behavior']) text(`positive test ${i + 1} ${k}`, c[k], 4000);
		for (const n of String(c.tools_triggered).split(',').map((s) => s.trim())) if (!names.has(n)) bad(`positive test ${i + 1} names a tool that does not exist: ${n}`);
	});
	negative.forEach((c, i) => ['description', 'prompt'].forEach((k) => text(`negative test ${i + 1} ${k}`, c[k], 4000)));
	text('release_notes', o.publication?.release_notes, 4000);
	const promised = /\b(\d+) view-only tools\b/.exec(o.publication?.release_notes || '')?.[1];
	if (promised && Number(promised) !== tools.length) bad(`release_notes says ${promised} tools, the server has ${tools.length}`);

	for (const f of files) {
		const rel = path.relative(PLUGIN_DIR, f).split(path.sep).join('/');
		if (/^hooks|\.app\.json$|(^|\/)\.env/.test(rel)) bad(`${rel} is not allowed in the package`);
		if (!rel.endsWith('.md')) continue;
		const body = readFileSync(f, 'utf8');
		wording(rel, body);
		if (!rel.endsWith('SKILL.md')) continue;
		const parts = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(body);
		let front = null;
		try {
			front = parseYaml(parts?.[1] || '');
		} catch {
			bad(`${rel} header is not valid YAML`);
		}
		if (!parts?.[2].trim()) bad(`${rel} has no instructions`);
		const field = (k) => front?.[k];
		if (field('name') !== path.basename(path.dirname(f))) bad(`${rel} name must match its folder`);
		text(`${rel} description`, field('description'), 1024);
		if (`${manifest.name}:${field('name')}`.length > 64) bad(`${rel} name is too long`);
		for (const [, n] of body.matchAll(/`([a-z0-9]+(?:_[a-z0-9]+)+)`/g)) if (!names.has(n)) bad(`${rel} mentions a tool that does not exist: ${n}`);
	}
	if (!files.some((f) => f.endsWith(path.join('skills', 'setup', 'SKILL.md'))) || o.onboardingSkill !== './skills/setup/SKILL.md') bad('the setup skill is missing');

	wording('plugin.json', { description: manifest.description, ui, publication: o.publication, tests: review.test_cases });
	wording('server instructions', instructions);
	if (instructions.length > 512) bad(`server instructions are ${instructions.length} characters, over 512`);

	if (names.size !== tools.length) bad('two tools share a name');
	const uris = new Set(widgets.map((w) => w.uri));
	for (const t of tools) {
		const label = `tool ${t.name}`;
		if (!/^[a-z][a-z0-9]*(_[a-z0-9]+)+$/.test(t.name)) bad(`${label} needs a plain verb name`);
		text(`${label} title`, t.title, 60);
		text(`${label} description`, t.description, 1024, 60);
		if (!/^Use this when\b/.test(t.description || '')) bad(`${label} description must start with "Use this when"`);
		if (t.inputSchema?.additionalProperties !== false) bad(`${label} must refuse unknown inputs`);
		for (const [k, v] of Object.entries(t.inputSchema?.properties || {})) if (!v.description) bad(`${label} input ${k} has no description`);
		if (t.outputSchema?.type !== 'object') bad(`${label} has no result schema`);
		const a = t.annotations || {};
		for (const k of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) if (typeof a[k] !== 'boolean') bad(`${label} must set ${k}`);
		if (a.readOnlyHint !== true || a.destructiveHint !== false) bad(`${label} must be read-only`);
		if (t.securitySchemes?.length !== 1 || t.securitySchemes[0].type !== 'noauth') bad(`${label} must need no sign-in`);
		for (const k of ['invoking', 'invoked']) text(`${label} ${k} status`, t._meta?.[`openai/toolInvocation/${k}`], 64);
		const template = t._meta?.['openai/outputTemplate'];
		if (template && !uris.has(template)) bad(`${label} points at a view that does not exist`);
		wording(label, { title: t.title, description: t.description, inputSchema: t.inputSchema, _meta: t._meta });
	}
	for (const w of widgets) {
		const csp = w._meta?.ui?.csp || {};
		for (const d of [...(csp.connectDomains || []), ...(csp.resourceDomains || [])]) if (!/^https:\/\/[a-z0-9.-]+$/.test(d)) bad(`view ${w.uri} allows "${d}", which is not one exact address`);
		if (csp.frameDomains?.length || /<iframe/i.test(w.html)) bad(`view ${w.uri} must not embed another page`);
		if (!w._meta?.ui?.domain) bad(`view ${w.uri} needs its own domain`);
		const other = OTHER_ASSISTANT.exec(w.html.replace(/window\.openai|openai:|openai\//g, ''))?.[0];
		if (other) bad(`view ${w.uri} names another assistant: "${other}"`);
	}

	if (!lock) bad('tool-metadata.lock.json is missing; run with --update-lock');
	else {
		const now = new Map(contractOf(tools).map((t) => [t.name, t]));
		for (const was of lock) {
			const t = now.get(was.name);
			if (!t) {
				bad(`tool ${was.name} was removed, and people with the published version still call it`);
				continue;
			}
			for (const k of was.inputs) if (!t.inputs.includes(k)) bad(`tool ${was.name} no longer accepts ${k}`);
			for (const k of t.required) if (!was.required.includes(k)) bad(`tool ${was.name} now insists on ${k}`);
		}
	}
	return found;
}

/** Everything problemsWith needs, read from this checkout. */
export async function loadPackage() {
	const { INSTRUCTIONS, toolCatalog } = await import('../api/_mcp-plugin/dispatch.js');
	const { WIDGETS, widgetMeta } = await import('../api/_mcp-plugin/widgets.js');
	return {
		manifest: readJson(path.join(PLUGIN_DIR, 'plugin.json')),
		mcp: readJson(path.join(PLUGIN_DIR, 'mcp.json')),
		tools: toolCatalog(),
		instructions: INSTRUCTIONS,
		widgets: Object.values(WIDGETS).map((w) => ({ uri: w.uri, html: w.html, _meta: widgetMeta(w) })),
		files: listFiles(PLUGIN_DIR),
		lock: existsSync(LOCK) ? readJson(LOCK) : null,
	};
}

async function main() {
	const args = new Set(process.argv.slice(2));
	const pack = await loadPackage();
	if (args.has('--update-lock')) {
		writeFileSync(LOCK, `${JSON.stringify(contractOf(pack.tools), null, '\t')}\n`);
		console.log(`Locked ${pack.tools.length} tools.`);
		return 0;
	}
	const found = problemsWith(pack);
	if (found.length) {
		console.error(`Not ready to submit:\n${found.map((m) => `  - ${m}`).join('\n')}`);
		return 1;
	}
	console.log(`three-ws ${pack.manifest.version}: ready (${pack.tools.length} tools, ${pack.files.length} files)`);
	if (args.has('--check')) return 0;
	const { zipSync } = await import('fflate');
	const entries = Object.fromEntries(pack.files.map((f) => [path.relative(PLUGIN_DIR, f).split(path.sep).join('/'), new Uint8Array(readFileSync(f))]));
	mkdirSync(DIST, { recursive: true });
	const out = path.join(DIST, `three-ws-${pack.manifest.version}.zip`);
	writeFileSync(out, zipSync(entries, { level: 9 }));
	console.log(`Wrote ${path.relative(ROOT, out)}`);
	return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await main());
