// One Durable Object holds the demo's spending record, so two requests can never both pass the cap.
import { DurableObject } from 'cloudflare:workers';

export class Ledger extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS payments (id TEXT PRIMARY KEY, amount INTEGER NOT NULL, status TEXT NOT NULL, tx TEXT, at INTEGER NOT NULL)');
  }
  spent() { return Number(this.ctx.storage.sql.exec("SELECT COALESCE(SUM(amount), 0) AS n FROM payments").one().n); }
  /** Reserves the amount before anything is signed. */
  reserve(id, amount, cap) {
    const row = this.ctx.storage.sql.exec('SELECT status, tx FROM payments WHERE id = ?', id).toArray()[0];
    if (row) return { ok: false, reason: row.status, tx: row.tx };
    if (this.spent() + amount > cap) return { ok: false, reason: 'budget' };
    this.ctx.storage.sql.exec("INSERT INTO payments VALUES (?, ?, 'pending', NULL, ?)", id, amount, Date.now());
    return { ok: true };
  }
  finish(id, status, tx) { this.ctx.storage.sql.exec('UPDATE payments SET status = ?, tx = ? WHERE id = ?', status, tx ?? null, id); }
  /** Only for payments that were certainly not taken. */
  release(id) { this.ctx.storage.sql.exec('DELETE FROM payments WHERE id = ?', id); }
}
