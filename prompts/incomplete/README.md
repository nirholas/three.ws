# incomplete/

The open agent queue: every work order an agent can still finish, flat, one file per order,
numbered by priority. Sorting by filename gives the running order; [../RUN-ORDER.md](../RUN-ORDER.md)
carries the reasoning.

Moved here from `finish/` on 2026-12-04 by the
[queue audit](../finish/_context/queue-audit-2026-12-04.md), which found each of these orders
PARTIAL (66) or NOT-STARTED (39) and lists what remains in each. Campaign indexes, briefs and
progress logs stay in [../finish/_context/](../finish/_context/).

- Run one: paste the file into a fresh Claude Code chat, or `npm run orders:start` for the
  parallel runner ([docs/ops/work-orders.md](../../docs/ops/work-orders.md)). The evolve loop
  works this folder too ([docs/ops/evolve.md](../../docs/ops/evolve.md)).
- Finished: `git mv` the order to [../archive/](../archive/) in its own closing commit.
- Only an owner step left: `git mv` it to [../awaiting-owner/](../awaiting-owner/).
- Full conventions and the work-order standard: [../README.md](../README.md).
