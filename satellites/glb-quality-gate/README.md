# three.ws GLB Quality Gate

The three.ws GLB Quality Gate is a GitHub Action for teams that keep 3D models in a repository. It explains what changed inside every `.glb` modified by a pull request. It
distinguishes harmless re-exports from changed materials, geometry, hierarchy, skeletons, and
animation clips, then comments the result and writes the same report to the workflow summary.

## Use it

```yaml
name: Review 3D models

on:
  pull_request:
    paths:
      - "**/*.glb"

permissions:
  contents: read
  pull-requests: write

jobs:
  glb-quality:
    runs-on: ubuntu-latest
    steps:
      - uses: nirholas/glb-quality-gate@v1
        with:
          fail-on: breaking
```

No checkout step is required. The Action reads both model versions through the GitHub API,
which also avoids incomplete shallow-clone comparisons.

## Severity

| Level | Meaning |
| --- | --- |
| `none` | The models are structurally identical. |
| `cosmetic` | Metadata changed without an observable rendering change. |
| `minor` | Appearance changed while the model's structure remained usable. |
| `major` | Geometry or hierarchy changed and dependent content should be checked. |
| `breaking` | A named mesh, material, joint, or animation dependency disappeared. |

Added files are `minor`; removed files are `breaking`. Renames compare the previous path with
the new path. The default threshold fails only at `breaking`.

## Inputs and outputs

| Name | Default | Purpose |
| --- | --- | --- |
| `github-token` | `github.token` | Reads the base/head files and creates or updates the report comment. |
| `fail-on` | `breaking` | First severity that fails the job. |
| `max-files` | `20` | Review cap for a single pull request, from 1 to 100. |
| output `severity` | | Highest severity across reviewed models. |
| output `files-checked` | | Number of GLB files included in the report. |

The Action only runs on `pull_request` events and uses the `node24` runtime. It reviews files whose
name ends in `.glb` (case-insensitive) and posts one report comment per pull request, updating that
comment on later pushes.

Pull requests from forks may receive a read-only token. The Action still writes the workflow
summary and applies the gate; it emits a warning when GitHub refuses the comment.

## FAQ

### How do I check .glb files in a GitHub pull request?

Add a workflow that triggers on `pull_request` with `paths: ["**/*.glb"]` and a job that runs `uses: nirholas/glb-quality-gate@v1`, as shown above. Give the workflow `contents: read` and `pull-requests: write` permissions. No checkout step is needed.

### What counts as a breaking change to a 3D model?

A named mesh, material, joint or animation clip that dependent content relies on has disappeared. A removed file is also `breaking`. Changed geometry or hierarchy is `major`, a changed appearance with a usable structure is `minor`, and metadata-only changes are `cosmetic`.

### How do I make the job fail, or stop it from failing?

Set `fail-on` to the first severity that should fail the job: `none`, `cosmetic`, `minor`, `major` or `breaking`. The default is `breaking`. The `severity` output holds the highest severity found, so a later step can act on it without failing the job.

### Does it need a token, a checkout or any external service?

It needs only the workflow's own `github.token`, which is the default for `github-token`. It reads the base and head versions of each model through the GitHub API instead of a checkout. The comparison runs inside the job using the `@three-ws/glb-diff` engine.

### How many files does it review, and what about renamed ones?

Up to `max-files` per pull request (default 20, allowed 1 to 100), and the report notes how many were omitted. A renamed model is compared against its previous path, and an added file counts as `minor`.

### Why was no comment posted on my pull request?

Pull requests from forks may only get a read-only token, so GitHub refuses the comment. The Action then logs a warning, still writes the report to the workflow summary and still applies the `fail-on` gate.

### Is it the same as the three.ws visual model diff?

They share one diff engine, `@three-ws/glb-diff`. The Action posts a text report in the pull request, while https://three.ws/diff lets you inspect two models visually.

## Development

```bash
npm ci
npm test
npm run build
```

`dist/index.js` is committed because JavaScript Actions execute the bundled file. The diff
engine is the published [`@three-ws/glb-diff`](https://www.npmjs.com/package/@three-ws/glb-diff)
package, the same engine used by the [visual model diff](https://three.ws/diff).

## Release

After tests and the bundle pass, tag a release and move the stable major tag:

```bash
git tag -a v1.0.0 -m "three.ws GLB Quality Gate v1.0.0"
git tag -f v1 v1.0.0
git push origin v1.0.0
git push --force origin v1
```

The dedicated public repository and root `action.yml` make it eligible for publication in the
[GitHub Marketplace](https://docs.github.com/en/actions/how-tos/create-and-publish-actions/publish-in-github-marketplace).

## License

Apache-2.0
