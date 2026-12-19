// Turns the raw landmarks from MediaPipe into a clean track of 3D joint positions.
//
// MediaPipe gives two sets of 33 points a frame. The image landmarks are where each joint is in the
// picture, from 0 to 1. The world landmarks are the joints in meters around the middle of the hips,
// with x to the right, y down, and z away from the camera. The world landmarks give the pose but not
// where the person is, so the hip position comes from the picture: how big the body looks gives its
// distance from the camera, and where it is in the frame gives the rest.
import { Vector3 } from "three";
import { fillGaps, oneEuro } from "./filters.js";

export const LANDMARK = {
  nose: 0,
  leftEar: 7,
  rightEar: 8,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftPinky: 17,
  rightPinky: 18,
  leftIndex: 19,
  rightIndex: 20,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
  leftHeel: 29,
  rightHeel: 30,
  leftToe: 31,
  rightToe: 32,
};

const L = LANDMARK;
/** The joints that have to be in view for a frame to count as a full body. */
export const FULL_BODY = [L.leftShoulder, L.rightShoulder, L.leftHip, L.rightHip, L.leftKnee, L.rightKnee, L.leftAnkle, L.rightAnkle];
/** The joints that set the body's apparent size, and so its distance from the camera. */
const SCALE_JOINTS = [L.leftShoulder, L.rightShoulder, L.leftElbow, L.rightElbow, L.leftHip, L.rightHip, L.leftKnee, L.rightKnee, L.leftAnkle, L.rightAnkle];

/**
 * Settings for cleaning up the track. The filter settings were tuned on the feasibility clips: see the
 * ledger for the numbers.
 */
export const TRACK_DEFAULTS = {
  /** Vertical field of view assumed for the camera, in degrees. Only the hip's distance depends on it. */
  vfov: 40,
  /** A landmark the model is less sure of than this counts as missing. */
  minVisibility: 0.3,
  /** Gaps up to this long, in seconds, are filled in. Longer ones are left as they are. */
  maxGapSeconds: 0.25,
  /** One Euro settings for the joints, in meters. */
  joints: { minCutoff: 1.5, beta: 0.6, dCutoff: 1 },
  /** The hip's distance from the camera comes from the body's size, which is noisy, so it's smoothed more. */
  depth: { minCutoff: 0.3, beta: 0.05, dCutoff: 1 },
  /** The hip's position in the frame. */
  screen: { minCutoff: 1.5, beta: 2, dCutoff: 1 },
};

/**
 * @typedef {import("../capture/capture.js").Capture} Capture
 * @typedef {{
 *   fps: number, n: number, aspect: number, vfov: number,
 *   joints: Vector3[][], root: Vector3[],
 *   found: boolean[], fullBody: boolean[], valid: boolean[],
 * }} Track
 *   joints: per frame, the 33 joints around the hips in meters, with y up and z toward the camera.
 *   root: per frame, the middle of the hips in camera space, with the camera at the origin looking down -z.
 *   found: the model found a person. fullBody: shoulders, hips, knees, and ankles were all in the frame
 *   (see wholeBodyInFrame).
 *   valid: the frame has a pose after short gaps are filled.
 */

/**
 * @param {Capture} capture
 * @param {Partial<typeof TRACK_DEFAULTS>} [settings]
 * @returns {Track}
 */
