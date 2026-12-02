# twin-optimizer

CPU worker behind the factory twin at `/twin/new`. It does two jobs:

- `POST /optimize`: places machines and racks in the hall to minimise weighted travel (visits per shift times aisle distance, from the depot and between consecutive process steps). Solved with OR-Tools CP-SAT (Apache-2.0) as a slot assignment problem.
- `POST /simulate`: runs a shift of the serial line with SimPy (MIT) with finite buffers and operator limits, and returns throughput, the bottleneck, per-station utilisation, blocked and starved shares, and a timeline.
- `GET /health`: version check.

The page works without this worker: `src/twin/optimize.js` and `src/twin/simulate.js` run the same objective in the browser. The worker is the stronger solver when it is configured, and its answer is always checked for feasibility and re-scored by the page before it is used.

## Auth and limits

`Authorization: Bearer <API_KEY>` on both POST routes (the shared `avatar-reconstruction-key` secret, same as the other workers). Limits: 200 machines, 600 slots, 60 stations, 4 MiB body, `MAX_TIME_LIMIT` seconds per solve (default 20), `MAX_CONCURRENT` solves at once (default 2).

## Run and test

```
pip install -r requirements.txt pytest
python -m pytest -q test_solver.py test_api.py
API_KEY=dev uvicorn main:app --port 8080
```

`test_solver.py` checks CP-SAT against brute force and the simulator against a hand calculation (A 30 s, B 60 s, C 40 s x 2 gives bottleneck B at 60 an hour). The Docker build runs both test files as a gate.

## Deploy (owner step)

```
gcloud builds submit --config workers/twin-optimizer/cloudbuild.yaml \
  --substitutions=SHORT_SHA=$(git rev-parse --short HEAD) .
```

Cloud Run, min instances 0, built and run as the pinned service accounts. The API proxy (`api/twin-factory.js`) reads `GCP_TWIN_OPTIMIZER_URL` and `GCP_RECONSTRUCTION_KEY`.

## Not built: GPU solver

A GPU routing solver for very large halls is optional and needs a GPU host; CP-SAT on CPU handles plant-sized problems (tens of machines, hundreds of slots) in seconds.
