# three.ws Make app

A [Make](https://www.make.com) custom app for three.ws, defined in code: 14 modules, 5 RPCs, an API key connection and an instant trigger. User docs: [docs/make.md](../../docs/make.md) (`→ /docs/make`).

## Layout

- [app.mjs](app.mjs): the whole app. It holds the base (base URL, auth header, status-keyed errors, log sanitizing), the connection, the webhook, the RPCs, the modules and the groups. Each part is a plain object in Make's IML format, so the files Make stores can be produced from it.
- [app-readme.md](app-readme.md): the readme Make shows inside the app.
- [icon.png](icon.png): a 512 x 512 white glyph that Make draws over the theme color `#7c5cff`.
- [tools/iml-runner.mjs](tools/iml-runner.mjs): a small executor for the IML subset the app uses. It covers expressions, base merge, request arrays with `temp`, `condition`, `repeat`, `valid`, `iterate`, `limit`, `pagination`, typed errors, connection tests, webhook attach/detach and RPCs. Operators and functions Make does not support make it throw, so a module that would break in Make breaks in the tests first.
- [tools/scenario.mjs](tools/scenario.mjs): the scenario both test suites run. It covers every module and RPC, the connection test, the webhook attach/detach and the 404 error case. It also has the recording and strict replay helpers.
- [test/fixtures/live-run.json](test/fixtures/live-run.json): a real production run of that scenario, with the key never recorded and secrets redacted.

## Tests

```bash
npx vitest run tests/make-app.test.js        # review rules + strict replay of the recorded run
MAKE_LIVE=1 THREE_WS_API_KEY=<key> npx vitest run tests/make-app-live.test.js
MAKE_LIVE=1 MAKE_RECORD=1 THREE_WS_API_KEY=<key> npx vitest run tests/make-app-live.test.js   # re-record
npm run check:integrations -- make
```

The replay fails when a module would send a different request than it did against production. That includes the method, the URL and the body. After an intended change to a module's request, re-record with a Connector-preset key. The live run creates an agent and deletes it again. It submits one draft generation and saves one private model to the key's library. Connector keys cannot delete models, so that model stays.

## Publish

```bash
node scripts/make-app.mjs push --dry-run      # print every Custom Apps API call
MAKE_API_TOKEN=<token> MAKE_ZONE=eu1 node scripts/make-app.mjs push
node scripts/make-app.mjs export <dir>        # write each section as a file
```

`push` creates or updates the app, base, connection, webhook, RPCs, modules, groups, icon and readme. It is safe to run again. It never makes modules visible and never requests review. Those steps, and the scenarios Make's reviewers ask for, are in [SUBMITTING.md](SUBMITTING.md).
