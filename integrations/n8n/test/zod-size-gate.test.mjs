// Guards the pnpm patch in patches/zod@3.25.76.patch.
//
// n8n-workflow, @n8n/api-types and @n8n/ai-utilities pin zod 3.25.76, and no
// zod 3 release carries the fix for GHSA-mrhx-c7xc-m3w5: a capped array, set or
// map still parsed every element (one issue object per bad element) before its
// upper size check failed, so one oversized input could exhaust memory. zod 4.6.6
// fixed it by failing the size check first; the patch backports that to the v3
// API and to the v4 core 3.25.76 ships under zod/v4. If a reinstall drops the
// patch, or an n8n upgrade moves to an unpatched zod, these tests fail.
//
// Plain .mjs on purpose: it resolves zod from n8n-workflow's own location with
// node:module, which the n8n Cloud lint rules (applied to every .ts file here)
// forbid in node code. This file is a dev-time check and never ships.
import { createRequire } from 'node:module';
import { describe, expect, test } from 'vitest';

// Resolve zod exactly as n8n-workflow does, so the test covers the copy the
// n8n tooling loads rather than whichever zod happens to be hoisted.
const fromWorkflow = createRequire(createRequire(import.meta.url).resolve('n8n-workflow'));
const zodVersion = fromWorkflow('zod/package.json').version;
const v3 = fromWorkflow('zod');
const v4 = fromWorkflow('zod/v4');

describe('zod copy under n8n-workflow', () => {
	test('is the pinned 3.25.76 the patch targets', () => {
		expect(zodVersion).toBe('3.25.76');
	});
});

describe.each([
	['v3 API (zod)', v3],
	['v4 core (zod/v4)', v4],
])('%s: an upper size bound fails before any element is parsed', (_label, z) => {
	function counter() {
		const seen = { count: 0 };
		const el = z.string().refine(() => {
			seen.count++;
			return true;
		});
		return { seen, el };
	}

	test('array .max() reports only too_big and parses no element', () => {
		const { seen, el } = counter();
		const result = z.array(el).max(2, 'too many').safeParse([1, 2, 3]);
		expect(result.success).toBe(false);
		expect(result.error.issues).toHaveLength(1);
		expect(result.error.issues[0]).toMatchObject({
			code: 'too_big',
			path: [],
			message: 'too many',
		});
		expect(seen.count).toBe(0);
	});

	test('array .length() over the bound parses no element', () => {
		const { seen, el } = counter();
		const result = z.array(el).length(2).safeParse(['a', 'b', 'c']);
		expect(result.error.issues).toHaveLength(1);
		expect(result.error.issues[0]).toMatchObject({ code: 'too_big', exact: true });
		expect(seen.count).toBe(0);
	});

	test('set .max() parses no element', () => {
		const { seen, el } = counter();
		const result = z
			.set(el)
			.max(1)
			.safeParse(new Set(['a', 'b']));
		expect(result.error.issues).toHaveLength(1);
		expect(result.error.issues[0]).toMatchObject({ code: 'too_big' });
		expect(seen.count).toBe(0);
	});

	test('a nested oversized array keeps its path', () => {
		const { seen, el } = counter();
		const result = z.object({ a: z.array(el).max(1) }).safeParse({ a: ['x', 'y'] });
		expect(result.error.issues).toHaveLength(1);
		expect(result.error.issues[0]).toMatchObject({ code: 'too_big', path: ['a'] });
		expect(seen.count).toBe(0);
	});

	test('a million bad elements past the cap yield one issue, not a million', () => {
		const huge = new Array(1_000_000).fill(0);
		const result = z.array(z.string()).max(10).safeParse(huge);
		expect(result.error.issues).toHaveLength(1);
		expect(result.error.issues[0]).toMatchObject({ code: 'too_big' });
	});

	test('the async path is gated too', async () => {
		const { seen, el } = counter();
		const result = await z.array(el).max(1).safeParseAsync(['a', 'b']);
		expect(result.error.issues).toHaveLength(1);
		expect(seen.count).toBe(0);
	});

	test('within the bound, elements are still parsed and validated', () => {
		const { seen, el } = counter();
		expect(z.array(el).max(3).parse(['a', 'b'])).toEqual(['a', 'b']);
		expect(seen.count).toBe(2);
		const bad = z.array(z.string()).max(3).safeParse([1]);
		expect(bad.error.issues).toHaveLength(1);
		expect(bad.error.issues[0]).toMatchObject({ code: 'invalid_type', path: [0] });
	});

	test('a lower bound alone does not skip element parsing', () => {
		const { seen, el } = counter();
		const result = z.array(el).min(3).safeParse(['a']);
		expect(result.error.issues[0]).toMatchObject({ code: 'too_small' });
		expect(seen.count).toBe(1);
	});
});

describe('v4 core specifics', () => {
	test('a refinement after the cap does not run on the raw oversized input', () => {
		let refined = 0;
		const result = v4
			.array(v4.string())
			.max(2)
			.refine(() => {
				refined++;
				return true;
			})
			.safeParse([1, 2, 3]);
		expect(result.error.issues).toHaveLength(1);
		expect(result.error.issues[0]).toMatchObject({ code: 'too_big' });
		expect(refined).toBe(0);
	});

	test('a map with a maxSize check parses no entry', () => {
		let parsed = 0;
		const key = v4.string().refine(() => {
			parsed++;
			return true;
		});
		const result = v4
			.map(key, v4.string())
			.check(v4.maxSize(1))
			.safeParse(
				new Map([
					['a', 'a'],
					['b', 'b'],
				]),
			);
		expect(result.error.issues).toHaveLength(1);
		expect(result.error.issues[0]).toMatchObject({ code: 'too_big' });
		expect(parsed).toBe(0);
	});

	test('a check that rewrites the value before the cap ends the gate', () => {
		const schema = v4
			.array(v4.number())
			.overwrite((a) => a.slice(0, 2))
			.max(2);
		expect(schema.parse([1, 2, 3])).toEqual([1, 2]);
	});
});
