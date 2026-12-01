# Publishing three.ws 3D Forge to the EmDash plugin registry

This is an owner step. The package is built, tested and validated in-repo. Publishing needs a three.ws identity on the AT Protocol (Bluesky) network, which only the owner can create.

## What the listing gets us

- **A plugin page** on the EmDash plugin directory, crediting "three.ws" as the author and linking to `https://three.ws`.
- **A brand mention** in the directory search and on that page.
- **An install path** for every EmDash site.

The author link is `rel="ugc nofollow noopener noreferrer"`, so it passes no search ranking. The "dofollow backlink" advice circulating on X is out of date. The value is the listing, the mention and the installs, not link equity.

## One-time: a `three.ws` handle on Bluesky

The manifest pins `"publisher": "three.ws"`. The CLI resolves that handle to a DID and refuses to publish if the logged-in account does not match. As of 2026-11-28 the handle does not resolve: `_atproto.three.ws` has no TXT record and `https://three.ws/.well-known/atproto-did` answers 404.

1. Create a Bluesky account at [bsky.app](https://bsky.app) under the company email. Any starting handle works.
2. In Bluesky, open **Settings > Account > Handle > I have my own domain** and enter `three.ws`.
3. Choose the **DNS panel** option and add the TXT record Bluesky shows:
   - Host: `_atproto.three.ws`
   - Value: `did=did:plc:...`
4. Press **Verify DNS record**. The account's handle is now `three.ws`.
5. Confirm it resolves:

   ```bash
   curl -s "https://bsky.social/xrpc/com.atproto.identity.resolveHandle?handle=three.ws"
   # {"did":"did:plc:..."}
   ```

## Publish

```bash
cd integrations/emdash/three-ws
npm install
npm test                    # manifest validation + the sandbox suite
npm run login -- three.ws   # opens the atproto OAuth sign-in in a browser
npm run publish             # builds, bundles and publishes the release to the registry
```

`publish` runs these steps:

1. Builds the bundle and uploads it to the account's PDS.
2. Writes the package profile, using the name, description, keywords and the four `docs/*.md` sections.
3. Writes the `0.1.0` release record.

The directory then indexes the release. Check it with:

```bash
npx emdash-plugin info three.ws/three-ws
```

## Later releases

Bump `version` in `package.json`, then run `npm test && npm run publish`.

The trust contract covers capabilities, `allowedHosts` and storage. Changing any of them needs a version bump, because installed sites consented to the old contract and are asked again.

Do not run `emdash-plugin release setup`. It generates a GitHub Actions workflow, and this repository does not use GitHub Actions.
