// The demo's records: checkouts the customer agent paid, and jobs the maker agent was hired for.
const DAY = 86_400_000;

export class Book {
  constructor(sql) {
    this.sql = sql;
    sql.exec('CREATE TABLE IF NOT EXISTS payments (id TEXT PRIMARY KEY, amount INTEGER NOT NULL, status TEXT NOT NULL, tx TEXT, at INTEGER NOT NULL)');
    sql.exec(`CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, brief TEXT NOT NULL, price INTEGER NOT NULL, cursor INTEGER NOT NULL,
      status TEXT NOT NULL, tx TEXT, log TEXT UNIQUE, design TEXT, tries INTEGER NOT NULL DEFAULT 0, touched INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL)`);
  }
  all(query, ...args) { return this.sql.exec(query, ...args).toArray(); }

  spent() { return Number(this.all('SELECT COALESCE(SUM(amount), 0) AS n FROM payments')[0].n); }
  /** Reserves the amount before anything is signed. */
  reserve(id, amount, cap) {
    const row = this.all('SELECT status, tx FROM payments WHERE id = ?', id)[0];
    if (row) return { ok: false, reason: row.status, tx: row.tx };
    if (this.spent() + amount > cap) return { ok: false, reason: 'budget' };
    this.sql.exec("INSERT INTO payments VALUES (?, ?, 'pending', NULL, ?)", id, amount, Date.now());
    return { ok: true };
  }
  finish(id, status, tx) { this.sql.exec('UPDATE payments SET status = ?, tx = ? WHERE id = ?', status, tx ?? null, id); }
  /** Only for payments that were certainly not taken. */
  release(id) { this.sql.exec('DELETE FROM payments WHERE id = ?', id); }

  /** Each job of the last day gets its own price, one cent apart, so a payment can only match one job. */
  openJob(id, brief, base, block, now = Date.now()) {
    const taken = new Set(this.all('SELECT price FROM jobs WHERE at > ?', now - DAY).map((r) => Number(r.price)));
    for (let cent = 1; cent <= 49; cent++) {
      const price = base + cent * 10_000;
      if (taken.has(price)) continue;
      this.sql.exec("INSERT INTO jobs (id, brief, price, cursor, status, at) VALUES (?, ?, ?, ?, 'waiting', ?)", id, brief, price, block, now);
      return price;
    }
    return null;
  }
  job(id) {
    const row = this.all('SELECT * FROM jobs WHERE id = ?', id)[0];
    return row ? { ...row, design: row.design ? JSON.parse(row.design) : null } : null;
  }
  /** True when it is time to look at the chain again. Stops many open pages from flooding the RPC. */
  due(id, now = Date.now()) {
    return this.all("UPDATE jobs SET touched = ? WHERE id = ? AND status = 'waiting' AND touched < ? AND at > ? RETURNING id", now, id, now - 2_500, now - DAY).length > 0;
  }
  scanned(id, cursor) { this.sql.exec('UPDATE jobs SET cursor = MAX(cursor, ?) WHERE id = ?', cursor, id); }
  paid(id, tx, log) { return this.all("UPDATE OR IGNORE jobs SET status = 'paid', tx = ?, log = ?, touched = 0 WHERE id = ? AND status = 'waiting' RETURNING id", tx, log, id).length > 0; }
  /** One caller does the work. A caller that died is replaced after a minute. */
  claim(id, now = Date.now()) {
    const row = this.all("UPDATE jobs SET status = 'working', tries = tries + 1, touched = ? WHERE id = ? AND (status = 'paid' OR (status = 'working' AND touched < ?)) RETURNING tries", now, id, now - 60_000)[0];
    return row ? Number(row.tries) : 0;
  }
  unclaim(id) { this.sql.exec("UPDATE jobs SET status = 'paid' WHERE id = ? AND status = 'working'", id); }
  deliver(id, design) { this.sql.exec("UPDATE jobs SET status = 'delivered', design = ? WHERE id = ?", JSON.stringify(design), id); }
}
