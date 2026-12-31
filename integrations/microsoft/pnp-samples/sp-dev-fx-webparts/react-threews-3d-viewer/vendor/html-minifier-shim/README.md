# html-minifier-shim

`html-loader` (pulled in by `@microsoft/spfx-heft-plugins`) depends on `html-minifier-terser`. Every release of that package up to 8.0.0 has open security advisories and none is patched.

The advisories are fixed in `html-minifier` 5.6.4. It is an ES module only, so `html-loader` cannot `require()` it. This shim provides the one function `html-loader` calls, `minify`, and passes it to `html-minifier`.

`package.json` installs it under the name `html-minifier-terser` through `devDependencies` and `overrides`. Remove it when `html-loader` no longer needs a vulnerable minifier.
