/**
 * Cloudflare Workers entry for the Sperax x402 facilitator.
 *
 * The facilitator must run as exactly one instance. viem's nonce manager hands
 * out the signer's transaction nonces from memory, and the per-payer approval
 * lock in facilitator.ts only works within one process. On Cloud Run that was
 * `--max-instances 1`. Here every request is forwarded to one Durable Object
 * (named "signer"), which Cloudflare guarantees is a single live instance
 * worldwide, so the same code keeps the same guarantees.
 *
 * The stateless Worker in front only fixes up the client address for the rate
 * limiter. The HTTP API is the upstream one, unchanged.
 */
import { DurableObject } from 'cloudflare:workers';
import type { Hono } from 'hono';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createFacilitator } from './facilitator.js';
import { createLogger } from './logger.js';
import { errorText } from './redact.js';
import type { Settlement, SettlementStore } from './stats.js';

export interface Env {
  FACILITATOR: DurableObjectNamespace<Facilitator>;
  /** Durable Object location hint (enam, wnam, weur, ...). Applies when the object is first created. */
  DO_LOCATION_HINT?: string;
  [key: string]: unknown;
}

const SIGNER_OBJECT = 'signer';

/** The /stats settlement index, kept in the Durable Object's SQLite storage. */
class SqliteSettlementStore implements SettlementStore {
  constructor(private readonly storage: DurableObjectStorage) {
    storage.sql.exec(`CREATE TABLE IF NOT EXISTS stats_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    storage.sql.exec(`CREATE TABLE IF NOT EXISTS stats_settlements (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      tx TEXT NOT NULL UNIQUE,
      block TEXT NOT NULL,
      payer TEXT NOT NULL,
      pay_to TEXT NOT NULL,
      amount TEXT NOT NULL,
      amount_formatted TEXT NOT NULL
    )`);
  }

  load(): { scannedTo: bigint; settlements: Settlement[] } | undefined {
    const meta = this.storage.sql.exec<{ value: string }>(`SELECT value FROM stats_meta WHERE key = 'scanned_to'`).toArray();
    if (meta.length === 0) return undefined;
    const settlements = this.storage.sql
      .exec<{ tx: string; block: string; payer: string; pay_to: string; amount: string; amount_formatted: string }>(
        `SELECT tx, block, payer, pay_to, amount, amount_formatted FROM stats_settlements ORDER BY seq`,
      )
      .toArray()
      .map((r) => ({
        transaction: r.tx as `0x${string}`,
        block: r.block,
        payer: r.payer as `0x${string}`,
        payTo: r.pay_to as `0x${string}`,
        amount: r.amount,
        amountFormatted: r.amount_formatted,
      }));
    return { scannedTo: BigInt(meta[0].value), settlements };
  }

  save(scannedTo: bigint, found: Settlement[]): void {
    this.storage.transactionSync(() => {
      for (const s of found) {
        this.storage.sql.exec(
          `INSERT OR IGNORE INTO stats_settlements (tx, block, payer, pay_to, amount, amount_formatted) VALUES (?, ?, ?, ?, ?, ?)`,
          s.transaction,
          s.block,
          s.payer,
          s.payTo,
          s.amount,
          s.amountFormatted,
        );
      }
      this.storage.sql.exec(
        `INSERT INTO stats_meta (key, value) VALUES ('scanned_to', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        scannedTo.toString(),
      );
    });
  }
}

/** The single facilitator instance: owns the signer, its nonces and the approval locks. */
export class Facilitator extends DurableObject<Env> {
  private app: Hono | undefined;
  private bootError: string | undefined;

  private boot(): Hono | undefined {
    if (this.app || this.bootError) return this.app;
    try {
      const config = loadConfig(this.env);
      const log = createLogger(config.logLevel);
      const runtime = createFacilitator(config, log);
      this.app = createApp(runtime, config, log, { statsStore: new SqliteSettlementStore(this.ctx.storage) });
      log.info('facilitator started', { signer: runtime.address, networks: runtime.networks });
    } catch (err) {
      // Config errors name the setting and the rule, never the value.
      this.bootError = errorText(err);
      console.error(JSON.stringify({ severity: 'ERROR', msg: 'facilitator failed to start', error: this.bootError }));
    }
    return this.app;
  }

  async fetch(request: Request): Promise<Response> {
    const app = this.boot();
    if (!app) {
      // The reason is in the Worker logs; callers only learn that the service cannot start.
      return Response.json({ error: 'facilitator_misconfigured' }, { status: 503 });
    }
    return app.fetch(request);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // The rate limiter keys on the last X-Forwarded-For hop (TRUSTED_PROXY_HOPS=1).
    // Replace whatever the client sent with the address Cloudflare saw.
    const headers = new Headers(request.headers);
    const clientIp = request.headers.get('cf-connecting-ip');
    if (clientIp) headers.set('x-forwarded-for', clientIp);
    else headers.delete('x-forwarded-for');
    const forwarded = new Request(request, { headers });

    const id = env.FACILITATOR.idFromName(SIGNER_OBJECT);
    const hint = env.DO_LOCATION_HINT as DurableObjectLocationHint | undefined;
    const stub = env.FACILITATOR.get(id, hint ? { locationHint: hint } : undefined);
    return stub.fetch(forwarded);
  },
} satisfies ExportedHandler<Env>;
