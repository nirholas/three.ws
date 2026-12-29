#!/usr/bin/env node
/**
 * Command line entry point. Runs one scan and prints the result.
 *
 *   fleet-console scan              human-readable report
 *   fleet-console scan --json       the raw snapshot
 *   fleet-console scan --attention  only what is broken, exit 1 if anything is
 *
 * Exit code 2 means there is no answer. It is set first and replaced at the
 * end, so a run that stops half way cannot look like a success.
 */

import { parseArgs } from 'node:util';
import { config, requireOwner } from './config.js';
import { attention } from './report.js';
import { runScan, partialReasons } from './scan.js';
import * as store from './store.js';

const USAGE = 'usage: fleet-console scan [--json] [--attention] [--top N] [--owner NAME]';

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const ansi = (code) => (tty ? `\u001b[${code}m` : '');
const BOLD = ansi(1);
const DIM = ansi(2);
const RESET = ansi(0);
const RED = ansi(31);
const YELLOW = ansi(33);
const GREEN = ansi(32);

const colorFor = (score) => (score >= 75 ? GREEN : score >= 55 ? YELLOW : RED);

function printReport(snapshot, top) {
	const { summary } = snapshot;
	process.stdout.write(`\n${BOLD}${snapshot.owner}${RESET}  ${summary.repos} repositories, ${summary.stars.toLocaleString()} stars\n`);
	process.stdout.write(`${DIM}scanned in ${(snapshot.durationMs / 1000).toFixed(1)}s${snapshot.partial ? ', partial' : ''}${RESET}\n`);
	for (const reason of partialReasons(snapshot)) process.stdout.write(`${YELLOW}  ${reason}${RESET}\n`);
	process.stdout.write('\n');
	process.stdout.write(`  median health      ${colorFor(summary.medianScore)}${summary.medianScore}/100${RESET}\n`);
	process.stdout.write(`  live deployments   ${summary.deployments.healthy}/${summary.deployments.total}\n`);
	process.stdout.write(`  dead README links  ${summary.links.dead}/${summary.links.total}\n`);
	process.stdout.write(`  unpublished pkgs   ${summary.missingPackages.length}\n\n`);

	const worst = snapshot.repos.filter((repo) => typeof repo.score === 'number').sort((a, b) => a.score - b.score).slice(0, top);
	const width = Math.max(...worst.map((repo) => repo.name.length), 4);
	process.stdout.write(`${BOLD}Lowest scoring${RESET}\n`);
	for (const repo of worst) {
		const failed = (repo.checks || []).filter((check) => check.status === 'fail').map((check) => check.id);
		process.stdout.write(`  ${colorFor(repo.score)}${String(repo.score).padStart(3)}${RESET}  ${repo.name.padEnd(width)}  ${DIM}${failed.join(', ') || 'no failing checks'}${RESET}\n`);
	}
	process.stdout.write('\n');
}

/** Runs the command and returns the exit code. */
async function main() {
	let args;
	try {
		args = parseArgs({
			allowPositionals: true,
			options: { json: { type: 'boolean' }, attention: { type: 'boolean' }, top: { type: 'string', default: '20' }, owner: { type: 'string' }, help: { type: 'boolean' } }
		});
	} catch (error) {
		throw new Error(`${error.message}\n${USAGE}`);
	}
	const { values, positionals } = args;
	if (values.help) {
		process.stdout.write(`${USAGE}\n`);
		return 0;
	}
	const top = Number(values.top);
	if ((positionals[0] ?? 'scan') !== 'scan' || positionals.length > 1 || !Number.isInteger(top) || top < 1) throw new Error(USAGE);

	const owner = requireOwner(values.owner ?? config.owner);
	const snapshot = await runScan({ owner });
	await store.save(snapshot);

	if (values.json) {
		process.stdout.write(`${JSON.stringify(snapshot, null, 2)}\n`);
	} else if (values.attention) {
		const report = attention(snapshot);
		process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
		for (const reason of report.partialDetail) process.stderr.write(`fleet-console: ${reason}\n`);
		if (report.count > 0) return 1;
		// Nothing found among what could be read is not the same as nothing broken.
		if (snapshot.incompleteRepos > 0) return 2;
	} else {
		printReport(snapshot, top);
	}
	return 0;
}

process.exitCode = 2;
main().then(
	(code) => {
		process.exitCode = code;
	},
	(error) => process.stderr.write(`fleet-console: ${error?.message || error}\n`)
);
