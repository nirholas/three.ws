# Build: X Chat support for X's official API simulator (xdevplatform/playground)

You are building one complete open-source contribution from start to finish. This file is self-contained. It does not depend on any other prompt, file, or earlier conversation. Read all of it before starting.

## The goal

`xdevplatform/playground` is X's official local server that **simulates the X API v2**, so developers can build and test without spending real API credits or touching real accounts. As of 2026-12-18 it covers the old DM endpoints (`dm_conversations`, `dm_events`) and media, but **not X Chat**, X's new end-to-end encrypted messaging (`/2/chat/*`).

X is pushing X Chat bots hard. `xdevplatform/xchat-agent-skeleton` (Grok and Grok Imagine in encrypted DMs) and `xchat-grokbot-helper` are updated daily. Right now, anyone building an X Chat bot has to test against production with real accounts and real encryption keys. That's slow, costly, and risky.

**Add complete, faithful X Chat simulation to the playground**, so any X Chat bot can be developed and tested in CI with no real account:
- conversations, 1:1 and group;
- message events, including ciphertext the real crypto library can decrypt;
- the per-message key events and conversation key events;
- public keys and signing keys for users, including connected apps;
- sending messages, reactions, and edits;
- chat media upload (initialize, append, finalize) and download;
- the activity stream that finds new conversations and message requests;
- error and rate-limit behavior matching the real API.

Why this one: it's infrastructure every X Chat bot builder needs, and X's own developer team would benefit from it. It's clearly helpful, not promotional. Even if X never merges it, a polished public fork plus a CI recipe is useful to the whole X Chat bot community. It also unblocks testing for the owner's own X Chat bot.

## Who you are working for

- The owner is GitHub user `nirholas`, who builds three.ws. This contribution must not mention three.ws in code or docs. The PR author is the attribution.
- Commit identity is `nirholas <22895867+nirholas@users.noreply.github.com>`. Check `git config user.email` before every commit. Never use any other name or email.
- Build in a **private** repo `nirholas/x-playground-xchat`, created as a mirror of `xdevplatform/playground`'s `main` (clone it, then push it to the new private repo). Keep upstream history intact so a PR can be made from it later. Commit to `main` there and push after every working step.
- Never commit secrets.
- Build without asking. Pick the conventional default, write it down in the ledger, and keep going.
- Stop only for things that belong to the owner: forking publicly, opening the upstream PR, **signing X's CLA** (the xdevplatform repos have a CLA check), and making anything public. Do everything up to that line, then list it under **Owner actions** at the very end.

## Environment (Google Cloud Shell)

- `/home` is about 4.8 GB and shared. The root disk (where `/tmp` lives) is often above 95% full. Check `df -h / /home` before any install over 200 MB. If less than 1.5 GB is free, don't start the install. Push your work, write "paused: disk" in the ledger, and stop with a clear report.
- The machine can reboot without warning and wipe `/tmp`, so push after every chunk of work.
- Go may need installing into your scratchpad: download the official tarball matching the playground's `go.mod` version. Python 3.10 or newer is available for the crypto library `chatxdk`.

## Public wording rules

- Never say or imply that X, xAI/SpaceXSI, or Cursor endorses or partners with the owner or three.ws.
- No Elon Musk, Tesla, SpaceX, or Starship themes.
- No crypto or tokens. Here "crypto" means only the encryption that X Chat uses.

## Resumability: this prompt may run more than once

1. Run `gh repo view nirholas/x-playground-xchat`. If it exists, read its `LEDGER.md` and continue from where it stops.
2. Keep `LEDGER.md` updated: decisions, the endpoint coverage matrix, evidence, and open items. Push after each phase.
3. Before building, re-check upstream: is X Chat still missing from `xdevplatform/playground` `main` and from its open PRs? If someone has added it, switch to improving what exists and note this.

## Study first (required)

- **The playground:** all of it. How endpoints are defined (the OpenAPI spec, validation, and the `examples/` JSON), how state is stored, how auth is simulated, its tests, its CI, and `CONTRIBUTING`, the CLA, and PR conventions.
- **Read upstream's PR history** (open and closed) to learn what the maintainers accept.
- **X Chat docs:** `https://docs.x.com/xchat/introduction.md` and every page it links to. Also the X API OpenAPI spec, if a current one includes `/2/chat/*`.
- **`xdevplatform/xchat-agent-skeleton` and `xdevplatform/xchat-grokbot-helper`, read completely.** The helper README documents the exact shapes:
  - per-message keys (`contents_encryption_version` 1);
  - `conversation_key_events`;
  - key versions;
  - connected apps in public keys;
  - the hyphen form (`111-222`) versus the colon form (`111:222`) of conversation IDs;
  - the base64 media download format;
  - the upload tools;
  - group events (renames, adds, disappearing-message settings, key changes);
  - and reactions, edits, and deletes.

  **These details are what make a simulator faithful or useless.**
