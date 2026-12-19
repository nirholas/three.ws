# Build: real fixes and features for xAI's SDKs (xai-sdk-python, plus xai-sdk-ts issues)

You are building one complete open-source contribution from start to finish. This file is self-contained. It does not depend on any other prompt, file, or earlier conversation. Read all of it before starting.

## The goal

Make a set of **high-value, merge-ready contributions** to xAI's official SDKs, found by actually *using* them hard, not by guessing.

- **`xai-org/xai-sdk-python`** (668 stars) merges outside contributors regularly. Since June 2026 one outside author has had 17 PRs merged, and several others have had 1 to 3. **Target PRs here.**
- **`xai-org/xai-sdk-ts`** (`@grok/sdk`): since June 2026 almost every merge is by Eric Zakariasson, xAI's SDK and cookbook maintainer. Outside PRs rarely land. **Target well-written issues here**, each with a minimal reproduction and a proposed patch in the issue body. Prepare a PR only if the repo's `CONTRIBUTING` invites them.

Why this one: SDK fixes reach every Grok developer. Being a known, reliable SDK contributor builds a real relationship with the xAI developer team, who also run the cookbook, Grok Build's plugin catalog, and the Grok Bot directory.

## Who you are working for

- The owner is GitHub user `nirholas`, who builds three.ws. Contributions must not mention three.ws.
- Commit identity is `nirholas <22895867+nirholas@users.noreply.github.com>`. Check `git config user.email` before every commit. Never use any other name or email.
- Work in a **private** repo `nirholas/xai-sdk-work`. It holds:
  - the ledger;
  - the exploratory test harness;
  - one folder per contribution, with its patch (as a `git format-patch` series against upstream `main`), its tests, and its PR or issue text.

  Also keep private mirrors of each upstream (`nirholas/xai-sdk-python-work` and `nirholas/xai-sdk-ts-work`, private, upstream history intact), with one branch per contribution, so PRs can be opened later. Commit and push after every step.
- Never commit secrets.
- Build without asking. Pick the conventional default, write it down in the ledger, and keep going.
- Stop only for things that belong to the owner: public forks, opening PRs or issues upstream, signing any CLA, and spending money. Do everything up to that line, then list it under **Owner actions** at the very end.

## Environment (Google Cloud Shell)

- `/home` is about 4.8 GB and shared. The root disk (where `/tmp` lives) is often above 95% full. Check `df -h / /home` before any install over 200 MB. If less than 1.5 GB is free, don't start the install. Push, write "paused: disk" in the ledger, and stop with a clear report.
- The machine can reboot and wipe `/tmp`, so push often.
- Python 3.10 or newer is available. Node is at `/usr/local/nvm/versions/node/v26.14.0/bin`.
- **xAI key:** none was found on this machine as of 2026-12-18. Look for one without printing it: `grep -rlE 'XAI_API_KEY' ~/.config`.
  - If found, live API exploration may spend at most **$10**.
  - Without a key, work from:
    - the SDK source;
    - its tests and mocks;
    - the protobuf definitions in `xai-org/xai-proto`;
    - the public docs at docs.x.ai;
    - open issues.

    Every finding must still be proven with a failing test against the SDK's own mocks or protocol fixtures.

## Public wording rules

- Never say or imply that xAI/SpaceXSI endorses or partners with the owner.
- No Elon Musk, Tesla, SpaceX, or Starship themes.
- No crypto.

## Resumability: this prompt may run more than once

1. Run `gh repo view nirholas/xai-sdk-work`. If it exists, read its `LEDGER.md` and continue from where it stops.
2. Before working on any candidate, check upstream's open and closed issues and PRs, so you don't duplicate work someone already did. Re-check right before declaring a contribution ready.

## Study first (required)

For each SDK:
- `CONTRIBUTING`, the PR template, CI, the test setup, code style, the release process, and the changelog.
- The **20 most recently merged outside PRs**, with their diffs, review comments, and how long they took. This is the clearest guide to what gets merged.
- All open issues, sorted by reactions.
- The docs at docs.x.ai for every API feature: chat, structured outputs, tools (functions, web, X search, code execution, collections, remote MCP), streaming, Imagine image and video, voice and realtime, batch, files, deferred completions, and usage and cost reporting.
- `xai-org/xai-proto`, to compare the protocol with what the SDK exposes.

## What to do

1. **Build a feature-coverage matrix** in the ledger:
   - every API feature in the docs and protos;
   - whether each SDK supports it;
   - typed or untyped;
   - streaming or not;
   - documented or not;
   - tested or not;
   - any gap between the Python and TypeScript SDKs.
2. **Exercise the SDKs** with a harness covering every feature, both sync and async in Python, and every streaming path. Hunt for:
   - wrong types or missing fields compared with the protos;
   - streaming edge cases: dropped final chunks, tool-call deltas, usage on the last chunk, cancellation;
   - retry and timeout behavior;
   - error mapping;
   - pagination;
   - file upload limits;
   - resource leaks: unclosed channels, sessions, or tasks;
   - thread safety;
   - doc examples that don't run.
3. **Rank the candidates** by user impact multiplied by chance of merge. A small, clear, well-tested fix beats a big feature. Good targets:
   - real bugs, with a failing test first;
   - typed coverage for API features the protos have but the SDK doesn't expose;
   - doc examples that fail;
   - missing async parity;
   - helpers that the maintainers' own merged PRs show they welcome.

   **Avoid** style churn, broad refactors, and adding dependencies.
4. **For each chosen contribution** (aim for 5 to 10 in Python and 3 to 6 TypeScript issues):
   - Write a failing test.
   - Write the fix, in the repo's exact style.
   - Update docs and the changelog if the repo does that.
   - Make the full test suite and lint pass locally.
   - Write a PR description in their template, or an issue with a minimal reproduction and a proposed patch.
   - Keep each contribution independent and small. **One concern per PR.**
5. **An honesty check per item:** "Would a maintainer be glad to get this?" Drop anything that fails it, and write down why.

## Phases (push and update the ledger after each)

1. Study, then the coverage matrix.
2. The harness and exploration, then the raw findings list with evidence.
3. Ranking, and a duplicate check upstream.
4. Contributions, one at a time: test, fix, suite, then description.
5. Independent review and fixes. Then the final report.

## Quality bar (definition of done)

**No shortcuts.** Every contribution has:
- a test that fails before the change and passes after;
- the full upstream suite passing;
- lint and type checks passing;
- no unrelated changes.

No speculative "improvements" without evidence.

**Review:**
- Run the `code-review` skill at high effort on each patch.
- Then start a fresh subagent with none of your context. Give it the patch series and upstream `main`, and ask it which patches a maintainer would reject, and why.
- Fix or drop accordingly.

## Final report (your last message)

1. The coverage matrix summary, with the private repo URL.
2. Each contribution: title, kind (bug, feature, or docs), impact, test evidence, the branch or patch path, and the PR or issue text path.
3. Candidates that were dropped, and why.
4. The review findings and how each was handled.
5. **Owner actions**: write this section only after everything above is complete. Number each item and give the exact steps.
   - Fork each SDK publicly and push the prepared branches.
   - Sign any CLA.
   - Open PRs in the recommended order: the smallest, clearest fix first, to build trust, and no more than 2 or 3 open at once.
   - Open the TypeScript issues.
   - Respond to review comments. The ledger has the context for each.

If you have a persistent memory system, save one project memory with the repo, its state, and the open owner actions.
