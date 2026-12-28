// Imported first by server/index.mjs and by every worker that can reach a model,
// so the spending limit is around fetch before any other module can keep a
// reference to the original.
import { installSpendGuard } from './spend-guard.js';

installSpendGuard();

// The build rejects any file under api/ that exports nothing.
export {};
