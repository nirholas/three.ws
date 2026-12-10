#!/usr/bin/env node
/**
 * 3D-drift ratchet: one stage, one exposure ladder, one lens ladder, one feel.
 *
 * The flat UI has had named values and three ratchets for a while (tokens,
 * interactive states, motion). The 3D side had the tools (the guarded renderer
 * factory, the cinematic pipeline, the src/render kit, the --stage-* tokens) but
 * no standard saying which to use, so a sweep of every renderer found 123 of
 * them answering the same five questions separately: 10 exposures, 19 lenses,
 * about 30 hand-typed near-black backdrops, 6 damping factors, a third of them
 * never setting a pixel ratio (half resolution on every retina screen), and
 * almost none recovering designed-ly when WebGL is unavailable.
 *
 * This counts what is left, per rule, in every script under src/, the inline
 * scripts of pages/ and the static scripts under public/. Each count may only
 * go DOWN. The vocabulary is src/render/standards.js; the written standard is
 * docs/3d-standards.md.
 *
 *   unguarded-renderer  `new WebGLRenderer()` outside the guarded factory. It
 *                       throws on a device without WebGL and blanks the page.
 *                       Use createRenderer() from src/webgl-support.js.
 *   pixel-ratio         setPixelRatio(devicePixelRatio) with no cap, or a
 *                       renderer that never sets one. Use cappedPixelRatio().
 *   exposure            a literal toneMappingExposure. Use EXPOSURE.*.
 *   lens                a literal PerspectiveCamera field of view. Use LENS.*.
 *   stage               a hand-typed near-black clear colour or scene
 *                       background. Use STAGE.*.
 *   damping             a literal OrbitControls dampingFactor. Use ORBIT.*.
 *   idle-motion         `.autoRotate = true` in a file that never consults
 *                       prefers-reduced-motion. Use bindAutoRotate().
 *
 * A static page under public/ is not in the Vite graph and cannot import the
 * vocabulary, so it is held to the VALUES instead of the names (a literal that
 * sits on a ladder passes there), and the factory rule does not apply to it.
 *
 * A value that is a deliberate choice, such as a daylit world graded darker or
 * a night sky that is blue on purpose, stays. Say so where it is written:
 *
 *   renderer.toneMappingExposure = 0.92; // 3d-ok: daylit campus, sun is the key
 *
 * The note may sit on the line itself or the line above, and needs a reason.
 *
 * Usage:
 *   node scripts/audit-3d-drift.mjs            # exit 1 if any rule got worse
 *   node scripts/audit-3d-drift.mjs --list     # every finding, file:line
 *   node scripts/audit-3d-drift.mjs --list --rule pixel-ratio
 *   node scripts/audit-3d-drift.mjs --update   # rewrite the baseline
 */
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EXPOSURE, LENS, ORBIT, STAGE } from '../src/render/standards.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_PATH = join(ROOT, 'scripts', 'audit-3d-drift.baseline.json');

export const RULES = Object.freeze([
	'unguarded-renderer',
	'pixel-ratio',
	'exposure',
	'lens',
	'stage',
	'damping',
	'idle-motion',
]);

const SKIP_DIRS = new Set(['node_modules', 'vendor', 'assets', 'libs', 'dist', 'scene-studio']);
const SKIP_FILE = /(\.min\.js|\.bundle\.js|\.global\.js|\.test\.js|\.spec\.js)$/;
// The factories are the one place allowed to call the constructor, and they
// hand the renderer back before anyone could set a pixel ratio on it.
const FACTORY_FILES = new Set(['src/webgl-support.js', 'src/renderer-factory.js']);
// The vocabulary is where the literals are allowed to live.
const VOCABULARY_FILE = 'src/render/standards.js';

const ON_LADDER = {
	exposure: new Set(Object.values(EXPOSURE)),
	lens: new Set(Object.values(LENS)),
	stage: new Set(Object.values(STAGE)),
	damping: new Set([ORBIT.dampingFactor]),
};

