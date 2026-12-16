// One Durable Object holds the records, so two requests can never both pass a limit or claim the same job.
// Jobs run in its alarm, so they finish even if the customer closes the page.
import { DurableObject } from 'cloudflare:workers';
import { Book } from './book.js';
import { makerKey } from './service.js';
import { produce } from './studio.js';

export class Ledger extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.book = new Book(ctx.storage.sql); }
  async start(id, origin) {
    if (!this.book.claim(id)) return;
    await this.ctx.storage.put('origin', origin);
    await this.ctx.storage.setAlarm(Date.now());
  }
  async alarm() {
    const origin = await this.ctx.storage.get('origin');
    await Promise.all(this.book.working().map((id) => produce({ book: this.book, env: this.env, id, origin, makerKey: makerKey(this.env) })));
  }
}
for (const name of ['spent', 'reserve', 'finish', 'release', 'openJob', 'job', 'due', 'scanned', 'paid', 'getFile']) {
  Ledger.prototype[name] = function (...args) { return this.book[name](...args); };
}