- **`chatxdk` on PyPI,** pinned to the version the skeleton and helper use. The simulator must produce key material and ciphertext that real `chatxdk` clients can open and verify.

## What to build

1. **An endpoint coverage matrix in the ledger:** every documented `/2/chat/*` endpoint and the activity stream, its request and response shapes, scopes, and errors.
2. **Simulated X Chat users:**
   - Generate real key pairs and Juicebox-like configs for simulated users, in a test-only form.
   - Document clearly that this is test crypto and never production.
   - Expose public keys through the users' public-key endpoints, with all fields, including connected apps.
3. **Conversations and events:**
   - Create 1:1 and group conversations, and send messages encrypted the real way.
   - Store events with correct sequence IDs and both conversation ID forms where the real API uses them.
   - Cover reactions, edits, deletes, and system events.
   - Paginate exactly as the real API does.
4. **Media:** chunked upload with real size limits, and download in the real base64 envelope (up to 16 MiB).
5. **Activity stream:** new messages and message requests from users who don't follow the bot, delivered the way the real stream delivers them.
6. **Test helpers:** a seeding API or CLI for test fixtures, such as "user A sends bot B a photo". Then a test can drive a full bot conversation.
7. **Errors:** missing scopes, wrong ID form, key version mismatch, rate limits (with the real headers), oversized media, and unknown conversations. All shaped exactly like the real API.
8. **Proof it works:**
   - An end-to-end test that runs the **unmodified** `xchat-agent-skeleton` bot against the playground. It receives a message, decrypts it, replies, and the simulated user decrypts the reply.
   - The same for an image round trip.
   - If the skeleton needs a base-URL override to point at the playground, check whether it already supports one. If it doesn't, write that change as a separate small patch (a second contribution to `xchat-agent-skeleton`), and keep the playground test runnable with it.
9. **Docs:**
   - A playground README section on X Chat.
   - A "test your X Chat bot in CI" guide with a GitHub Actions example.
   - The limits of the simulation, stated plainly.

## Phases (push and update the ledger after each)

1. Study, then the coverage matrix.
2. Simulated users and keys, with a cross-check that `chatxdk` accepts them.
3. Conversations, events, and messages. Ciphertext round-trip tests.
4. Media upload and download.
5. Activity stream, seeding API, and errors and rate limits.
6. End-to-end tests with the unmodified skeleton bot.
7. Docs, then tests and audit.
8. Independent review and fixes. Then the final report.

## Quality bar (definition of done)

**No shortcuts.** No stubbed endpoints returning canned JSON that real clients can't use, and no TODOs.

**Tests:**
- Go unit tests for every endpoint and error.
- Golden tests on response shapes, matched against the documented examples.
- The Python cross-tests with real `chatxdk`.
- The skeleton bot end-to-end tests.
- `go vet`, `staticcheck` if upstream uses it, and upstream's CI passing locally.
- Match upstream's code style exactly. Keep the diff reviewable: split it into logical commits.

**Security:**
- Test keys can never be mistaken for real ones (clear prefixes and warnings).
- No network calls to real X.
- Inputs are validated.
- Run `govulncheck` with a clean result.

**Review:**
- Run the `code-review` skill at high effort.
- Then start a fresh subagent with none of your context. Give it this spec, the X Chat docs, and the diff, and ask it to find places where the simulation differs from the real API.
- Fix every verified finding.

**PR draft:** following upstream conventions, describing what it adds, why bot builders need it, how it was tested, and its limits. Include a short screen recording or terminal recording (asciinema or GIF) of the skeleton bot talking to the playground.

## Final report (your last message)

1. What was built, with the private repo URL and the final commit.
2. Evidence: the coverage matrix, test counts and the commands to reproduce them, and the end-to-end results.
3. Known differences from real X Chat.
4. The review findings and how each was fixed.
5. **Owner actions**: write this section only after everything above is complete. Number each item and give the exact steps.
   - Sign X's CLA.
   - Fork `xdevplatform/playground` publicly and push the branch.
   - Open the PR with the prepared description.
   - Optionally, open the small skeleton PR.
   - Optionally, announce it.

If you have a persistent memory system, save one project memory with the repo, its state, and the open owner actions.
