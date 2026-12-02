// agent-sniper: trading-swarm settlement loop.
//
// Swarms are a closed product (api/_lib/closed-products.js, key 'swarms'). The
// consensus loop that bought mints from a pooled treasury is gone, so no swarm
// opens a new position. Existing treasury positions are still managed and
// exited by the normal sniper position sweep (each treasury keeps its strategy
// row), and this loop pays the realized proceeds out to members pro-rata.

import { sql } from '../../api/_lib/db.js';
import { settleSwarm } from '../../api/_lib/swarms.js';
import { log } from './log.js';

/**
 * Settlement pass: distribute realized profit on newly-closed treasury positions
 * to members pro-rata via real SOL transfers. Runs for active AND killed swarms (a
 * killed swarm still needs its final closes distributed). Idempotent.
 */
export async function runSwarmSettlement(cfg) {
	const swarms = await sql`
		select id, name from swarms where network = ${cfg.network} and status in ('active','paused','killed')
	`;
	for (const swarm of swarms) {
		try {
			const r = await settleSwarm(swarm.id);
			if (r.settled > 0) log.info('swarm settled', { swarm: swarm.id, positions: r.settled, distributed_lamports: r.distributed });
		} catch (err) {
			log.error('swarm settle failed', { swarm: swarm.id, err: err?.message });
		}
	}
}