export function prepareTrack(capture, settings = {}) {
  const options = { ...TRACK_DEFAULTS, ...settings };
  const { fps, frames } = capture;
  const n = frames.length;
  const aspect = capture.width / capture.height;
  const maxGap = Math.max(1, Math.round(options.maxGapSeconds * fps));
  const found = frames.map((frame) => Boolean(frame.world && frame.image));
  const fullBody = frames.map((frame) => Boolean(frame.image && wholeBodyInFrame(/** @type {number[][]} */ (frame.image))));

  // Each coordinate of each world landmark becomes a series over time. A landmark the model can't see
  // in a frame is a gap, filled from the frames around it when the gap is short.
  /** @type {Float64Array[][]} */
  const series = [];
  for (let j = 0; j < 33; j++) {
    const seen = frames.map((frame) => Boolean(frame.world && frame.world[j][3] >= options.minVisibility));
    // A frame with a person in it keeps its estimate for a landmark the model couldn't see, unless the
    // gap is short enough to fill. A guess from the rest of the body beats a hole.
    const axes = [0, 1, 2].map((axis) => {
      const raw = frames.map((frame) => (frame.world ? convert(frame.world[j], axis) : 0));
      const filled = fillGaps(raw, seen, maxGap);
      const usable = filled.valid.map((ok, i) => ok || found[i]);
      const short = fillGaps(filled.values, usable, maxGap);
      // Frames still empty (nobody in view for longer than maxGap) are bridged with a straight line, or
      // hold the nearest pose at the clip's ends. They're marked invalid anyway, but the filter runs
      // across them: zeros there would drag the frames beside them toward the origin, and a curve that
      // follows the slopes at both ends would swing past them over a long gap.
      return fillGaps(short.values, short.valid, n, { straight: true }).values;
    });
    series.push(axes);
  }

  // How far the hips are from the camera, and where they are in the frame.
  const f = 0.5 / Math.tan(((options.vfov / 2) * Math.PI) / 180);
  const depth = new Float64Array(n);
  const hipX = new Float64Array(n);
  const hipY = new Float64Array(n);
  const hasRoot = frames.map(() => false);
  frames.forEach((frame, i) => {
    if (!frame.image || !frame.world) return;
    const image = frame.image;
    const world = frame.world;
    const hx = (image[L.leftHip][0] + image[L.rightHip][0]) / 2;
    const hy = (image[L.leftHip][1] + image[L.rightHip][1]) / 2;
    const wx = (world[L.leftHip][0] + world[L.rightHip][0]) / 2;
    const wy = (world[L.leftHip][1] + world[L.rightHip][1]) / 2;
    // Least squares for s in: offset in the picture = s × offset in the world, using the joints the
    // model can see. Both offsets shrink the same way when a limb points at the camera, so s holds.
    let ab = 0;
    let bb = 0;
    for (const j of SCALE_JOINTS) {
      if (image[j][3] < 0.5 || world[j][3] < 0.5) continue;
      const ax = (image[j][0] - hx) * aspect;
      const ay = image[j][1] - hy;
      const bx = world[j][0] - wx;
      const by = world[j][1] - wy;
      ab += ax * bx + ay * by;
      bb += bx * bx + by * by;
    }
    if (bb < 0.05 || ab <= 0) return;
    depth[i] = f / (ab / bb);
    hipX[i] = hx;
    hipY[i] = hy;
    hasRoot[i] = true;
  });
  const valid = fillGaps(new Float64Array(n), found, maxGap).valid;
  const rootSeries = [depth, hipX, hipY].map((values) => {
    const filled = fillGaps(values, hasRoot, maxGap);
    // Frames with a pose but no size estimate (the model saw too few joints) are bridged with a straight
    // line, or hold the nearest value at the clip's ends.
    return fillGaps(filled.values, filled.valid, n, { straight: true }).values;
  });
  const d = oneEuro(rootSeries[0], fps, options.depth);
  const sx = oneEuro(rootSeries[1], fps, options.screen);
  const sy = oneEuro(rootSeries[2], fps, options.screen);

  const smooth = series.map((axes) => axes.map((values) => oneEuro(values, fps, options.joints)));
  /** @type {Vector3[][]} */
  const joints = [];
  /** @type {Vector3[]} */
  const root = [];
  for (let i = 0; i < n; i++) {
    const pose = [];
    for (let j = 0; j < 33; j++) pose.push(new Vector3(smooth[j][0][i], smooth[j][1][i], smooth[j][2][i]));
    // Recenter on the middle of the hips after filtering, so the hips stay the origin.
    const hip = pose[L.leftHip].clone().add(pose[L.rightHip]).multiplyScalar(0.5);
    for (const p of pose) p.sub(hip);
    joints.push(pose);
    root.push(new Vector3(((sx[i] - 0.5) * aspect * d[i]) / f, (-(sy[i] - 0.5) * d[i]) / f, -d[i]));
  }
  return { fps, n, aspect, vfov: options.vfov, joints, root, found, fullBody, valid };
}

/**
 * MediaPipe's world axes are x right, y down, z away from the camera. three.js uses y up and z toward
 * the camera, which is a half turn about x.
 * @param {number[]} p
 * @param {number} axis
 */
function convert(p, axis) {
  return axis === 0 ? p[0] : -p[axis];
}

/**
 * Whether the shoulders, hips, knees, and ankles are all in the frame. Each joint has to be inside the
 * picture (and, when the model reports it, present in it), and of each left-right pair at least one has
 * to be clearly visible. The other may be hidden behind the body: in a side view the far leg is behind
 * the near one, and the model still places it, with a low visibility score. A body cut off by the frame
 * fails, because then both joints of a pair are outside the picture or neither is visible. The nose has
 * to be inside the picture too, so a cropped head fails.
 * @param {number[][]} image  Image landmarks: x and y from 0 to 1, z, visibility, and presence if known.
 */
export function wholeBodyInFrame(image) {
  const inside = (/** @type {number[]} */ p) => p[0] >= -0.02 && p[0] <= 1.02 && p[1] >= -0.02 && p[1] <= 1.02 && (p[4] === undefined || p[4] >= 0.5);
  if (!inside(image[L.nose])) return false;
  for (let k = 0; k < FULL_BODY.length; k += 2) {
    const a = image[FULL_BODY[k]];
    const b = image[FULL_BODY[k + 1]];
    if (!inside(a) || !inside(b)) return false;
    if (a[3] < 0.5 && b[3] < 0.5) return false;
  }
  return true;
}

/**
 * Where a joint is in camera space in frame i: the hip position plus the joint's offset from the hips.
 * @param {Track} track
 * @param {number} i
 * @param {number} j
 */
export function cameraSpace(track, i, j) {
  return track.joints[i][j].clone().add(track.root[i]);
}
