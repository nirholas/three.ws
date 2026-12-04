#!/usr/bin/env node
// Encrypted backup of every env var and secret three.ws runs on, across its
// Google Cloud projects. What is captured and why: scripts/lib/env-backup.mjs.
//
// Projects come from --target <project>=<account> (repeatable) or from
// ENV_BACKUP_TARGETS="<project>=<account>,<project>=<account>".
//
//   node scripts/backup-env-secrets.mjs --target <project>=<account> --target <project>=<account>
//   node scripts/backup-env-secrets.mjs --verify <file.enc>   open it, check fund-critical names
//   node scripts/backup-env-secrets.mjs --decrypt <file.enc> --to <file.json>
//
// Besides env vars and secrets, the sealed file holds the full configuration of
// every resource in each project (scripts/lib/gcp-full-backup.mjs inventory).
// Data (Firestore, Redis, disks, bucket contents) is copied into both projects
// by scripts/backup-gcp-data.mjs.
//
// Every run stores the sealed file in EVERY target project, in a private bucket
// (three-ws-env-backups-<project number>) that is created or tightened to
// public access prevention enforced, uniform access, versioning on, and no
// public binding; the upload is refused otherwise, and each stored copy is
// checked byte for byte (MD5) against the local file. A local copy also stays
// in ~/three-ws-env-backups.
//
// The passphrase comes from ENV_BACKUP_PASSPHRASE or is asked for on the
// terminal (twice when sealing). It is never written anywhere: lose it and the
// backup is noise, so the owner keeps it in their password manager.
//
// Output goes to ~/three-ws-env-backups (mode 0700, files 0600) by default and
// is refused inside the repository, so a sweep commit can never pick it up.
// Nothing this script prints contains a value: names, counts and sources only.

import { mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, relative, join, isAbsolute, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import {
	collectProject,
	gcloudRunner,
	parseDotenv,
	seal,
	open,
	summarize,
	fundCriticalReport,
	storePrivately,
	crossProjectParity,
	FORMAT,
	MIN_PASSPHRASE,
} from './lib/env-backup.mjs';
import { collectInventory } from './lib/gcp-full-backup.mjs';

const REPO = resolve(fileURLToPath(new URL('..', import.meta.url)));

function parseTarget(spec) {
	const [project, account] = String(spec).trim().split('=');
	if (!project) throw new Error(`bad target "${spec}": use <project>=<account>`);
	return { project, account: account || null };
}

function parseArgs(argv) {
	const args = { targets: [], local: true };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const next = () => {
			const v = argv[++i];
			if (v == null) throw new Error(`${a} needs a value`);
			return v;
		};
		if (a === '--target') {
			args.targets.push(parseTarget(next()));
		} else if (a === '--out') args.out = next();
		else if (a === '--verify') args.verify = next();
		else if (a === '--decrypt') args.decrypt = next();
		else if (a === '--to') args.to = next();
		else if (a === '--no-local') args.local = false;
		else if (a === '--help' || a === '-h') args.help = true;
		else throw new Error(`unknown argument ${a}`);
	}
	if (!args.targets.length && process.env.ENV_BACKUP_TARGETS) {
		args.targets = process.env.ENV_BACKUP_TARGETS.split(',').filter((s) => s.trim()).map(parseTarget);
	}
	return args;
}

function refuseInsideRepo(path) {
	const rel = relative(REPO, resolve(path));
	if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
		throw new Error(`refusing to write secrets inside the repository (${path}); choose a path outside ${REPO}`);
	}
}

async function readHidden(prompt) {
	if (!process.stdin.isTTY) throw new Error('no terminal to ask for the passphrase: set ENV_BACKUP_PASSPHRASE');
	process.stderr.write(prompt);
	process.stdin.setRawMode(true);
	process.stdin.resume();
	process.stdin.setEncoding('utf8');
	return new Promise((done, fail) => {
		let value = '';
		const onData = (chunk) => {
			for (const ch of chunk) {
				if (ch === '\r' || ch === '\n') {
					cleanup();
					process.stderr.write('\n');
					done(value);
					return;
				}
				if (ch === '\u0003') {
					cleanup();
					fail(new Error('cancelled'));
					return;
				}
				if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
				else value += ch;
			}
		};
		const cleanup = () => {
			process.stdin.off('data', onData);
			process.stdin.setRawMode(false);
			process.stdin.pause();
		};
		process.stdin.on('data', onData);
	});
}

async function passphrase({ confirm }) {
	if (process.env.ENV_BACKUP_PASSPHRASE) return process.env.ENV_BACKUP_PASSPHRASE;
	const first = await readHidden('Backup passphrase: ');
	if (confirm) {
		if (first.length < MIN_PASSPHRASE) throw new Error(`passphrase must be at least ${MIN_PASSPHRASE} characters`);
		const again = await readHidden('Repeat passphrase: ');
		if (again !== first) throw new Error('passphrases do not match');
	}
	return first;
}

