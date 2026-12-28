// Imported first by server/index.mjs so the spending limit is around fetch
// before any other module can keep a reference to the original.
import { installSpendGuard } from '../api/_lib/spend-guard.js';

installSpendGuard();
