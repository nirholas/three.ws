# Submitting the three.ws app to Zapier

A public Zapier integration gets an app page in Zapier's directory (zapier.com/apps), a place in the Zap editor's app search for every Zapier user, and links back to three.ws. Once it is public, three.ws is also enrolled in the Zapier Integration Partner Program ([docs/partners/promotion-programs.md](../../docs/partners/promotion-programs.md)).

The path: register the integration, push it, test every step in real Zaps, get users onto it, then submit it for review from the Zapier Developer Platform.

## State

Checked 2026-12-10:

- **Definition:** 6 triggers, 8 actions, 3 searches, a search-or-create and 4 hidden dropdown triggers, connected with a three.ws API key. The connection test is `GET /api/v1/me`.
- **Schema:** `npm run validate` (Zapier's own `zapier-platform validate`) and `test/definition.test.js` pass.
- **Live run:** `ZAPIER_LIVE=1 THREE_WS_API_KEY=<Connector key> npm test` passes against production inside `zapier-platform-core`'s app tester. It runs every trigger, action, search and dropdown, a bad key, and the not-found and error cases. `test/fixtures/live-run.json` is that run, and `npm test` replays it request by request.
- **Not done yet:** nothing has been pushed to Zapier, because there is no Zapier developer account linked to this directory. Steps 1 and 2 do that.

## Owner steps

1. **Zapier account and CLI login.** Sign up at zapier.com with a `@three.ws` address. Zapier asks that the person who submits a public integration works for the company that owns the app, and checks that against the email domain. Then, from this directory:

   ```bash
   cd integrations/zapier
   npm install
   npx zapier-platform login
   ```

2. **Register and push.**

   ```bash
   npx zapier-platform register "three.ws" \
     --desc "Generate textured 3D models from text and run AI agents with their own wallets, pages and tools." \
     --url https://three.ws --audience global --role employee --category ai-agents
   npx zapier-platform push
   ```

   `register` writes `.zapierapprc`, which links this directory to the integration. Commit it, so the next push updates the same integration. `push` builds, validates and uploads version 1.0.0. Running `push` again updates that version in place, and bumping `version` in `package.json` creates a new one.

3. **Finish the listing in the Developer Platform** (developer.zapier.com > three.ws):
   - **Settings:** upload a 256 x 256 PNG logo with a transparent background (made from `public/logo.png`), and paste the description from step 2.
   - **Homepage URL:** `https://three.ws`. **Documentation:** `https://three.ws/docs/zapier`.

4. **Test every step in real Zaps.** Connect three.ws in the Zap editor with a Connector key from a test account (create it at three.ws/dashboard/api-keys with the Connector preset). Build and turn on Zaps that use each step at least once:
   - Generate 3D Model (draft), then Find 3D Model Generation with the job ID, then Save 3D Model to Library with the GLB URL, then Update 3D Model.
   - New 3D Model Generated, 3D Model Generation Failed, and New 3D Model in Library, each feeding any action (a Zapier table or an email to yourself).
   - Create Agent, Update Agent, Send Message to Agent, Start Agent Run, Find Agent, Find or Create Agent, and Delete Agent.
   - New Agent, New Agent Message, and Agent Run Finished.
   - Find 3D Model in Library by name.

   Every step must pass its test in the editor and show real sample data. Keep personal data out of the inputs: use test names and prompts only.

5. **Get users onto it.** Zapier's review expects live Zaps from real users who are not the developer; people who went through it report a minimum of three. Make an invite link:

   ```bash
   npx zapier-platform users:links
   ```

   Share it with three.ws users who already automate with Zapier, or invite specific people with `npx zapier-platform users:add <email>`. Each one needs to connect three.ws and turn on at least one Zap.

6. **Submit for review.** In the Developer Platform, open three.ws > Publishing and work through the checklist it shows (it lists any rule the integration still misses), then submit. Zapier reviews it and answers by email. After approval, the integration launches in beta with its own app page, and leaves beta automatically once enough users keep it running.

If the reviewers ask for changes, edit the module, run `npm test` and `npm run validate`, re-record the live run if a request changed (`ZAPIER_LIVE=1 ZAPIER_RECORD=1 THREE_WS_API_KEY=<key> npm test`), and run `npx zapier-platform push` again.
