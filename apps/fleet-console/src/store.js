/**
 * Result store: the latest scan and a compact history of earlier ones, in
 * memory and on disk. Each owner has its own folder.
 */

import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { config, requireOwner } from './config.js';

const SNAPSHOT = 'snapshot.json';
const HISTORY = 'history.json';

let loaded = '';
let current = null;
let history = [];

/** GitHub logins ignore case, so the folder does too. */
const folder = (owner) => join(config.dataDir, requireOwner(owner).toLowerCase());

// Written beside the target and renamed, so a crash never leaves half a file.
const writeAtomic = async (dir, name, value) => {
	await mkdir(dir, { recursive: true });
	const target = join(dir, name);
	const temp = `${target}.${process.pid}.tmp`;
	await writeFile(temp, JSON.stringify(value), 'utf8');
	await rename(temp, target);
};

const readJson = async (dir, name) => {
	try {
		return JSON.parse(await readFile(join(dir, name), 'utf8'));
	} catch {
		return null;
	}
};

/** Load what an earlier scan of `owner` left behind. Returns the snapshot, or null. */
export async function load(owner) {
	const dir = folder(owner);
	current = await readJson(dir, SNAPSHOT);
	const stored = await readJson(dir, HISTORY);
	history = Array.isArray(stored) ? stored : [];
	loaded = dir;
	return current;
}

export const getSnapshot = () => current;
export const getHistory = () => history;

/** History reduced to one repository, oldest first. */
export const historyFor = (name) =>
	history
		.map((entry) => ({ at: entry.at, score: entry.scores?.[name] }))
		.filter((entry) => typeof entry.score === 'number');

/** Persist a completed scan and append its compact form to the history. */
export async function save(snapshot) {
	const dir = folder(snapshot.owner);
	// Read again each time: another process may have saved a scan meanwhile.
	const stored = await readJson(dir, HISTORY);
	if (Array.isArray(stored)) history = stored;
	else if (dir !== loaded) history = [];
	loaded = dir;
	current = snapshot;

	const scores = {};
	for (const repo of snapshot.repos) {
		if (typeof repo.score === 'number') scores[repo.name] = repo.score;
	}
	history.push({
		at: snapshot.generatedAt,
		medianScore: snapshot.summary.medianScore,
		averageScore: snapshot.summary.averageScore,
		healthyDeployments: snapshot.summary.deployments.healthy,
		totalDeployments: snapshot.summary.deployments.total,
		deadLinks: snapshot.summary.links.dead,
		missingPackages: snapshot.summary.missingPackages.length,
		scores
	});
	if (history.length > config.historyLimit) history = history.slice(-config.historyLimit);

	await writeAtomic(dir, SNAPSHOT, snapshot);
	await writeAtomic(dir, HISTORY, history);
	return snapshot;
}

export const findRepo = (name) => current?.repos?.find((repo) => repo.name.toLowerCase() === String(name || '').toLowerCase()) || null;
