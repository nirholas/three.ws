// One Durable Object holds the records, so two requests can never both pass a limit or claim the same job.
import { DurableObject } from 'cloudflare:workers';
import { Book } from './book.js';

export class Ledger extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.book = new Book(ctx.storage.sql); }
}
for (const name of ['spent', 'reserve', 'finish', 'release', 'openJob', 'job', 'due', 'scanned', 'paid', 'claim', 'unclaim', 'deliver']) {
  Ledger.prototype[name] = function (...args) { return this.book[name](...args); };
}