const PRAGMA = /3d-ok:\s*\S/;
const RENDERER_NEW = /\bnew\s+(?:THREE\.)?WebGLRenderer\s*\(/;
const RENDERER_ANY = /\bnew\s+(?:THREE\.)?WebGLRenderer\s*\(|(?<!function\s+)\bcreate(?:Auto)?Renderer\s*\(/;
const SETS_PIXEL_RATIO = /setPixelRatio\s*\(|applyStudioLook\s*\(|applyCinematicDefaults\s*\(|createRenderLoop\s*\(/;
const KNOWS_REDUCED_MOTION = /prefers-reduced-motion|reducedMotion|idleMotionAllowed|bindAutoRotate/i;
const NUMBER = String.raw`(\d*\.?\d+)`;
const EXPOSURE_ASSIGN = new RegExp(String.raw`toneMappingExposure\s*=\s*${NUMBER}\s*(?=[;,)\n]|$)`);
const EXPOSURE_OPTION = new RegExp(String.raw`\bexposure\s*:\s*${NUMBER}\s*(?=[,}\n]|$)`);
const LENS_LITERAL = new RegExp(String.raw`PerspectiveCamera\s*\(\s*${NUMBER}\s*[,)]`);
const DAMPING_LITERAL = new RegExp(String.raw`dampingFactor\s*[=:]\s*${NUMBER}\s*(?=[;,}\n]|$)`);
const HEX = String.raw`(0x[0-9a-fA-F]{6}|['"]#[0-9a-fA-F]{6}['"])`;
const CLEAR_COLOR = new RegExp(String.raw`setClearColor\s*\(\s*${HEX}\s*(?:,\s*([^)]*))?\)`);
const BACKGROUND = new RegExp(String.raw`\.background\s*=\s*new\s+(?:THREE\.)?Color\s*\(\s*${HEX}`);
const AUTO_ROTATE_ON = /\.autoRotate\s*=\s*true\b/;
const USES_PIPELINE = /applyCinematicDefaults|applyStudioLook/;

/** Near-black means every channel is at or under the brightest stage stop. */
const NEAR_BLACK_MAX = 0x24;

function parseHex(token) {
	const digits = token.replace(/^0x|['"#]/g, '');
	return Number.parseInt(digits, 16);
}

function isNearBlack(value) {
	return ((value >> 16) & 0xff) <= NEAR_BLACK_MAX && ((value >> 8) & 0xff) <= NEAR_BLACK_MAX && (value & 0xff) <= NEAR_BLACK_MAX;
}

/** The argument text of the call that opens at `openIndex` (the "(" itself). */
function callArgument(line, openIndex) {
	let depth = 0;
	for (let i = openIndex; i < line.length; i++) {
		if (line[i] === '(') depth++;
		else if (line[i] === ')') {
			depth--;
			if (depth === 0) return line.slice(openIndex + 1, i);
		}
	}
	return line.slice(openIndex + 1);
}

/**
 * For an HTML page, keep only what sits inside <script> blocks, blanking the
 * rest so line numbers still point at the real file.
 */
export function scriptLinesOf(html) {
	const out = [];
	let inScript = false;
	for (const line of html.split('\n')) {
		let kept = '';
		let rest = line;
		while (rest.length) {
			if (!inScript) {
				const open = rest.search(/<script\b[^>]*>/i);
				if (open === -1) break;
				rest = rest.slice(open).replace(/^<script\b[^>]*>/i, '');
				inScript = true;
			} else {
				const close = rest.search(/<\/script>/i);
				if (close === -1) {
					kept += rest;
					break;
				}
				kept += rest.slice(0, close);
				rest = rest.slice(close + '</script>'.length);
				inScript = false;
			}
		}
		out.push(kept);
	}
	return out;
}

/**
 * Split source into lines of code and lines of comment text. A `//` only opens
 * a comment at the start of a line or after whitespace, so `https://` inside a
 * string is left alone.
 */
function splitCodeAndComments(lines) {
	const code = [];
	const comments = [];
	let inBlock = false;
	for (const raw of lines) {
		let line = raw;
		let comment = '';
		if (inBlock) {
			const end = line.indexOf('*/');
			if (end === -1) {
				code.push('');
				comments.push(line);
				continue;
			}
			comment += line.slice(0, end);
			line = line.slice(end + 2);
			inBlock = false;
		}
		line = line.replace(/\/\*[\s\S]*?\*\//g, (m) => {
			comment += ` ${m}`;
			return '';
		});
		const open = line.indexOf('/*');
		if (open !== -1) {
			comment += line.slice(open);
			line = line.slice(0, open);
			inBlock = true;
		}
		const slash = line.search(/(^|\s)\/\//);
		if (slash !== -1) {
			comment += line.slice(slash);
			line = line.slice(0, slash);
		}
		code.push(line);
		comments.push(comment);
	}
	return { code, comments };
}

/**
 * Audit one file's text.
 *
 * @param {string} rel   repo-relative path with forward slashes
 * @param {string} text  file contents
 * @returns {{ rule: string, line: number, text: string }[]}
 */
export function auditSource(rel, text) {
	if (rel === VOCABULARY_FILE) return [];
	const isHtml = rel.endsWith('.html');
	const rawLines = isHtml ? scriptLinesOf(text) : text.split('\n');
	const { code, comments } = splitCodeAndComments(rawLines);
	const body = code.join('\n');
	if (!/WebGLRenderer|create(?:Auto)?Renderer|toneMappingExposure|PerspectiveCamera|setClearColor|dampingFactor|autoRotate|\.background\s*=/.test(body)) {
		return [];
	}

	// A static page under public/ cannot import src modules: hold it to values.
	const importable = !rel.startsWith('public/');
	const findings = [];
	const excused = (i) => PRAGMA.test(comments[i]) || (i > 0 && code[i - 1].trim() === '' && PRAGMA.test(comments[i - 1]));
	const add = (rule, i) => {
		if (!excused(i)) findings.push({ rule, line: i + 1, text: rawLines[i].trim().slice(0, 160) });
	};
	const offLadder = (rule, value) => importable || !ON_LADDER[rule].has(value);

	const constructsRenderer = RENDERER_ANY.test(body);
	const setsPixelRatio = SETS_PIXEL_RATIO.test(body);
	const knowsReducedMotion = KNOWS_REDUCED_MOTION.test(text);
	let firstRendererLine = -1;

	for (let i = 0; i < code.length; i++) {
		const line = code[i];
		if (!line.trim()) continue;

		if (RENDERER_ANY.test(line) && firstRendererLine === -1) firstRendererLine = i;
		if (importable && !FACTORY_FILES.has(rel) && RENDERER_NEW.test(line)) add('unguarded-renderer', i);

		const ratioCall = line.indexOf('setPixelRatio(');
		if (ratioCall !== -1) {
			const arg = callArgument(line, ratioCall + 'setPixelRatio'.length);
			if (/devicePixelRatio/.test(arg) && !/Math\.min|cappedPixelRatio|clamp/i.test(arg)) add('pixel-ratio', i);
		}

		const exposure = line.match(EXPOSURE_ASSIGN) || (USES_PIPELINE.test(line) && line.match(EXPOSURE_OPTION));
		if (exposure && offLadder('exposure', Number(exposure[1]))) add('exposure', i);

		const lens = line.match(LENS_LITERAL);
		if (lens && offLadder('lens', Number(lens[1]))) add('lens', i);

		const damping = line.match(DAMPING_LITERAL);
		if (damping && offLadder('damping', Number(damping[1]))) add('damping', i);

		const clear = line.match(CLEAR_COLOR);
		if (clear) {
			const value = parseHex(clear[1]);
			const transparent = clear[2] !== undefined && Number(clear[2].trim()) === 0;
			if (!transparent && isNearBlack(value) && offLadder('stage', value)) add('stage', i);
		}
		const background = line.match(BACKGROUND);
		if (background) {
			const value = parseHex(background[1]);
			if (isNearBlack(value) && offLadder('stage', value)) add('stage', i);
		}

		if (!knowsReducedMotion && AUTO_ROTATE_ON.test(line)) add('idle-motion', i);
	}

	if (constructsRenderer && !setsPixelRatio && firstRendererLine !== -1 && !FACTORY_FILES.has(rel)) {
		add('pixel-ratio', firstRendererLine);
	}
	return findings;
}

function collect(dir, match, out = []) {
	let entries;
	try {
		entries = readdirSync(dir);
	} catch {
		return out;
	}
	for (const entry of entries) {
		const p = join(dir, entry);
		if (statSync(p).isDirectory()) {
			if (!SKIP_DIRS.has(entry)) collect(p, match, out);
		} else if (match(entry) && !SKIP_FILE.test(entry)) {
			out.push(p);
		}
	}
	return out;
}

/** A generated or minified file has no authored lines to hold to a standard. */
function looksGenerated(text) {
	const newlines = text.split('\n').length;
	return text.length / newlines > 400;
}

export function auditRepo(root = ROOT) {
	const files = [
		...collect(join(root, 'src'), (f) => f.endsWith('.js')),
		...collect(join(root, 'pages'), (f) => f.endsWith('.html')),
		...collect(join(root, 'public'), (f) => f.endsWith('.js') || f.endsWith('.html')),
	];
	const rules = Object.fromEntries(RULES.map((r) => [r, 0]));
	const perFile = {};
	const findings = [];
	for (const file of files) {
		const text = readFileSync(file, 'utf8');
		if (looksGenerated(text)) continue;
		const rel = relative(root, file).split('\\').join('/');
		for (const finding of auditSource(rel, text)) {
			rules[finding.rule] += 1;
			perFile[rel] ??= {};
			perFile[rel][finding.rule] = (perFile[rel][finding.rule] || 0) + 1;
			findings.push({ file: rel, ...finding });
		}
	}
	const total = Object.values(rules).reduce((a, b) => a + b, 0);
	return { total, rules, perFile, findings };
}

/**
 * Compare a run against the baseline.
 * @returns {{ worse: { rule: string, now: number, was: number }[], better: boolean }}
 */
export function compareToBaseline(result, baseline) {
	const worse = [];
	let better = false;
	for (const rule of RULES) {
		const now = result.rules[rule] || 0;
		const was = baseline.rules?.[rule] || 0;
		if (now > was) worse.push({ rule, now, was });
		if (now < was) better = true;
	}
	return { worse, better };
}

const FIX_HINT = {
	'unguarded-renderer': "createRenderer(opts, { fallback }) from src/webgl-support.js",
	'pixel-ratio': 'renderer.setPixelRatio(cappedPixelRatio()) from src/render/standards.js',
	exposure: 'EXPOSURE.neutral | EXPOSURE.stage | EXPOSURE.world',
	lens: 'LENS.tele | LENS.portrait | LENS.standard | LENS.wide | LENS.immersive',
	stage: 'STAGE.black | STAGE.deep | STAGE.base | STAGE.lift | STAGE.glow',
	damping: 'ORBIT.dampingFactor',
	'idle-motion': 'bindAutoRotate(controls) or idleMotionAllowed() from src/render/standards.js',
};

function main(argv) {
	const result = auditRepo();
	const ruleFlag = argv.indexOf('--rule');
	const onlyRule = ruleFlag !== -1 ? argv[ruleFlag + 1] : null;

	if (argv.includes('--list')) {
		for (const f of result.findings) {
			if (onlyRule && f.rule !== onlyRule) continue;
			console.log(`${f.rule.padEnd(19)} ${f.file}:${f.line}  ${f.text}`);
		}
		console.log('');
		for (const rule of RULES) console.log(`${String(result.rules[rule]).padStart(5)}  ${rule}`);
		console.log(`${String(result.total).padStart(5)}  total`);
		return 0;
	}

	if (argv.includes('--update')) {
		const { total, rules, perFile } = result;
		writeFileSync(BASELINE_PATH, JSON.stringify({ total, rules, perFile }, null, '\t') + '\n');
		console.log(`✓ 3D-drift baseline updated: ${total} finding(s).`);
		return 0;
	}

	let baseline;
	try {
		baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
	} catch {
		console.error('✗ missing baseline (run: node scripts/audit-3d-drift.mjs --update)');
		return 1;
	}

	const { worse, better } = compareToBaseline(result, baseline);
	if (worse.length) {
		console.error('\n✗ 3D drift increased:\n');
		for (const { rule, now, was } of worse) {
			console.error(`  ${rule}: ${now} (baseline ${was})  ->  ${FIX_HINT[rule]}`);
			for (const [file, counts] of Object.entries(result.perFile)) {
				const before = baseline.perFile?.[file]?.[rule] || 0;
				if ((counts[rule] || 0) > before) console.error(`      ${file}: ${counts[rule]} (was ${before})`);
			}
		}
		console.error(
			'\nName the value instead of typing it (src/render/standards.js), or, if it is\n' +
				'a deliberate grade, say so on the line: `// 3d-ok: <what it is for>`.\n' +
				'See docs/3d-standards.md. List every finding with --list.\n',
		);
		return 1;
	}

	const summary = RULES.map((r) => `${r} ${result.rules[r]}`).join(', ');
	if (better) {
		console.log(`✓ 3D drift: ${result.total} (baseline ${baseline.total}), improved. Lock it in with:\n  node scripts/audit-3d-drift.mjs --update`);
	} else {
		console.log(`✓ 3D drift unchanged: ${result.total} finding(s) (${summary}).`);
	}
	return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
	process.exit(main(process.argv.slice(2)));
}
