# @faker-js/faker (vendored)

Upstream [@faker-js/faker](https://github.com/faker-js/faker) 5.5.3, MIT licensed (see `MIT-LICENSE.txt`), trimmed to its English entry point and with one change.

**Why it is vendored.** faker <= 10.4.0 is affected by [GHSA-qxc2-j82w-r537](https://github.com/advisories/GHSA-qxc2-j82w-r537): `faker.fake()` resolves inherited keys, so a template such as `{{fake.constructor(...)}}` reaches `Function`, and `String.prototype.replace` then calls the function it built. The fix shipped only in 10.5.0. This repo gets faker through `openapi-to-postmanv2` → `postman-collection`, which pins exactly 5.5.3 and builds its dynamic-variable table from the 5.x API (`faker.address`, `faker.random`, ...) at require time, so faker 10 crashes `scripts/build-postman-collection.mjs`. The root `package.json` declares this directory as the `@faker-js/faker` dev dependency and overrides every other `@faker-js/faker` edge to it with `"$@faker-js/faker"`. A plain `file:` override records a path relative to the dependent package in the lockfile, which breaks `npm ci`.

**What is included.** `locale/en.js` (the only entry `postman-collection` requires), `lib/*.js` minus `lib/locales.js`, `lib/image_providers/`, `lib/locales/en/` and `vendor/`, all byte-identical to the published 5.5.3. The other locales and the `dist/` bundles are left out (18 MB down to about 1.2 MB). `package.json` is new: it sets `"type": "commonjs"` because `multiplayer/package.json` is an ES module scope.

**The change.** `fake()` in `lib/fake.js` only resolves a module that is an own object property of the faker instance and a method that is an own function property of that module, and it substitutes the result through a replacer that returns `String(result)`, so a function-valued result is never invoked and `$&`-style patterns stay literal.

**Tests.** `tests/faker-vendored.test.js` checks that `postman-collection` resolves this copy, reproduces the constructor and function-replacement paths, and checks normal interpolation and postman-collection dynamic variables. `npm run check:postman-collection` exercises the real converter.

**When to remove it.** Delete this directory, the root `@faker-js/faker` dev dependency and its override once `postman-collection` moves to faker >= 10.5, or once `openapi-to-postmanv2` stops depending on it.
