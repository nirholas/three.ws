// The demo's records: checkouts the customer agent paid, and jobs the maker agent was hired for.
const DAY = 86_400_000;

export class Book {
  constructor(sql) {
    this.sql = sql;
    sql.exec('CREATE TABLE IF NOT EXISTS payments (id TEXT PRIMARY KEY, amount INTEGER NOT NULL, status TEXT NOT NULL, tx TEXT, at INTEGER NOT NULL)');
    sql.exec(`CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, brief TEXT NOT NULL, price INTEGER NOT NULL, cursor INTEGER NOT NULL,
      status TEXT NOT NULL, tx TEXT, log TEXT UNIQUE, design TEXT, tries INTEGER NOT NULL DEFAULT 0, touched INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL)`);
    const columns = new Set(this.all('SELECT name FROM pragma_table_info(?)', 'jobs').map((c) => c.name));
    for (const name of ['stage', 'idea', 'purchase']) if (!columns.has(name)) sql.exec(`ALTER TABLE jobs ADD COLUMN ${name} TEXT`);
    sql.exec('CREATE TABLE IF NOT EXISTS files (job TEXT NOT NULL, kind TEXT NOT NULL, part INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (job, kind, part))');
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
    if (!row) return null;
    const kinds = new Set(this.all('SELECT DISTINCT kind FROM files WHERE job = ?', id).map((f) => f.kind));
    const parse = (text) => (text ? JSON.parse(text) : null);
    return { ...row, design: parse(row.design), idea: parse(row.idea), purchase: parse(row.purchase), art: kinds.has('art'), model: kinds.has('model') };
  }
  /** True when it is time to look at the chain again. Stops many open pages from flooding the RPC. */
  due(id, now = Date.now()) {
    return this.all("UPDATE jobs SET touched = ? WHERE id = ? AND status = 'waiting' AND touched < ? AND at > ? RETURNING id", now, id, now - 2_500, now - DAY).length > 0;
  }
  scanned(id, cursor) { this.sql.exec('UPDATE jobs SET cursor = MAX(cursor, ?) WHERE id = ?', cursor, id); }
  paid(id, tx, log) { return this.all("UPDATE OR IGNORE jobs SET status = 'paid', tx = ?, log = ?, touched = 0 WHERE id = ? AND status = 'waiting' RETURNING id", tx, log, id).length > 0; }
  /** One caller does the work. A run that died is replaced after five minutes. */
  claim(id, now = Date.now()) {
    const row = this.all("UPDATE jobs SET status = 'working', tries = tries + 1, touched = ? WHERE id = ? AND (status = 'paid' OR (status = 'working' AND touched < ?)) RETURNING tries", now, id, now - 300_000)[0];
    return row ? Number(row.tries) : 0;
  }
  working() { return this.all("SELECT id FROM jobs WHERE status = 'working' ORDER BY at").map((r) => r.id); }
  stage(id, stage, { idea, purchase } = {}) {
    this.sql.exec('UPDATE jobs SET stage = ?, idea = COALESCE(?, idea), purchase = COALESCE(?, purchase) WHERE id = ?', stage, idea ? JSON.stringify(idea) : null, purchase ? JSON.stringify(purchase) : null, id);
  }
  deliver(id, design) { this.sql.exec("UPDATE jobs SET status = 'delivered', design = ? WHERE id = ?", design ? JSON.stringify(design) : null, id); }
  /** Rows hold at most 2 MB, so files are kept in 1 MB parts. */
  putFile(id, kind, bytes) {
    this.sql.exec('DELETE FROM files WHERE job = ? AND kind = ?', id, kind);
    for (let i = 0; i * 1_000_000 < bytes.length; i++) this.sql.exec('INSERT INTO files VALUES (?, ?, ?, ?)', id, kind, i, bytes.slice(i * 1_000_000, (i + 1) * 1_000_000).buffer);
  }
  getFile(id, kind) {
    const parts = this.all('SELECT data FROM files WHERE job = ? AND kind = ? ORDER BY part', id, kind).map((r) => new Uint8Array(r.data));
    if (!parts.length) return null;
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }
}
