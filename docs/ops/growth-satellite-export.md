# Growth satellite export and publication

The agent starter, GLB Quality Gate, Oracle Desk, and Vision Assistant are intentionally small public front doors. Their
canonical source stays in this monorepo under [`satellites/`](../../satellites), and a one-way
export creates standalone Git histories ready for their own repositories.

## Build and verify

```bash
npm run export:growth-satellites
```

The exporter:

1. replaces only `dist/growth-satellites/`;
2. copies each curated source plus the root Apache-2.0 license and notice, except that a satellite
   carrying its own `LICENSE` or `NOTICE` (a derived work such as vision-assistant) keeps it, so the
   upstream attribution Apache-2.0 requires is never overwritten;
3. installs locked dependencies (`corepack pnpm` for a satellite with `pnpm-lock.yaml`, otherwise `npm ci`);
4. runs each satellite's real tests;
5. builds the committed JavaScript Action bundle;
6. creates a clean, single-commit `main` history for each repository;
7. writes `manifest.json` with the exact commit and file count.

For a structural export without network-dependent installs:

```bash
npm run export:growth-satellites -- --offline
```

Build only one tree with `--target agent-starter`, `--target glb-quality-gate`, `--target oracle-desk`, or `--target vision-assistant`. A custom
`--out` is allowed only beneath this repository's `dist/` directory.

## Publish

The destination repositories are (the exporter reads them from `data/standalone-mirrors.json`, entries with `exporter: growth-satellites`):

- `https://github.com/nirholas/threews-agent-starter`
- `https://github.com/nirholas/glb-quality-gate`
- `https://github.com/nirholas/oracle-desk`
- `https://github.com/nirholas/threews-vision-assistant`

Create each as a public, empty repository. The exporter prints the exact `remote add` and
`push` commands for the generated tree. Never pull, fetch, or merge a satellite into the
monorepo; rebuild it from source for every release.

After publishing the starter, mark it as a template repository in GitHub settings and verify
that a fresh Codespace opens port 4173 with the live agent visible.

After publishing the Action:

1. create annotated tag `v1.0.0`;
2. point major tag `v1` at the same commit;
3. create a GitHub release;
4. open `action.yml` on GitHub and choose **Publish this Action to the GitHub Marketplace**;
5. accept the Marketplace terms and select the continuous-integration category;
6. install `nirholas/glb-quality-gate@v1` in a real repository containing a changed GLB.

Marketplace publication requires a separate public repository with one root action metadata
file. The release tag is the install contract, so move `v1` only after the exported tests and
bundle pass.

After publishing Oracle Desk:

1. clone the published repository fresh, run `npm ci` and `npm start`, and confirm the dashboard at
   `http://127.0.0.1:4180` shows radar live and Oracle verdicts arriving;
2. confirm the exported tree holds no `data/` directory or `.env` (the exporter drops a satellite's
   top-level operator state, but check the manifest's file count against the source);
3. add the repository topics `solana`, `trading-desk`, `autonomous-agents`, and `three-ws`.

After publishing Vision Assistant:

1. clone the published repository fresh, run `corepack pnpm install --frozen-lockfile`, put a three.ws
   API key in `.env.local`, run `pnpm dev`, and hold one typed and one spoken conversation with a
   shared picture;
2. confirm `NOTICE` still credits Convai Technologies Inc. and lists the three.ws changes;
3. add the repository topics `voice-assistant`, `computer-vision`, `ai-agents`, and `three-ws`.

## Update the monorepo after publication

- Replace planned repository links in `marketing/growth/opportunities.csv` with live URLs.
- Record the template and Marketplace release in `data/changelog.json`.
- Add dedicated campaign IDs before linking from a directory submission or announcement.
- Record template uses, Codespaces starts, Action installations, weekly runs, and referred
  sessions in the marketing scorecard.
