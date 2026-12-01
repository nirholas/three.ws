# Submitting the three.ws app to Make

Make lists verified apps in its module picker and on a public app page at make.com/en/integrations, which links back to three.ws. To get there, an app needs an API key connection, a module for each main action, a successful scenario run for each module, and one scenario that shows an API error. Then the owner requests review. Make's review has taken "a few weeks" for others.

## State

Checked 2026-11-28:

- **Definition:** 14 modules (12 actions and searches, an instant trigger, a universal API call), 5 RPCs, an API key connection and a webhook. The connection test is `GET /api/v1/me`.
- **Live run:** `MAKE_LIVE=1 npx vitest run tests/make-app-live.test.js` passed against production with a Connector key. It ran every module and RPC, the connection test, the webhook attach and detach, and the 404 error case.
- **Replay and review rules:** `npx vitest run tests/make-app.test.js` passes. It checks help texts, labels, limits on searches, sanitized credentials, typed errors, groups and the allowed IML, and it replays the recorded run request by request.
- **Push:** `node scripts/make-app.mjs push --dry-run` plans 98 Custom Apps API calls. It has not run against a Make account yet, because no Make account or token exists. Step 1 covers that.
- **Agent events:** Watch Events on `agent.created`, `agent.updated` or `agent.deleted` needs the webhook fix from 2026-11-28 to be deployed. Before that fix, those three events were listed but never sent. The other event types already work in production.
- **Docs URL:** `https://three.ws/docs/make` goes live with the next deploy.

## Owner steps

1. **Make account and token.** Sign up at make.com; the free plan is enough. Under Profile > API access, create a token with the `sdk-apps:read` and `sdk-apps:write` scopes. Note the zone in your Make URL (`eu1`, `eu2`, `us1` or `us2`).
2. **Push the app.**

   ```bash
   MAKE_API_TOKEN=<token> MAKE_ZONE=<zone> node scripts/make-app.mjs push
   ```

   It prints the app's URL in Make. Running it again updates the app in place.
3. **Make every module visible.** In Make, open Custom Apps > three.ws > Modules. Set each module to visible.
4. **Build the review scenarios.** Create a three.ws connection with a Connector-preset key from a test account, then build these scenarios and run each one successfully:
   - Generate a 3D Model, then Get a 3D Model Generation (map the job ID).
   - Save a 3D Model to My Library (use a GLB URL from a finished generation), then Get a 3D Model, Update a 3D Model, and List My 3D Models.
   - Create an Agent, then Get an Agent, Update an Agent, Send a Message to an Agent, List Agents, and Delete an Agent.
   - Watch Events on `forge.completed`. Turn the scenario on, generate a model at three.ws/forge, and let the trigger run.
   - Make an API Call on `/api/v1/me`.
   - The error scenario: Get an Agent with the ID of the agent the previous scenario deleted. It must stop with `[404] No agent with that id.`

   Keep personal data out of the inputs: use test names and prompts only. For each scenario, open the successful run and copy its link from the History tab.
5. **Request review.** In Custom Apps > three.ws, open the review form. Paste one run link per module, plus the error scenario's link. Enter `https://three.ws/docs/make` as the documentation URL. Then click Request review.

Reviewers answer by email. If they ask for changes, edit `integrations/make/app.mjs`, run `npx vitest run tests/make-app.test.js`, re-record the live run if a request changed, and run step 2 again.
