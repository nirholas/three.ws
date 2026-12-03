# Publishing and verifying the n8n node

A verified n8n node gets installed from the n8n editor (Cloud included) and a listing page on n8n.io. Verification has four parts. This folder already meets the code requirements. Publishing, the Creator Portal submission and the demo video belong to the owner.

## Where it stands (0.3.0, 2026-11-28)

- **Strict mode:** `package.json` sets `"n8n": { "strict": true }`, `eslint.config.mjs` is the unmodified n8n default, and there is no `overrides` field. `pnpm run lint` (n8n-node lint) reports no problems.
- **REST only, no runtime dependencies.** The node no longer calls the MCP studio server, because n8n's verification lint (`no-mcp-protocol-client`) rejects MCP clients in community nodes. The only peer dependency is `n8n-workflow`.
- **Tests:** `pnpm test` passes 38 tests against recorded production responses.
- **Build:** `pnpm run build` succeeds, and the codex file `ThreeWs.node.json` ships in `dist`.
- **Scanner:** `npx @n8n/scan-community-package <unpacked tarball>` reports that the package passed the security checks that run before publishing. The npm provenance and attested-source checks can only run after publishing.
- **Real n8n:** `pnpm run e2e` installed the packed tarball in self-hosted n8n 2.49.8 (`n8nio/n8n:2.49.8`) and ran the tour workflow against production with a real key. All six nodes succeeded: Asset > Get Many (2 lamps), Model > Inspect with side and top PNG renders, Asset > Get Embed Code, Model > Generate with Wait for Completion off, and Job > Get. A second run with a bad key failed the node with the sign-in message.
- **Live through the built code:** Generate From Image (trellis_selfhost, about 9 minutes in a busy queue) and Rig (about 1 minute) both finished with GLBs. A draft text generation finished in about 15 minutes, so the timeout defaults are now 1200s for Generate and Generate From Image, and 1800s for Avatar.
- **Not run:** the AI Agent tool path, because this machine has no LLM credential for n8n's chat model nodes. The node sets `usableAsTool: true`. The demo video below exercises it.
- **Dependency audit:** n8n's own CLI (`@n8n/node-cli`, dev only) and the `n8n-workflow` peer pin, exactly, packages with published advisories: qs 6.16.0, stream-json 1.9.1, uuid 10 (through langchain), minimatch 10 and glob 11 (through typescript-eslint, rimraf, ts-morph and oclif), and zod 3.25.76. Strict mode rejects an `overrides` field in `package.json`, so the dev tree is installed with pnpm and the overrides live in `pnpm-workspace.yaml`, which lifts qs to 6.17.1, stream-json to 3.9.0, uuid to 11.1.1, minimatch to 11.0.10 and glob to 14.0.7. Lint, build, the tests and the scanner all pass on that tree (2026-12-03). `pnpm audit` then reports only zod 3.25.76: `n8n-workflow` is built against the zod 3 API and no patched 3.x exists, so it stays until n8n moves to zod 4. `.pnpmfile.cjs` drops `n8n-workflow`'s duplicate zod peer so pnpm gives it its own zod 3 instead of the CLI's zod 4, as npm did. None of this ships: the node imports only `n8n-workflow`, which the host n8n provides, and the published tarball holds only `dist`, the README, the license and `package.json`.

## 1. Publish to npm (owner decision)

Since 2026-05-01 n8n only verifies packages that were published from GitHub Actions with npm provenance. CLAUDE.md says this repository does not use GitHub Actions, so pick one path:

1. **Verified (recommended for the listing).** Allow one tag-triggered publish workflow for this folder. On npmjs.com, add a trusted publisher for `n8n-nodes-three-ws` (GitHub Actions, repository `nirholas/three.ws`, workflow `publish-n8n.yml`). Then save the workflow below as `.github/workflows/publish-n8n.yml`. Releasing is then `git tag n8n-v0.3.0 && git push threews n8n-v0.3.0`.
2. **Unverified.** Run `npm publish --access public` from this folder. Self-hosted users can install it by name, but n8n will not verify it, so there is no Cloud install and no listing page.

The workflow for path 1, kept here and not in `.github/workflows` until the owner approves it:

```yaml
name: Publish n8n node
on:
  push:
    tags: ['n8n-v*']
permissions:
  contents: read
  id-token: write
jobs:
  publish:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: integrations/n8n
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          registry-url: https://registry.npmjs.org
      - run: npm install -g npm@latest
      - run: corepack enable
      - run: pnpm install --frozen-lockfile
      - run: pnpm run lint
      - run: pnpm test
      - run: pnpm run build
      - run: npm publish --provenance --access public
```

With a trusted publisher configured, npm reads the GitHub OIDC token and no npm token secret is needed.

## 2. Submit in the Creator Portal

Once the package is on npm, sign in at [creators.n8n.io](https://creators.n8n.io/nodes) and submit `n8n-nodes-three-ws`. Suggested copy:

- **Name:** three.ws
- **Short description:** Generate, refine, rig and inspect 3D models and avatars, and search thousands of free CC0 3D assets, from any workflow or AI agent.
- **Repository:** https://github.com/nirholas/three.ws/tree/main/integrations/n8n
- **Documentation:** the README in this folder

n8n's review can take up to four weeks.

## 3. Record the demo video

Record in one uncut take on self-hosted n8n, after the package is on npm:

1. Start n8n with `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true`, open **Settings > Community Nodes > Install**, and install `n8n-nodes-three-ws`.
2. Add a **three.ws API** credential with a key from https://three.ws/dashboard/api-keys and show the credential test passing.
3. Import `examples/three-ws-tour.workflow.json`, select the credential, and run it. Open the Inspect node's binary tab to show the rendered views, and open a `viewerUrl`.
4. Run Model > Generate with Wait for Completion on, and open the finished model in the viewer. Then run Model > Refine on its `glbUrl` with "make it metallic".
5. Add an AI Agent node with any chat model, add three.ws as a tool (Asset > Get Many, Query defined by the model), and ask: "Find me a free 3D lamp and give me the embed code."

To rehearse before publishing, `THREE_WS_API_KEY=... DOCKER="sudo docker" pnpm run e2e -- --ui` starts the same n8n release with the node preinstalled and the tour imported. Step 1 needs the real npm install.
