#!/usr/bin/env node
// Operator CLI for the E2B for Startups grant: how much of it the sandbox's
// `e2b` backend has burned, from our own execution ledger.
//
//   npm run sandbox:e2b:usage -- --prod-env   against production's database
//   npm run sandbox:e2b:usage                 against DATABASE_URL in .env
//
// --prod-env reads DATABASE_URL and the E2B_* rate and grant overrides from the
// three-ws-api Cloud Run service into this process only. The math and the
// overrides are documented in scripts/lib/e2b-usage-report.mjs and
// docs/ops/e2b-credits.md.
//
// Exit codes: 0 ok; 1 failed; 2 usage error.

import { loadCloudRunEnv } from './lib/cloud-run-env.mjs';

const args = process.argv.slice(2);
const bad = args.find((a) => a !== '--prod-env');
if (bad) {
	console.error(`e2b-usage: unknown argument ${bad}\nUsage: npm run sandbox:e2b:usage -- [--prod-env]`);
	process.exit(2);
}
if (args.includes('--prod-env')) {
	loadCloudRunEnv({
		wanted: /^(DATABASE_URL|E2B_(VCPU_SECOND_USD|GIB_SECOND_USD|PRO_MONTHLY_USD|CREDIT_GRANT_USD|CREDIT_GRANTED_AT))$/,
		required: ['DATABASE_URL'],
	});
}

const { sql } = await import('../api/_lib/db.js');
const { buildReport, formatReport } = await import('./lib/e2b-usage-report.mjs');

let code = 0;
try {
	console.log(formatReport(await buildReport(sql)));
} catch (err) {
	console.error(`e2b-usage: ${err.message}`);
	code = 1;
}
process.exit(code);
