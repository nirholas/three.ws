// The whole motion step in one call: landmarks in, an animation for the character out, with the numbers
// that say how clean it is. The page, terminal mode (through headless Chromium), and the tests all run it.
import { extractRootMotion, jitter, lockFeet, loopMotion } from "./cleanup.js";
import { TRACK_DEFAULTS, prepareTrack } from "./landmarks.js";
import { findStage, retarget } from "./retarget.js";
import { describeRig, resetPose } from "./rig.js";

/** Below this share of frames with a full body in view, the capture is reported as failed. */
export const MIN_FULL_BODY = 0.6;

/**
 * @typedef {import("../capture/capture.js").Capture} Capture
 * @typedef {{
 *   loop?: boolean, loopWindow?: { from: number, to: number } | null, rootMotion?: "root" | "in-place", filter?: boolean, lockFeet?: boolean,
 *   rig?: import("./rig.js").Rig, vrmHumanBones?: Record<string, import("three").Object3D>,
 *   track?: Partial<typeof TRACK_DEFAULTS>,
 * }} SolveOptions
 *   loop: find the best loop and blend it. rootMotion: where the travel goes (see extractRootMotion).
 *   filter: false turns the One Euro filters off, to measure what they do. lockFeet: false skips foot locking.
 *
 * @typedef {{
 *   frames: number, fps: number, seconds: number,
 *   found: number, fullBody: number, valid: number,
 *   jitterDegPerSecond: number, noiseDegPerSecond: number,
 *   footSlideBeforeCm: number, footSlideAfterCm: number, plantedFrames: number,
 *   floorTilted: boolean, scale: number, loop: { from: number, to: number } | null,
 * }} MotionReport
 *   found, fullBody, valid: shares of frames, from 0 to 1.
 */

/**
 * @param {Capture} capture
 * @param {import("three").Object3D} model  A rigged humanoid, in its rest pose.
 * @param {SolveOptions} [options]
 */
export function solveMotion(capture, model, options = {}) {
  const trackSettings = { ...options.track };
  if (options.filter === false) {
    const off = { minCutoff: 1e6, beta: 0, dCutoff: 1 };
    Object.assign(trackSettings, { joints: off, screen: off, depth: off });
  }
  const track = prepareTrack(capture, trackSettings);
  const share = (/** @type {boolean[]} */ flags) => (track.n ? flags.filter(Boolean).length / track.n : 0);
  const fullBody = share(track.fullBody);
  if (fullBody < MIN_FULL_BODY) {
    const missing = Math.round((1 - fullBody) * 100);
    throw new CaptureError(`No full body found in ${missing}% of frames. The whole body, head to feet, has to stay in view.`, { fullBody, found: share(track.found) });
  }
  const rig = options.rig ?? describeRig(model, { vrmHumanBones: options.vrmHumanBones });
  resetPose(rig);
  const stage = findStage(track);
  let motion = retarget(track, rig, stage);
  const lock = options.lockFeet === false ? null : lockFeet(motion, rig, model);
  /** @type {{ from: number, to: number } | null} */
  let loop = null;
  if (options.loop) {
    const looped = loopMotion(motion, rig, options.loopWindow ?? undefined);
    motion = looped.motion;
    loop = Number.isNaN(looped.error) ? null : { from: looped.from, to: looped.to };
  }
  const root = extractRootMotion(motion, rig, options.rootMotion ?? "root");
  resetPose(rig);
  const shake = jitter(motion);
  /** @type {MotionReport} */
  const report = {
    frames: track.n,
    fps: track.fps,
    // A looped clip ends on its first frame again, so it lasts one frame less than it has frames.
    seconds: (loop ? loop.to - loop.from : motion.n) / motion.fps,
    found: share(track.found),
    fullBody,
    valid: share(track.valid),
    jitterDegPerSecond: shake.degPerSecond,
    noiseDegPerSecond: shake.noiseDegPerSecond,
    footSlideBeforeCm: lock?.before.cmPerFrame ?? 0,
    footSlideAfterCm: lock?.after.cmPerFrame ?? 0,
    plantedFrames: lock?.after.plantedFrames ?? 0,
    floorTilted: stage.rotation.w < 0.99999,
    scale: motion.scale,
    loop,
  };
  return { track, stage, rig, motion, root, report };
}

/** A capture that didn't find enough of a body to animate. */
export class CaptureError extends Error {
  /** @param {string} message @param {{ fullBody: number, found: number }} shares */
  constructor(message, shares) {
    super(message);
    this.name = "CaptureError";
    this.shares = shares;
  }
}
