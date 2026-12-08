// First-party source must spell control characters as escapes (\u0007, \x1b),
// never as the raw bytes. A raw byte is invisible in review and makes grep,
// ripgrep and `git diff` treat the whole file as binary: a search through
// public/risk-ack.js or api/loom.js for any symbol silently returned nothing
// because one sanitizer regex held the bytes 0x00-0x1F literally. Tabs, line
// feeds and carriage returns are ordinary text and stay allowed.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');

const SCANNED_DIRS = ['api', 'src', 'public', 'scripts', 'server', 'tests', 'workers', 'packages', 'multiplayer'];
const EXTENSIONS = /\.(?:js|mjs|cjs|ts|css|html)$/;
// Generated or vendored output keeps whatever bytes its tool emitted.
const SKIP = /(?:^|\/)(?:node_modules|vendor|dist|draco|basis)\/|\.min\.js$|\.(?:iife|global|bundle)\.js$|^public\/locales\//;
// Control bytes other than tab (0x09), LF (0x0A) and CR (0x0D), plus DEL and the C1 range.
const RAW_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;

function trackedSources() {
	const out = execFileSync('git', ['ls-files', '-z', '--', ...SCANNED_DIRS], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
	return out.split('\0').filter((p) => p && EXTENSIONS.test(p) && !SKIP.test(p));
}

describe('first-party source holds no raw control bytes', () => {
	it('spells every control character as an escape sequence', () => {
		const offenders = [];
		for (const rel of trackedSources()) {
			let text;
			try {
				text = readFileSync(join(ROOT, rel), 'utf8');
			} catch {
				continue;
			}
			const lines = text.split('\n');
			for (let i = 0; i < lines.length; i++) {
				const m = RAW_CONTROL.exec(lines[i]);
				if (m) {
					offenders.push(`${rel}:${i + 1} U+${m[0].codePointAt(0).toString(16).padStart(4, '0').toUpperCase()}`);
					break;
				}
			}
		}
		expect(offenders).toEqual([]);
	});
});
