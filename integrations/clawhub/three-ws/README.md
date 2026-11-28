# three.ws skills for ClawHub (OpenClaw)

The three.ws 3D skills, packaged for [ClawHub](https://clawhub.ai), the skill
registry for [OpenClaw](https://github.com/openclaw/openclaw) agents. Once
published, an OpenClaw user installs one with:

```bash
openclaw skills install @<owner>/generate-3d-model
```

where `<owner>` is the ClawHub handle the skills were published under.

Each skill page on ClawHub shows the setup steps, including the free signup at
https://three.ws/register and the API key page.

## Skills

- `generate-3d-model`: text to a textured GLB on the free lane. Needs `THREE_WS_API_KEY` and `curl`.
- `create-3d-avatar`: text or image to a rigged, animation-ready avatar. Needs `THREE_WS_API_KEY` and `curl`.
- `rig-a-model`: auto-rig an existing GLB. Needs `THREE_WS_API_KEY` and `curl`.
- `find-3d-assets`: search the CC0 asset, character and motion catalog. Needs `curl`, no account.
- `anatomy`: explain a machine as an interactive 3D cutaway. Needs `curl`, no account.
- `embed-three-ws-avatar`: put a live `<agent-3d>` avatar on any site. Needs nothing.

## Layout

- `skills/<name>/`: generated. Do not edit. Produced by
  [`scripts/build-clawhub-skills.mjs`](../../../scripts/build-clawhub-skills.mjs)
  from [`public/skills/3d-studio/`](../../../public/skills/3d-studio), which is
  itself generated from the canonical pack in [`.agents/skills/`](../../../.agents/skills).
- `clawhub.json`: the only hand-edited file. Display name, ClawHub categories
  and topics per skill.

What the build changes relative to the portable pack:

- Adds `metadata.openclaw` frontmatter (`requires.env`, `requires.bins`,
  `primaryEnv`, `envVars`, `homepage`). The requirements are derived from the
  skill text, so they always match what the instructions do. ClawHub's security
  analysis flags a skill that uses an env var it does not declare.
- Drops `license: MIT`. Everything on ClawHub is MIT-0 and the registry rejects
  per-skill license terms.
- Inserts a Setup section after the title: signup, key creation, and how to hand
  the key to OpenClaw (`THREE_WS_API_KEY` or `skills.entries.<name>.apiKey`).

## Commands

```bash
npm run build:clawhub-skills          # regenerate skills/ after the pack changes
npm run check:clawhub-skills          # drift gate (part of npm run gate)
npm run clawhub:publish               # dry run for every skill
npm run clawhub:publish -- --live     # publish (owner-approved)
npm run clawhub:publish -- --check    # what ClawHub serves now, with page URLs
```

Order after editing a skill in `.agents/skills/`:
`npm run build:openai-skills && npm run build:clawhub-skills`.

## Publishing

1. Sign in once on the publishing machine: `npx clawhub@0.27.0 login`
   (GitHub device flow). Set `CLAWHUB_OWNER=<handle>` to publish under an org
   instead of the signed-in user.
2. Commit the generated tree and push it to `threews/main`. Every release carries
   GitHub provenance (repo, commit, path), so `--live` refuses when HEAD is not on
   `threews/main` or the package directory has uncommitted changes.
3. `npm run clawhub:publish -- --live`. Categories and topics are sent only on a
   skill's first publish; ClawHub keeps them afterwards, and resending them would
   mint a new version on every run.
4. ClawHub holds each release as pending until its automated security scan
   passes. `npm run clawhub:publish -- --check` lists each skill's live version
   and its page at `https://clawhub.ai/<owner>/skills/<name>`.

Later updates: rebuild, commit, push, and run `--live` again. Unchanged skills
are skipped by ClawHub; changed ones get the next patch version.
