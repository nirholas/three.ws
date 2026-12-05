# AEO: how three.ws shows up in AI answers

AEO (answer engine optimization) measures whether AI assistants name, cite and
recommend three.ws when a buyer asks for what it does, and fixes what they get
wrong. This folder holds the frozen question set, every collected answer, the
reports built from them, and the write-ups.

- `prompts.json`: the frozen question set (20 discovery questions, 4 branded).
- `runs/<date>/answers/`: one JSON file per question and run, straight from the
  transcript.
- `runs/<date>/classified/`: cached classifier verdicts (who was recommended).
- `runs/<date>/report.md`: the generated report for that run.
- `findings.md`, `actions.md`, `outreach.md`: what the runs showed, what to do
  about it, and the third-party pages to get onto.
- `manual.md`: the same questions, ready to paste into engines this tooling
  cannot drive.

## The question set

Discovery questions never name three.ws. They come in two groups:

- **Category** questions use the buyer's category words ("best text-to-3D
  generator that exports GLB").
- **Problem** questions describe the pain in plain words, the way someone who
  has never heard of the category would ask ("I can't model, can I describe
  objects and get files for my game engine?"). `aeo-collect.mjs --check`
  rejects a problem question that uses any word in `bannedInProblem`
  (category vocabulary and vendor names), because that would measure the
  category again.

Each question belongs to a buyer job (`job`), and the ten marked `top` get
three runs each so one lucky answer does not decide the result. Branded
questions (B01-B04) check what the AI says about three.ws once it is named.

IDs are frozen. Never reword or renumber an existing question: add a new ID.
Comparing runs only works when the same ID always means the same words.

## Outcomes

The analyzer keeps four outcomes apart, because each needs different work:

- **Retrieved**: a three.ws URL came back in a search the AI ran. If this is
  zero, the problem is indexing and third-party coverage, not page copy.
- **Cited**: the answer links a three.ws page as a source.
- **Mentioned**: the answer names three.ws anywhere.
- **Recommended**: the answer tells the buyer to pick three.ws. A small model
  (`claude-haiku-5-5`) reads each answer once and lists the products it
  recommended; the verdict is cached in `classified/` so reruns are free.

The report also lists who was recommended instead (overall and per job), the
domains and pages the answers cited, every three.ws URL seen anywhere, the
first query the AI typed (and any brand names it added that the buyer never
wrote), and which answers came from training data without a search.

## Running it

```bash
npm run aeo:collect -- --check                # validate the question set
npm run aeo:collect                           # today: 3 runs for top, 1 for the rest, 2 per branded
npm run aeo:collect -- --ids Q09,B02 --runs 3 # a subset
npm run aeo:analyze -- --date 2026-12-05      # classify and write report.md
npm run aeo:analyze -- --date 2026-12-12 --baseline 2026-12-05
```

Collection is resumable: an answer file that already exists is skipped, so a
failed or interrupted pass is finished by running the same command again. A
full pass is 48 answers and cost $3.74 on 2026-12-05.

### Clean sessions

Each answer comes from `claude -p` started in an empty temporary directory
with:

```
--output-format stream-json --verbose
--setting-sources project
--strict-mcp-config --mcp-config '{"mcpServers":{}}'
--tools WebSearch,WebFetch --allowedTools WebSearch,WebFetch
--disable-slash-commands
```

That removes the user's CLAUDE.md, memory, plugins, MCP servers and skills, so
the answer is what a stranger would get. `--tools` matters, not only
`--allowedTools`: without it the other built-in tools stay visible and the
model wanders into them instead of searching. The first pass on 2026-12-05 ran
without `--tools`; it is kept in `runs/2026-12-05-default-tools/` for
comparison, and its report says "tool set not recorded". Every answer now
records the tool set in its `tools` field and the report header reads it from
there.

## Limits

- Only Claude Code (Claude with web search) is measured automatically. ChatGPT,
  Gemini, Perplexity and Copilot need the manual sheet in `manual.md`.
- Answers vary run to run and day to day. Read a single run as a sample, and
  compare runs by question ID over weeks, not one day against the next.
- Many answers skip search and come from training data. On-site changes cannot
  move those; they move with third-party coverage and the next model training.
- The recommended outcome depends on the classifier's reading. The cached
  verdicts are in the run folder and can be checked by hand.

## Weekly cadence

Run a full collect and analyze once a week against the previous week as
baseline, read the branded answers for wrong facts first, and fix the page
that states the wrong fact before anything else. `tests/pricing-facts.test.js`
pins the pricing and home page facts AI answers quoted wrong, so they cannot
drift from the code again.
