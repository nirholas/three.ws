// postman-collection (via openapi-to-postmanv2, used by
// scripts/build-postman-collection.mjs) pins @faker-js/faker 5.5.3, which is
// affected by GHSA-qxc2-j82w-r537: faker.fake() resolves inherited keys such as
// `constructor`, so a template reaches Function and runs arbitrary code. No
// patched 5.x exists and faker >= 10.5 changed the API postman-collection loads
// at require time, so the root package.json points @faker-js/faker at the
// patched copy in multiplayer/vendor/faker.

import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const vendored = realpathSync(join(root, 'multiplayer/vendor/faker'));
const faker = require(join(vendored, 'locale/en.js'));

describe('vendored @faker-js/faker 5.5.3', () => {
	afterEach(() => {
		delete globalThis.__fakerPwned;
	});

	it('is what postman-collection resolves', () => {
		const fromPostman = createRequire(require.resolve('postman-collection'));
		const resolved = realpathSync(fromPostman.resolve('@faker-js/faker/locale/en'));
		expect(resolved.startsWith(vendored)).toBe(true);
	});

	it('refuses to reach Function through an inherited constructor (GHSA-qxc2-j82w-r537)', () => {
		expect(() => faker.fake('{{fake.constructor(globalThis.__fakerPwned=1)}}')).toThrow('Invalid module: fake');
		expect(() => faker.fake('{{name.constructor(globalThis.__fakerPwned=1)}}')).toThrow('Invalid method: name.constructor');
		expect(() => faker.fake('{{random.__proto__}}')).toThrow('Invalid method: random.__proto__');
		expect(() => faker.fake('{{locales.en}}')).toThrow('Invalid method: locales.en');
		expect(globalThis.__fakerPwned).toBeUndefined();
	});

	it('never invokes a function-valued result as a replacement callback', () => {
		const original = faker.lorem.word;
		faker.lorem.word = () => () => {
			globalThis.__fakerPwned = 1;
			return 'ran';
		};
		try {
			expect(faker.fake('x {{lorem.word}} y')).not.toBe('x ran y');
		} finally {
			faker.lorem.word = original;
		}
		expect(globalThis.__fakerPwned).toBeUndefined();
	});

	it('keeps literal $ patterns in generated values', () => {
		const original = faker.lorem.word;
		faker.lorem.word = () => '$&$1';
		try {
			expect(faker.fake('a {{lorem.word}} b')).toBe('a $&$1 b');
		} finally {
			faker.lorem.word = original;
		}
	});

	it('still interpolates real faker methods with and without parameters', () => {
		const out = faker.fake('{{name.lastName}}, {{name.firstName}} #{{datatype.number({"min":5,"max":5})}}');
		expect(out).toMatch(/^[^{}]+, [^{}]+ #5$/);
	});

	it('loads postman-collection dynamic variables and generates values', () => {
		const { VariableScope } = require('postman-collection');
		const scope = new VariableScope();
		const city = scope.replaceIn('{{$randomCity}}');
		const uuid = scope.replaceIn('{{$guid}}');
		expect(city).not.toBe('{{$randomCity}}');
		expect(city.length).toBeGreaterThan(0);
		expect(uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
	});
});
