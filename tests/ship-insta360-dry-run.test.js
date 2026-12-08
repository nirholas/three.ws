// The owner reads `npm run ship:insta360 -- --dry-run` to see every command the
// real run would execute, in order. That list must print in full even when a
// live read cannot run (gcloud signed out, no verified image recorded yet), and
// the dry run must never execute a mutating gcloud command.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SCRIPT = resolve(__dirname, '../scripts/ship-insta360.mjs');
const NODE = process.execPath;

let dir;
let callLog;

// A gcloud stand-in that refuses every call the way a signed-out gcloud does
// and records what it was asked to run.
function fakeGcloud(binDir) {
	const path = join(binDir, 'gcloud');
	writeFileSync(
		path,
		[
			'#!/bin/sh',
			`echo "$*" >> "${callLog}"`,
			'echo "ERROR: (gcloud) There was a problem refreshing your current auth tokens: Reauthentication failed. cannot prompt during non-interactive execution." >&2',
			'echo "Please run:" >&2',
			'echo "  $ gcloud auth login" >&2',
			'exit 1',
			'',
		].join('\n'),
	);
	chmodSync(path, 0o755);
}

function runDry() {
	return spawnSync(NODE, [SCRIPT, '--dry-run', '--skip-verify'], {
		encoding: 'utf8',
		env: { ...process.env, PATH: `${dir}:/usr/bin:/bin`, HOME: dir },
		timeout: 60_000,
	});
}

beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), 'ship-insta360-dry-'));
	callLog = join(dir, 'calls.log');
	writeFileSync(callLog, '');
	fakeGcloud(dir);
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('ship:insta360 --dry-run with gcloud signed out and no verified images', () => {
	let out;
	beforeAll(() => {
		out = runDry();
	});

	it('finishes the plan and exits 0 instead of stopping at the first live read', () => {
		expect(out.stderr).not.toMatch(/ship:insta360 stopped/);
		expect(out.status).toBe(0);
		expect(out.stdout).toMatch(/Dry run: nothing was changed\./);
	});

	it('prints every mutating command in the order the real run executes them', () => {
		const lines = out.stdout.split('\n');
		const at = (re) => lines.findIndex((l) => re.test(l));
		const order = [
			at(/\[dry-run\] gcloud run deploy model-pano2splat /),
			at(/\[dry-run\] gcloud run deploy model-panodepth /),
			at(/\[dry-run\] gcloud run services update model-video2motion /),
			at(/\[dry-run\] poll .*model-pano2splat.*\/health/),
			at(/\[dry-run\] gcloud run services update three-ws-api .*--update-env-vars=GCP_PANO2SPLAT_URL=.*,GCP_PANODEPTH_URL=/),
		];
		expect(order.every((i) => i >= 0), out.stdout).toBe(true);
		expect([...order].sort((a, b) => a - b)).toEqual(order);
		expect(out.stdout).not.toMatch(/--set-env-vars/);
	});

	it('marks what the real run still needs instead of inventing it', () => {
		expect(out.stdout).toMatch(/BLOCKER: deploy\/insta360\/images\.json has no verified image for pano2splat/);
		expect(out.stdout).toMatch(/BLOCKER: live reads failed .*gcloud auth login/);
		expect(out.stdout).toMatch(/--image=<verified model-pano2splat digest, deploy\/insta360\/images\.json>/);
		expect(out.stdout).toMatch(/europe-west4 \(unconfirmed: L4 quota not read\)/);
	});

	it('never asks gcloud to run a mutating command', () => {
		const calls = readFileSync(callLog, 'utf8').split('\n').filter(Boolean);
		expect(calls.length).toBeGreaterThan(0);
		for (const c of calls) expect(c).not.toMatch(/^run (deploy|services update)|update-traffic|--update-env-vars/);
	});
});

describe('ship:insta360 module', () => {
	it('parses as a module (syntax check)', () => {
		execFileSync(NODE, ['--check', SCRIPT]);
	});
});
