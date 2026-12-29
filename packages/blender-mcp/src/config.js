// Centralized env for the Blender MCP.
//
// This server drives a LOCAL Blender install in background mode. It signs
// nothing: the knobs are which Blender to run, how long to let a job run, where
// scratch files go, which three.ws deployment the forge bridge talks to, and the
// optional keys that bridge forwards (never logged).

import os from 'node:os';
import path from 'node:path';

export function env(key, fallback) {
	const value = process.env[key];
	return value !== undefined && String(value).trim() !== '' ? String(value).trim() : fallback;
}

function positiveNumber(key, fallback) {
	const raw = env(key);
	if (raw === undefined) return fallback;
	const n = Number(raw);
	if (!Number.isFinite(n) || n <= 0) {
		throw Object.assign(new Error(`${key} must be a positive number (got "${raw}")`), { code: 'bad_config' });
	}
	return n;
}

function boolean(key, fallback) {
	const raw = env(key);
	if (raw === undefined) return fallback;
	return !['0', 'false', 'no', 'off'].includes(raw.toLowerCase());
}

// Absolute path to the Blender executable. Left unset, the binary is discovered
// on PATH and at the standard install locations for the host platform.
export const BLENDER_PATH = env('BLENDER_PATH');

// Ceiling for one Blender job. Renders and heavy conversions are the slow ones;
// everything else finishes in seconds.
export const JOB_TIMEOUT_MS = positiveNumber('BLENDER_MCP_TIMEOUT_MS', 300000);

// Where generated files land when a tool is called without an explicit output
// path, and where per-job scratch directories are created.
export const WORKDIR = path.resolve(env('BLENDER_MCP_WORKDIR', path.join(os.tmpdir(), 'three-ws-blender-mcp')));

// The live scene the session tools (execute_blender_code, get_scene_info, look,
// import_asset, generate_3d) share. Each call opens it and the calls that
// change it save it back, so a scene built over many calls survives restarts
// and can be opened in the Blender GUI at any time.
export const SESSION_FILE = path.resolve(env('BLENDER_MCP_SESSION', path.join(WORKDIR, 'session', 'scene.blend')));

// Downloaded library assets live beside the session, not in a job's scratch
// directory, because the scene keeps referencing their texture files.
export const ASSET_DIR = path.join(path.dirname(SESSION_FILE), 'assets');

// Poly Haven's public API (CC0 models, textures, HDRIs). Its terms ask every
// client to identify itself by name and to credit the source.
export const POLYHAVEN_API = env('POLYHAVEN_API', 'https://api.polyhaven.com').replace(/\/+$/, '');

// blender_run_python executes caller-supplied Python inside Blender with full
// filesystem access. It is registered by default because scripted scene edits
// are the point of driving Blender from an agent; set this to 0 in shared or
// unattended deployments and the tool is not advertised at all.
export const ALLOW_PYTHON = boolean('BLENDER_MCP_ALLOW_PYTHON', true);

// Longest edge of the render copy returned inline in a tool result. A tool
// result travels through the model's context, so the image that goes back is a
// scaled copy; the full-resolution PNG is always written to disk.
export const INLINE_IMAGE_MAX_PX = positiveNumber('BLENDER_MCP_INLINE_IMAGE_PX', 768);

// Hard ceiling on the inlined bytes. Past this the image is left on disk and the
// response says so, rather than blowing up the caller's context.
export const INLINE_IMAGE_MAX_BYTES = positiveNumber('BLENDER_MCP_INLINE_IMAGE_BYTES', 1500000);

// How many Blender processes may run at once. Each one costs a few hundred MB,
// and a parallel agent issuing several calls at once on a small machine pushed
// the host into spawn failures that surfaced as a bogus "Blender not found".
export const MAX_CONCURRENCY = positiveNumber('BLENDER_MCP_MAX_CONCURRENCY', 2);

// three.ws deployment backing blender_forge_import.
export const THREE_WS_BASE = env('THREE_WS_BASE', 'https://three.ws').replace(/\/+$/, '');

// Ceiling for one text-to-3D generation, which runs on a shared GPU lane.
export const FORGE_TIMEOUT_MS = positiveNumber('THREE_WS_FORGE_TIMEOUT_MS', 600000);

// Optional Meshy/Tripo key for the BYOK geometry lane. The default image lane
// (FLUX to TRELLIS) needs no provider key.
export const FORGE_PROVIDER_KEY = env('THREE_WS_FORGE_PROVIDER_KEY');

// three.ws API key (https://three.ws/dashboard/api-keys). Making a model needs
// an account, so blender_forge_import sends it on every three.ws API call and
// refuses without it. The other tools are local and never read it.
export const THREE_WS_API_KEY = env('THREE_WS_API_KEY');

export const USER_AGENT = '@three-ws/blender-mcp';
