#!/usr/bin/env node
// Read-only security check for a production move between Google Cloud
// projects. Run it before each step of the move and after it; it changes
// nothing. What it flags and why: scripts/lib/gcp-posture.mjs.
//
//   node scripts/gcp-move-posture.mjs --target <project>=<account> --target <project>=<account>
//   node scripts/gcp-move-posture.mjs ... --retired <project>   after cutover: the old side must serve nothing
//   node scripts/gcp-move-posture.mjs ... --json                machine-readable output
//
// Projects also come from ENV_BACKUP_TARGETS="<project>=<account>,...".
// Exit 1 on any critical finding, 2 on a usage error.

import { gcloudRunner } from './lib/env-backup.mjs';
import { collectPosture, assess, report } from './lib/gcp-posture.mjs';

function parseTarget(spec) {
	const [project, account] = String(spec).trim().split('=');
	if (!project) throw new Error(`bad target "${spec}": use <project>=<account>`);
	return { project, account: account || null };
}

function parseArgs(argv) {
	const args = { targets: [], retired: [], json: false };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const next = () => {
			const v = argv[++i];
			if (v == null) throw new Error(`${a} needs a value`);
			return v;
		};
		if (a === '--target') args.targets.push(parseTarget(next()));
		else if (a === '--retired') args.retired.push(next());
		else if (a === '--json') args.json = true;
		else throw new Error(`unknown argument ${a}`);
	}
	if (!args.targets.length && process.env.ENV_BACKUP_TARGETS) {
		args.targets = process.env.ENV_BACKUP_TARGETS.split(',').filter((s) => s.trim()).map(parseTarget);
	}
	if (!args.targets.length) throw new Error('no projects: pass --target <project>=<account> or set ENV_BACKUP_TARGETS');
	return args;
}

async function main() {
	let args;
	try {
		args = parseArgs(process.argv.slice(2));
	} catch (err) {
		console.error(`gcp-move-posture: ${err.message}`);
		process.exit(2);
	}
	const postures = [];
	for (const t of args.targets) {
		process.stderr.write(`[${t.project}] reading posture\n`);
		postures.push(await collectPosture({ project: t.project, run: gcloudRunner(t) }));
	}
	const assessment = assess(postures, { retired: args.retired });
	console.log(args.json ? JSON.stringify({ postures, ...assessment }, null, 2) : report(postures, assessment));
	if (!assessment.ok) process.exitCode = 1;
}

main().catch((err) => {
	console.error(`gcp-move-posture: ${err.message}`);
	process.exit(1);
});
