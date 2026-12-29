// The live session behind the scene tools.
//
// Blender still runs one process per call (see blender.js). What persists is
// the scene file: every session op opens SESSION_FILE, and the ops that change
// the scene save it back atomically. Calls against the session are serialized,
// because two processes saving the same .blend would each drop the other's
// work.

import { runJob } from './blender.js';
import { SESSION_FILE } from '../config.js';

let queue = Promise.resolve();

/**
 * Run one runner op against the shared session scene, after any earlier one.
 * @param {object} job  `{ op: 'session_*', ... }`
 * @param {{ timeoutMs?: number }} [opts]
 */
export function runSessionJob(job, opts) {
	const run = queue.then(() => runJob({ ...job, session: SESSION_FILE }, opts));
	queue = run.catch(() => undefined);
	return run;
}

let gpuProbe = null;

/**
 * Whether this Blender can render with Workbench/EEVEE in background mode.
 *
 * Without an OpenGL/EGL context (a headless server, a container) those engines
 * abort the whole Blender process rather than fail the render, so this is
 * asked once, in a throwaway process, and the answer decides the engine for
 * every later look. A crash here just means "no".
 */
export function hasGpuContext() {
	gpuProbe ??= runJob({ op: 'probe_gl' }, { timeoutMs: 90000 }).then(
		(result) => result.workbench === true,
		() => false,
	);
	return gpuProbe;
}

export { SESSION_FILE };