function readLocalEnv() {
	const out = [];
	for (const file of ['.env', '.env.local']) {
		const p = join(REPO, file);
		if (existsSync(p)) out.push({ file, entries: parseDotenv(readFileSync(p, 'utf8')) });
	}
	return out;
}

async function backup(args) {
	if (!args.targets.length) throw new Error('no projects: pass --target <project>=<account> or set ENV_BACKUP_TARGETS');
	const outDir = resolve(args.out || join(homedir(), 'three-ws-env-backups'));
	refuseInsideRepo(outDir);
	const pass = await passphrase({ confirm: true });

	const created = new Date().toISOString();
	const projects = [];
	const inventory = [];
	const log = (m) => process.stderr.write(`${m}\n`);
	for (const t of args.targets) {
		projects.push(await collectProject({ ...t, run: gcloudRunner(t), log }));
		// The full configuration of everything else in the project rides in the
		// same sealed file: VM metadata and service configs can carry values.
		inventory.push(await collectInventory({ project: t.project, run: gcloudRunner(t), log }));
	}
	const bundle = { format: FORMAT, created, projects, inventory, local: args.local ? readLocalEnv() : [] };

	const report = fundCriticalReport(bundle);
	const sealed = seal(bundle, pass);
	// Prove the file opens with this passphrase before calling it a backup.
	open(sealed, pass);

	mkdirSync(outDir, { recursive: true, mode: 0o700 });
	chmodSync(outDir, 0o700);
	const stamp = created.replace(/[:.]/g, '-');
	const file = join(outDir, `three-ws-env-${stamp}.enc`);
	const manifest = join(outDir, `three-ws-env-${stamp}.manifest.txt`);
	const summary = summarize(bundle);
	writeFileSync(file, sealed, { mode: 0o600 });
	writeFileSync(manifest, `${summary}\n`, { mode: 0o600 });

	console.log(summary);
	console.log('\nOnly in one project (names only; decide what still has to be copied across):');
	for (const p of crossProjectParity(bundle)) {
		console.log(`  ${p.project}: ${p.onlyHere.secrets.length} secrets, ${p.onlyHere.env.length} env names, ${p.differs.length} secrets with a different latest value`);
		if (p.onlyHere.secrets.length) console.log(`    secrets: ${p.onlyHere.secrets.join(', ')}`);
		if (p.onlyHere.env.length) console.log(`    env:     ${p.onlyHere.env.join(', ')}`);
		if (p.differs.length) console.log(`    differ:  ${p.differs.join(', ')}`);
	}
	console.log(`\nlocal:    ${file}`);
	console.log(`manifest: ${manifest} (names and counts only)`);

	const files = [
		{ path: file, name: basename(file), md5: createHash('md5').update(sealed).digest('base64') },
		{ path: manifest, name: basename(manifest), md5: createHash('md5').update(`${summary}\n`).digest('base64') },
	];
	const storeFailures = [];
	for (const t of args.targets) {
		try {
			const stored = await storePrivately({ run: gcloudRunner(t), project: t.project, files, log: (m) => process.stderr.write(`${m}\n`) });
			console.log(`stored:   ${stored.objects[0]} (private, checked)`);
		} catch (err) {
			storeFailures.push(t.project);
			console.error(`NOT STORED in ${t.project}: ${String(err?.stderr || err?.message || err).trim().split('\n')[0]}`);
		}
	}

	const readErrors = [...projects, ...inventory].reduce((n, p) => n + p.errors.length, 0);
	if (!report.ok || readErrors || storeFailures.length) {
		console.error(
			`\nNOT COMPLETE: ${report.ok ? '' : 'a required fund-critical name is missing; '}${readErrors} read errors; ` +
				`${storeFailures.length ? `not stored in ${storeFailures.join(', ')}` : 'stored in every project'}. ` +
				'Fix access (gcloud auth login <account>) and run again; keep this file until a complete one exists.',
		);
		process.exitCode = 2;
	} else {
		console.log(`\nCOMPLETE: every value from ${args.targets.length} projects sealed and stored privately in each of them.`);
	}
}

async function verify(path) {
	const bundle = open(readFileSync(path), await passphrase({ confirm: false }));
	console.log(summarize(bundle));
	if (!fundCriticalReport(bundle).ok) process.exitCode = 2;
}

async function decrypt(path, to) {
	if (!to) throw new Error('--decrypt needs --to <file.json>');
	refuseInsideRepo(to);
	const bundle = open(readFileSync(path), await passphrase({ confirm: false }));
	writeFileSync(to, JSON.stringify(bundle, null, 2), { mode: 0o600 });
	console.log(`wrote ${to} (mode 0600, plaintext secrets: delete it when the restore is done)`);
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	if (args.help) {
		console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1).filter((l, i, all) => all.slice(0, i + 1).every((x) => x.startsWith('//'))).join('\n'));
		return;
	}
	if (args.verify) return verify(args.verify);
	if (args.decrypt) return decrypt(args.decrypt, args.to);
	return backup(args);
}

main().catch((err) => {
	console.error(`backup-env-secrets: ${err.message}`);
	process.exit(1);
});
