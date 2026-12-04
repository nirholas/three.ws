#!/usr/bin/env node
// Copies the data of two Google Cloud projects into each other, privately:
// Firestore and Redis exports, a snapshot of every disk, and the contents of
// every three.ws bucket. What is copied, where, and why: the header of
// scripts/lib/gcp-full-backup.mjs. Env vars, secrets and the configuration of
// every resource are sealed separately by scripts/backup-env-secrets.mjs.
//
//   node scripts/backup-gcp-data.mjs --target <project>=<account> --target <project>=<account>
//   ... --class <project>=<STORAGE_CLASS>   storage class of the mirrors created in that project (default ARCHIVE)
//   ... --include <bucket>                 also mirror this bucket (three.ws data under another name; repeatable)
//   ... --no-wait                          start everything, do not wait (prints STARTED, NOT CONFIRMED)
//
// Projects also come from ENV_BACKUP_TARGETS="<project>=<account>,...".
// Every write is additive: nothing is deleted, overwritten or made public.
// A report (resource names and states only, no values) is written to
// ~/three-ws-env-backups. Exit 0 only on COMPLETE; 2 when anything did not
// land in the other project; 1 on a usage error.

import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { gcloudRunner } from './lib/env-backup.mjs';
import { runDataBackup, dataReport } from './lib/gcp-full-backup.mjs';

function parseTarget(spec) {
	const [project, account] = String(spec).trim().split('=');
	if (!project) throw new Error(`bad target "${spec}": use <project>=<account>`);
	return { project, account: account || null };
}

function parseArgs(argv) {
	const args = { targets: [], wait: true, mirrorClass: {}, include: [], help: false };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const next = () => {
			const v = argv[++i];
			if (v == null) throw new Error(`${a} needs a value`);
			return v;
		};
		if (a === '--target') args.targets.push(parseTarget(next()));
		else if (a === '--class') {
			const [project, cls] = next().split('=');
			if (!project || !/^(STANDARD|NEARLINE|COLDLINE|ARCHIVE)$/i.test(cls || '')) throw new Error('--class needs <project>=STANDARD|NEARLINE|COLDLINE|ARCHIVE');
			args.mirrorClass[project] = cls.toUpperCase();
		} else if (a === '--include') args.include.push(next());
		else if (a === '--no-wait') args.wait = false;
		else if (a === '--help' || a === '-h') args.help = true;
		else throw new Error(`unknown argument ${a}`);
	}
	if (!args.targets.length && process.env.ENV_BACKUP_TARGETS) {
		args.targets = process.env.ENV_BACKUP_TARGETS.split(',').filter((s) => s.trim()).map(parseTarget);
	}
	return args;
}

async function main() {
	let args;
	try {
		args = parseArgs(process.argv.slice(2));
		if (args.help) {
			const lines = readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1);
			console.log(lines.slice(0, lines.findIndex((l) => !l.startsWith('//'))).join('\n'));
			return;
		}
		if (args.targets.length !== 2) throw new Error('pass exactly two --target <project>=<account>');
	} catch (err) {
		console.error(`backup-gcp-data: ${err.message}`);
		process.exit(1);
	}

	const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'z').toLowerCase();
	const log = (m) => process.stderr.write(`${new Date().toISOString().slice(11, 19)} ${m}\n`);
	const result = await runDataBackup({
		targets: args.targets.map((t) => ({ project: t.project, account: t.account, run: gcloudRunner(t) })),
		runnerFor: (project, account) => gcloudRunner({ project, account }),
		stamp,
		sleep,
		wait: args.wait,
		mirrorClass: args.mirrorClass,
		include: args.include,
		log,
	});
	const text = dataReport(result);
	const dir = join(homedir(), 'three-ws-env-backups');
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const file = join(dir, `three-ws-data-${stamp}.report.txt`);
	writeFileSync(file, `${text}\n`, { mode: 0o600 });
	console.log(text);
	console.log(`\nreport: ${file}`);
	if (!result.complete) process.exitCode = 2;
}

main().catch((err) => {
	console.error(`backup-gcp-data: ${err?.stderr || err?.message || err}`);
	process.exit(2);
});
