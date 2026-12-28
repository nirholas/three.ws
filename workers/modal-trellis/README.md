# modal-trellis: our TRELLIS engine on Modal

Runs [workers/model-trellis](../model-trellis/README.md) (one photo in, a textured GLB out) on [Modal](https://modal.com) serverless GPUs, without editing that worker. It exists to give Forge a GPU host of its own: see [NVIDIA Inception benefits](../../docs/nvidia-inception-benefits.md#high-priority-gpu-capacity-for-forge).

**Status, 2026-12-28: built and unit tested. Never deployed.** There is no Modal account yet, so the image build, the model load and a real job on a Modal GPU are untested. Production does not use it.

## How it works

| Part | File | Runs on |
|---|---|---|
| HTTP front: the same `/infer`, `/tasks/:id`, `/results/:id.glb` and `/health` as the original | [front.py](./front.py) | A small CPU container |
| Job runner: loads the original `main.py` and awaits one job per call | [runner.py](./runner.py) | One L4, 8 vCPU, 32 GiB |
| Modal wiring, weights download, daily cleanup | [modal_app.py](./modal_app.py) | |
| Every limit and price | [settings.py](./settings.py) | |

The original server answers `202` and works in the background. Behind a Modal web endpoint that looks idle, and Modal could stop the container in the middle of a job. Here the front hands each job to a GPU function call that lasts until the job ends, and Modal adds a second GPU when jobs wait.

Finished models go to a Modal Volume. `/tasks/:id` returns a signed link to them that works for 24 hours, long enough for the site to copy the model to its own storage. Models are deleted after 48 hours.

## Limits on spending

| Limit | Value | What happens at the limit |
|---|---|---|
| Jobs per UTC day | 100 | `503`, and `/health` reports the lane down until midnight UTC |
| GPUs at once | 2 | Jobs wait |
| Jobs waiting | 4 | `503` |
| Time per job | 10 minutes | The job is stopped and fails |
| Idle GPU | 2 minutes | It shuts down |
| Failed model load | 10 minute pause | `503` |

`api/forge.js` treats a `503` as "use another engine", so people are moved on instead of seeing an error. A daily slot is claimed before the GPU call and is not given back. If the counter cannot be read, no job starts.

At list prices a job costs about $0.055 (168 seconds at $0.00033 a second), so a full day is about $6, or about $20 if every job ran to its time limit. Model loading and idle time are extra. These limits do not replace **Modal's workspace budget**, which is the only hard stop on the bill. Set it before the first deploy.

## Set up

Needs the owner's Modal account. Check the Inception offer's terms before creating one.

```bash
pip install modal==1.7.1
modal setup                                       # signs in through the browser
# In Modal: Settings > Usage & Billing, set the workspace budget.

KEY=$(openssl rand -hex 32)                       # a new key, not the fleet's shared one
modal secret create three-ws-trellis API_KEY="$KEY"

modal run workers/modal-trellis/modal_app.py::fetch_weights    # once: TRELLIS and u2net
modal deploy workers/modal-trellis/modal_app.py                # prints the URL
```

The first command that needs the GPU image builds the worker's Dockerfile, which compiles CUDA extensions and took over an hour on Cloud Build.

## Prove it before production uses it

```bash
export TRELLIS_URL=https://<workspace>--three-ws-trellis-web.modal.run
export TRELLIS_KEY=...
python workers/modal-trellis/smoke.py path/to/20-photos/
```

It sends 20 photos one at a time, downloads each model, writes `smoke-result.json`, and exits 1 unless all 20 finish. Expect it to cost a little over $1. Record the real cost from Modal's usage page.

## Before production is switched over

The switch changes a [protected lane](../../docs/ops/forge-protected-lanes.md), so it needs the owner's yes. These have to be settled first:

- [ ] **20 of 20 photos finished**, with time and cost recorded in the benefits page.
- [ ] **Licenses.** Two parts of this engine, nvdiffrast and diff-gaussian-rasterization, are licensed for research and evaluation only ([details](../model-trellis/README.md#third-party-licenses)). The owner has to decide how a commercial site may use them, for example with permission from NVIDIA and Inria or with replacements.
- [ ] **Privacy.** People's photos would go to Modal. Add it to `data/subprocessors.json` and check the notice terms in `public/legal/privacy.html` first.
- [ ] **The key.** Forge turns this lane on only when `MODEL_TRELLIS_URL` and the shared `GCP_RECONSTRUCTION_KEY` are both set. Setting the shared key would also mark every old Cloud Run address still in the environment as working. Remove those addresses, or let the lane read its own `MODEL_TRELLIS_KEY`, which `api/_providers/gcp.js` already accepts.
- [ ] **Limits per person.** Confirm that Forge's limits per account and per IP cover this lane.

Known gap: `/health` never wakes a GPU, so it reports `idle: true` when none is running. The site does not read that field yet and will show a wait that leaves out the model load.

## Tests

No Modal account, GPU or network needed:

```bash
cd workers/modal-trellis
pip install -r requirements-dev.txt
python -m pytest -q
```
