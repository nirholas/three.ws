// three.ws 3D Studio for teams: the fixed facts every module of this server
// reads (identity, paths, limits, time budgets), in one place so a number in a
// refusal message, a doc and the enforcement can never disagree.
//
// The server is a fourth front door on the free studio (../handler.js serves
// /api/mcp-studio, /api/mcp-chatgpt and /api/mcp-grok). It is written for
// business teams that reach it from Grok Bot in Slack or Microsoft Teams, so it
// carries no payment path, no token, wallet or market tool, and no quota rule
// tied to holding a coin: every workspace gets the same published allowance.

import { ANON_UPLOAD_LIMITS } from '../../_lib/anon-upload-limits.js';

export const TEAMS_PATH = '/api/mcp-studio/teams';
export const PROTOCOL_VERSION = '2025-06-18';

export const SERVER_INFO = Object.freeze({
	name: 'three-ws-3d-studio-teams',
	title: 'three.ws 3D Studio',
	version: '1.0.0',
	websiteUrl: 'https://three.ws/docs/grok-bot-3d-studio',
	icons: [{ src: 'https://three.ws/brand/three-ws-app-icon-512.png', mimeType: 'image/png', sizes: ['512x512'] }],
});

// Per-workspace daily allowance, by kind of work. A workspace is the three.ws
// account the connector signed in as (OAuth 2.1 or a connector key).
//   model   a new or regenerated model on the GPU lanes (create, edit, restyle by regeneration)
//   output  CPU work on an existing model (game-ready LODs, printable STL, posters,
//           turntables, rig and animate, low-poly restyle)
//   upload  a presigned photo upload URL
// `platform_model` is the ceiling on new models across every workspace in a day,
// the backstop that keeps a burst of new workspaces from draining the shared
// free GPU lanes; the paid lanes underneath fail closed on their own breaker.
export const DAILY_LIMITS = Object.freeze({
	model: 25,
	output: 120,
	upload: 60,
	platform_model: 1500,
});

// A tool call answers inside this budget with a result or a pending job. Grok
// Bot gives no published tool timeout and the MCP TypeScript SDK drops a
// request at 60 s, so 40 s leaves room for the response's own trip back.
export const CALL_BUDGET_MS = 40_000;

// Concurrent CPU renders (posters, previews, rig bakes) per server process. A
// render holds a decoded model and a frame buffer in memory; past this many the
// next one waits for a slot, and past SLOT_WAIT_MS it answers busy instead of
// stacking up.
export const CPU_SLOTS = 2;
export const SLOT_WAIT_MS = 15_000;
// Background turntable renders (about 120 frames each) get their own pool, so
// a long render never holds a slot an answering call is waiting for. They queue
// for up to BG_SLOT_WAIT_MS; no caller is waiting on them.
export const BG_SLOTS = 1;
export const BG_SLOT_WAIT_MS = 10 * 60 * 1000;

// Inputs.
export const MAX_URL_LENGTH = 2048;
export const MAX_PHOTOS = 6;
export const MAX_PROMPT = 1000;
export const MAX_INSTRUCTION = 500;
export const MAX_GLB_BYTES = 60 * 1024 * 1024;
// The photo size /api/forge-upload accepts (and the upload sweep enforces), so
// a larger photo is refused here before it spends an upload unit.
export const MAX_UPLOAD_BYTES = ANON_UPLOAD_LIMITS['forge/uploads/'];
export const UPLOAD_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp']);

// Where this server writes the files it makes (object storage, served on /cdn/).
export const STORAGE_PREFIX = 'studio/teams';

// How long a job handle stays valid. A generation finishes in minutes; a day
// covers a bot that checks back after a long task.
export const JOB_TTL_MS = 24 * 60 * 60 * 1000;

// A photo uploaded through get_photo_upload_url is deleted when its job ends.
// One that no finished job ever collected (the bot stopped polling, the call
// was refused, the photo was never used) is deleted by the stale-upload sweep
// once it is this old (./privacy.js sweepStaleUploads).
export const STALE_UPLOAD_MS = 6 * 60 * 60 * 1000;
