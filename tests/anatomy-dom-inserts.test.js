// DOM insert methods (replaceChildren, append, prepend, before, after,
// replaceWith) turn any argument that is not a Node into a text node, so
// `card.replaceChildren(title, narration?.caption)` shows the word
// "undefined" whenever there is no narration. That printed under every tour
// step on /wonder, which mounts the explorer without a narrator. The `h()`
// helper skips null children; these calls do not, so an optional value must be
// filtered before it reaches them. This scan fails on a bare optional chain
// passed straight to one of them.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIRS = ['src/anatomy', 'src/wonder'];
const INSERT = /\.(replaceChildren|append|prepend|before|after|replaceWith)\(/g;

// Arguments of the call whose opening paren is at `open`, split on top-level
// commas. Strings, template literals and nested brackets are skipped over.
function callArgs(src, open) {
	const args = [];
	let depth = 0;
	let start = open + 1;
	for (let i = open; i < src.length; i++) {
		const c = src[i];
		if (c === '"' || c === "'" || c === '`') {
			for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++;
			continue;
		}
		if (c === '(' || c === '[' || c === '{') depth++;
		else if (c === ')' || c === ']' || c === '}') {
			depth--;
			if (depth === 0) {
				args.push(src.slice(start, i));
				return args;
			}
		} else if (c === ',' && depth === 1) {
			args.push(src.slice(start, i));
			start = i + 1;
		}
	}
	return args;
}

// `a?.b`, `a?.b.c`, `a?.[k]`, `a?.()`: may be undefined, and nothing filters it.
const BARE_OPTIONAL = /^[\w$.]+\?\.[\w$.[\]()'"]*$/;

export function unsafeInserts(src) {
	const found = [];
	for (const m of src.matchAll(INSERT)) {
		const open = m.index + m[0].length - 1;
		for (const raw of callArgs(src, open)) {
			const arg = raw.trim().replace(/^\.\.\./, '');
			if (BARE_OPTIONAL.test(arg)) found.push(`${m[1]}(… ${arg} …) at line ${src.slice(0, open).split('\n').length}`);
		}
	}
	return found;
}

function sources() {
	const out = [];
	for (const dir of DIRS) {
		for (const name of readdirSync(path.join(ROOT, dir), { recursive: true })) {
			if (String(name).endsWith('.js')) out.push(path.join(dir, String(name)));
		}
	}
	return out;
}

describe('anatomy and wonder DOM inserts', () => {
	it('the scan catches the tour card bug it was written for', () => {
		const old = `tourCard.replaceChildren(\n\th('h2', { text: s.title }),\n\tnarration?.caption,\n\th('div', {}, [prev, next]),\n);`;
		expect(unsafeInserts(old)).toEqual(['replaceChildren(… narration?.caption …) at line 1']);
		expect(unsafeInserts(`el.append(a, b?.c ?? '')`)).toEqual([]);
		expect(unsafeInserts(`el.append(...[a, b?.c].filter(Boolean))`)).toEqual([]);
		expect(unsafeInserts(`el.append(fmt(x?.y), 'a?.b')`)).toEqual([]);
	});

	it('no file passes a possibly undefined optional chain to a DOM insert', () => {
		const files = sources();
		expect(files.length).toBeGreaterThan(3);
		const bad = files.flatMap((f) => unsafeInserts(readFileSync(path.join(ROOT, f), 'utf8')).map((x) => `${f}: ${x}`));
		expect(bad).toEqual([]);
	});
});
