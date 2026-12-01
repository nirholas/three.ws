// distributions/rapidapi: the RapidAPI Hub import files for the 3D and Crypto
// Data APIs. They are generated from the live catalogs by
// scripts/build-rapidapi.mjs; these checks keep them fresh and keep them inside
// what RapidAPI Studio's importer accepts (OpenAPI 3.0.x, info.x-category set
// to a real Hub category, no empty playground inputs).

import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const DIR = join(ROOT, 'distributions/rapidapi');
const FILES = {
	'three-ws-3d.openapi.json': 'Artificial Intelligence/Machine Learning',
	'three-ws-crypto.openapi.json': 'Finance',
};
const THREE_MINT = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';
const load = (f) => JSON.parse(readFileSync(join(DIR, f), 'utf8'));

function* walk(node, path = '') {
	if (Array.isArray(node)) {
		for (const [i, v] of node.entries()) yield* walk(v, `${path}[${i}]`);
	} else if (node && typeof node === 'object') {
		yield [path, node];
		for (const [k, v] of Object.entries(node)) yield* walk(v, `${path}.${k}`);
	}
}

describe('distributions/rapidapi', () => {
	it('is up to date with the catalogs', () => {
		const r = spawnSync(process.execPath, ['scripts/build-rapidapi.mjs', '--check'], { cwd: ROOT, encoding: 'utf8' });
		expect(r.stderr).toBe('');
		expect(r.status).toBe(0);
	});

	for (const [file, category] of Object.entries(FILES)) {
		describe(file, () => {
			const doc = load(file);

			it('is OpenAPI 3.0.x with the Hub listing fields', () => {
				expect(doc.openapi).toMatch(/^3\.0\.\d$/);
				expect(doc.info['x-category']).toBe(category);
				expect(doc.info['x-website']).toBe('https://three.ws');
				expect(doc.info['x-thumbnail']).toMatch(/^https:\/\/three\.ws\/.+\.png$/);
				expect(doc.info['x-long-description'].length).toBeGreaterThan(200);
				expect(doc.info.termsOfService).toBe('https://three.ws/legal/tos');
				expect(doc.servers).toEqual([{ url: 'https://three.ws' }]);
			});

			it('carries no OpenAPI 3.1-only schema keywords', () => {
				for (const [path, node] of walk(doc.paths)) {
					if (path.endsWith('.properties')) continue;
					expect(Array.isArray(node.type), `${path}.type`).toBe(false);
					expect(node.type, `${path}.type`).not.toBe('null');
					expect(node, path).not.toHaveProperty('$schema');
					expect(node, path).not.toHaveProperty('const');
					if ('exclusiveMinimum' in node) expect(typeof node.exclusiveMinimum, path).toBe('boolean');
					if ('exclusiveMaximum' in node) expect(typeof node.exclusiveMaximum, path).toBe('boolean');
				}
			});

			it('prefills every required query input except the poll job token', () => {
				for (const [p, item] of Object.entries(doc.paths)) {
					for (const [verb, op] of Object.entries(item)) {
						if (op.operationId === 'generate_poll') continue;
						for (const param of op.parameters || []) {
							if (!param.required || param.in !== 'query') continue;
							const ex = param.example ?? param.schema?.example ?? param.schema?.default;
							expect(ex, `${verb.toUpperCase()} ${p} ?${param.name}`).toBeDefined();
						}
					}
				}
			});

			it('carries no em-dash or en-dash (banned repo-wide, and the catalogs use them)', () => {
				const text = readFileSync(join(DIR, file), 'utf8');
				expect(text.match(/[\u2013\u2014]/g) || []).toEqual([]);
			});

			it('uses only $THREE or clearly synthetic Solana addresses', () => {
				const addrs = JSON.stringify(doc.paths).match(/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g) || [];
				for (const a of addrs) {
					const ok = a === THREE_MINT || /^1{32}$/.test(a) || /synthetic|example|^Abc/i.test(a);
					expect(ok, a).toBe(true);
				}
			});
		});
	}

	it('lets Hub consumers redeem a generation job and pass their own key', () => {
		const gen = load('three-ws-3d.openapi.json').paths['/api/3d/generate'];
		expect(gen.get.operationId).toBe('generate_poll');
		expect(gen.get.parameters.find((p) => p.name === 'job').required).toBe(true);
		const auth = gen.post.parameters.find((p) => p.name === 'Authorization');
		expect(auth).toMatchObject({ in: 'header', required: true });
		expect(gen.post.requestBody.content['application/json'].example.prompt).toBeTruthy();
	});
});
