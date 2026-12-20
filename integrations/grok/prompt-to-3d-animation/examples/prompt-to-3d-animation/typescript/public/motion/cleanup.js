// Cleanup that runs on the character, after retargeting: putting its feet on the floor, keeping a planted
// foot from sliding, separating the travel from the hips (root motion), and making a looping move loop.
// It works on the character rather than the landmarks because the character's legs aren't the
// performer's, so a foot that was still in the video can slide once the rotations are on new legs.
import { Box3, Quaternion, Vector3 } from "three";
import { fillGaps, majorityFilter, oneEuro } from "./filters.js";
import { applyFrame } from "./retarget.js";
import { resetPose } from "./rig.js";

/**
 * @typedef {import("./rig.js").Rig} Rig
 * @typedef {import("./retarget.js").Motion} Motion
 * @typedef {{ heel: Vector3, toe: Vector3 }} FootPoints
 * @typedef {{ left: boolean[], right: boolean[] }} Contacts
 */

export const CONTACT = {
  /** A foot whose lowest point is under this height, in meters, can be planted. */
  height: 0.06,
  /** ...if it moves slower than this, in meters a second. */
  speed: 0.6,
  /** Plants shorter than this many frames are ignored. */
  minFrames: 3,
};

/**
 * Points on the sole of each foot, as offsets in the foot's (and toes') bone space: under the ankle and
 * under the ball of the foot, at the height of the bottom of the model.
 * @param {Rig} rig
 * @param {import("three").Object3D} model
 */
export function solePoints(rig, model) {
  // The points are measured on the rest pose. Retargeting leaves the bones in the last frame's pose, and
  // measuring on that would put the "sole" wherever the last frame's feet happened to be.
  resetPose(rig);
  model.updateMatrixWorld(true);
  const box = new Box3().setFromObject(model);
  // The bottom of the model along the rig's up axis.
  let floor = Infinity;
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) floor = Math.min(floor, new Vector3(x, y, z).dot(rig.up));
  /** @param {"left" | "right"} side */
  const points = (side) => {
    const foot = /** @type {import("three").Bone} */ (rig.bones[`${side}Foot`]);
    const toes = rig.bones[`${side}Toes`];
    const ankle = /** @type {Vector3} */ (rig.restWorldPosition.get(foot)).clone();
    const ball = toes ? /** @type {Vector3} */ (rig.restWorldPosition.get(toes)).clone() : ankle.clone().addScaledVector(rig.forward, 0.12);
    const drop = (/** @type {Vector3} */ p) => p.addScaledVector(rig.up, floor - p.dot(rig.up));
    return {
      heelBone: foot,
      toeBone: toes ?? foot,
      heel: foot.worldToLocal(drop(ankle)),
      toe: (toes ?? foot).worldToLocal(drop(ball)),
    };
  };
  return { left: points("left"), right: points("right"), floor };
}

/**
 * Where each foot's heel and toe points are in every frame.
 * @param {Motion} motion @param {Rig} rig @param {ReturnType<typeof solePoints>} soles
 */
export function trackFeet(motion, rig, soles) {
  /** @type {{ left: FootPoints[], right: FootPoints[] }} */
  const out = { left: [], right: [] };
  for (let i = 0; i < motion.n; i++) {
    applyFrame(motion, rig, i);
    for (const side of /** @type {const} */ (["left", "right"])) {
      const s = soles[side];
      out[side].push({ heel: s.heelBone.localToWorld(s.heel.clone()), toe: s.toeBone.localToWorld(s.toe.clone()) });
    }
  }
  return out;
}

/** @param {FootPoints} f */
const bottom = (f) => Math.min(f.heel.y, f.toe.y);
/** @param {FootPoints} f */
const center = (f) => f.heel.clone().add(f.toe).multiplyScalar(0.5);

/**
 * Which frames each foot is planted in: low and nearly still, held for a few frames.
 * @param {{ left: FootPoints[], right: FootPoints[] }} feet @param {number} fps
 * @returns {Contacts}
 */
export function findContacts(feet, fps) {
  /** @param {FootPoints[]} track */
  const planted = (track) => {
    const flags = track.map((f, i) => {
      const a = center(track[Math.max(0, i - 1)]);
      const b = center(track[Math.min(track.length - 1, i + 1)]);
      const span = Math.min(track.length - 1, i + 1) - Math.max(0, i - 1) || 1;
      const speed = Math.hypot(b.x - a.x, b.z - a.z) * (fps / span);
      return bottom(f) < CONTACT.height && speed < CONTACT.speed;
    });
    const steady = majorityFilter(flags, 5);
    // Drop plants that are too short to be real.
    for (let i = 0; i < steady.length; ) {
      if (!steady[i]) {
        i++;
        continue;
      }
      let j = i;
      while (j < steady.length && steady[j]) j++;
      if (j - i < CONTACT.minFrames) for (let k = i; k < j; k++) steady[k] = false;
      i = j;
    }
    return steady;
  };
  return { left: planted(feet.left), right: planted(feet.right) };
}

/**
 * Average horizontal slide of a planted foot from one frame to the next, in centimeters.
 * @param {{ left: FootPoints[], right: FootPoints[] }} feet @param {Contacts} contacts
 */
export function footSlide(feet, contacts) {
  let total = 0;
  let count = 0;
  for (const side of /** @type {const} */ (["left", "right"])) {
    for (let i = 1; i < feet[side].length; i++) {
      if (!contacts[side][i] || !contacts[side][i - 1]) continue;
      const a = center(feet[side][i - 1]);
      const b = center(feet[side][i]);
      total += Math.hypot(b.x - a.x, b.z - a.z) * 100;
      count++;
    }
  }
  return { cmPerFrame: count ? total / count : 0, plantedFrames: count };
}

/**
 * Moves the hips so planted feet stay where they landed and touch the floor, and no foot sinks into it.
 * Returns the contacts and the foot slide before and after.
 * @param {Motion} motion @param {Rig} rig @param {import("three").Object3D} model
 */
export function lockFeet(motion, rig, model) {
  const soles = solePoints(rig, model);
  const parent = /** @type {import("three").Object3D} */ (rig.bones.hips.parent);
  parent.updateMatrixWorld(true);
  /** @param {number} i */
  const hipsWorld = (i) => parent.localToWorld(new Vector3().fromArray(motion.hips, i * 3));
  /** @param {number} i @param {Vector3} p */
  const setHips = (i, p) => parent.worldToLocal(p.clone()).toArray(motion.hips, i * 3);

  // Level the character's feet with the floor: the feet's low point over the clip goes to y = 0.
  let feet = trackFeet(motion, rig, soles);
  const lows = feet.left.map((f, i) => Math.min(bottom(f), bottom(feet.right[i]))).sort((a, b) => a - b);
  const shift = lows[Math.floor(lows.length * 0.05)];
  for (let i = 0; i < motion.n; i++) setHips(i, hipsWorld(i).add(new Vector3(0, -shift, 0)));
  feet = trackFeet(motion, rig, soles);
  const contacts = findContacts(feet, motion.fps);
  const before = footSlide(feet, contacts);

  // Each plant fixes the foot where it landed. While a foot is planted, the hips move by however far
  // the foot would have drifted, and between plants they keep the last correction, so the travel
  // between steps is kept and nothing jumps.
  const n = motion.n;
  const dx = new Float64Array(n);
  const dz = new Float64Array(n);
  const dy = new Float64Array(n);
  const hasY = new Array(n).fill(false);
  /** @type {Record<string, Vector3 | null>} */
  const locks = { left: null, right: null };
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < n; i++) {
    let sx = 0;
    let sz = 0;
    let count = 0;
    let low = Infinity;
    for (const side of /** @type {const} */ (["left", "right"])) {
      if (!contacts[side][i]) {
        locks[side] = null;
        continue;
      }
      const at = center(feet[side][i]);
      if (!locks[side]) locks[side] = new Vector3(at.x + cx, 0, at.z + cz);
      const lock = /** @type {Vector3} */ (locks[side]);
      sx += lock.x - at.x;
      sz += lock.z - at.z;
      count++;
      low = Math.min(low, bottom(feet[side][i]));
    }
    if (count) {
      cx = sx / count;
      cz = sz / count;
      dy[i] = -low;
      hasY[i] = true;
    }
    dx[i] = cx;
    dz[i] = cz;
  }
  // Between plants the height correction goes in a straight line from one plant's to the next, and the
  // filter below eases it. (A cubic eased from the per-frame slopes at each end overshoots over a long
  // gap like a jump's flight, and pulled the hips down: a 0.22 m jump came out 0.03 m high.)
  const filledY = fillGaps(dy, hasY, n, { straight: true }).values;
  const smoothX = oneEuro(dx, motion.fps, { minCutoff: 3, beta: 0.5 });
  const smoothZ = oneEuro(dz, motion.fps, { minCutoff: 3, beta: 0.5 });
  const smoothY = oneEuro(filledY, motion.fps, { minCutoff: 2, beta: 0.5 });
  for (let i = 0; i < n; i++) setHips(i, hipsWorld(i).add(new Vector3(smoothX[i], smoothY[i], smoothZ[i])));

  // Last, lift any frame where a foot would go through the floor.
  feet = trackFeet(motion, rig, soles);
  for (let i = 0; i < n; i++) {
    const low = Math.min(bottom(feet.left[i]), bottom(feet.right[i]));
    if (low < 0) setHips(i, hipsWorld(i).add(new Vector3(0, -low, 0)));
  }
  // Moving the hips can't pin two planted feet that drift apart, so each planted leg is then bent to put
  // its foot back where the plant started.
  pinFeet(motion, rig, soles, contacts, trackFeet(motion, rig, soles));
  feet = trackFeet(motion, rig, soles);
  const after = footSlide(feet, contacts);
  return { contacts, before, after, feet };
}

/**
 * Two-bone IK on the legs: in every planted frame, turns the thigh and shin so the foot's sole sits at
 * the spot where that plant began, on the floor, keeping the knee in the plane it already bends in and
 * the foot's own orientation. Bones only turn, so the leg never stretches; a target out of reach gets
 * the leg pointing straight at it. The first and last frames of a plant blend in and out.
 * @param {Motion} motion @param {Rig} rig @param {ReturnType<typeof solePoints>} soles
 * @param {Contacts} contacts @param {{ left: FootPoints[], right: FootPoints[] }} feet
 */
export function pinFeet(motion, rig, soles, contacts, feet) {
  const index = new Map(motion.bones.map((bone, k) => [bone, k]));
  const parentWorld = new Quaternion();
  const footWorld = new Quaternion();
  for (const side of /** @type {const} */ (["left", "right"])) {
    const thigh = /** @type {import("three").Bone} */ (rig.bones[`${side}UpperLeg`]);
    const shin = /** @type {import("three").Bone} */ (rig.bones[`${side}LowerLeg`]);
    const foot = /** @type {import("three").Bone} */ (rig.bones[`${side}Foot`]);
    const planted = contacts[side];
    for (let start = 0; start < motion.n; ) {
      if (!planted[start]) {
        start++;
        continue;
      }
      let end = start;
      while (end < motion.n && planted[end]) end++;
      // The plant's spot: where the foot was, on average, across the plant, on the floor.
      const spot = new Vector3();
      for (let i = start; i < end; i++) spot.add(center(feet[side][i]));
      spot.divideScalar(end - start).setY(0);
      for (let i = start; i < end; i++) {
        const edge = Math.min(i - start + 1, end - i);
        const weight = Math.min(1, edge / 3);
        applyFrame(motion, rig, i);
        const now = center(feet[side][i]);
        const shift = spot.clone().sub(now);
        shift.y = -bottom(feet[side][i]);
        if (shift.lengthSq() < 1e-8) continue;
        foot.getWorldQuaternion(footWorld);
        const a = thigh.getWorldPosition(new Vector3());
        const b = shin.getWorldPosition(new Vector3());
        const c = foot.getWorldPosition(new Vector3());
        const target = c.clone().addScaledVector(shift, weight);
        const l1 = a.distanceTo(b);
        const l2 = b.distanceTo(c);
        const toTarget = target.clone().sub(a);
        const dist = Math.min(l1 + l2 - 1e-4, Math.max(Math.abs(l1 - l2) + 1e-4, toTarget.length()));
        const dir = toTarget.normalize();
        // The knee stays on the side it's on now.
        const side_ = b.clone().sub(a);
        side_.sub(dir.clone().multiplyScalar(side_.dot(dir)));
        if (side_.lengthSq() < 1e-10) side_.copy(rig.forward);
        side_.normalize();
        const cos = (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist);
        const knee = a.clone().addScaledVector(dir, l1 * cos).addScaledVector(side_, l1 * Math.sqrt(Math.max(0, 1 - cos * cos)));
        turn(thigh, b.clone().sub(a).normalize(), knee.clone().sub(a).normalize(), parentWorld);
        const ankleNow = foot.getWorldPosition(new Vector3());
        const ankleWant = a.clone().addScaledVector(dir, dist);
        turn(shin, ankleNow.sub(knee).normalize(), ankleWant.sub(knee).normalize(), parentWorld);
        // Keep the foot turned the way it was.
        /** @type {import("three").Object3D} */ (foot.parent).getWorldQuaternion(parentWorld);
        foot.quaternion.copy(parentWorld.invert().multiply(footWorld));
        foot.updateMatrixWorld(true);
        for (const bone of [thigh, shin, foot]) {
          const k = index.get(bone);
          if (k !== undefined) bone.quaternion.toArray(motion.rotations[k], i * 4);
        }
      }
      start = end;
    }
  }
}

/**
 * Turns a bone in world space by the rotation that takes direction `from` to `to`.
 * @param {import("three").Bone} bone @param {Vector3} from @param {Vector3} to @param {Quaternion} scratch
 */
function turn(bone, from, to, scratch) {
  const delta = new Quaternion().setFromUnitVectors(from, to);
  const world = bone.getWorldQuaternion(new Quaternion());
  /** @type {import("three").Object3D} */ (bone.parent).getWorldQuaternion(scratch);
  bone.quaternion.copy(scratch.invert().multiply(delta.multiply(world)));
  bone.updateMatrixWorld(true);
}

/**
 * Separates the travel from the hips. "root" puts the hips' path along the floor on the rig's root bone,
 * if it has one, which is what game engines read as root motion. "in-place" removes the travel, so the
 * character moves on the spot, centered over its rest position rather than wherever the person stood in
 * the video. Turning stays on the hips either way.
 * @param {Motion} motion @param {Rig} rig @param {"root" | "in-place"} mode
 * @returns {{ bone: import("three").Bone, positions: Float32Array } | null}  The root bone's track, if any.
 */
export function extractRootMotion(motion, rig, mode) {
  const parent = /** @type {import("three").Object3D} */ (rig.bones.hips.parent);
  const rootBone = /** @type {import("three").Bone} */ (parent).isBone ? /** @type {import("three").Bone} */ (parent) : null;
  if (mode === "root" && !rootBone) return null;
  const n = motion.n;
  parent.updateMatrixWorld(true);
  const world = Array.from({ length: n }, (_, i) => parent.localToWorld(new Vector3().fromArray(motion.hips, i * 3)));
  // The path is the hips' smoothed position on the floor, so the sway of each step stays on the hips.
  const pathX = oneEuro(world.map((p) => p.x), motion.fps, { minCutoff: 0.8, beta: 0.1 });
  const pathZ = oneEuro(world.map((p) => p.z), motion.fps, { minCutoff: 0.8, beta: 0.1 });
  const start = new Vector3(pathX[0], 0, pathZ[0]);
  // In place, the sway that's left goes around the hips' rest spot (usually the origin), so the character
  // doesn't stand off to one side where the person happened to start.
  const rest = /** @type {Vector3} */ (rig.restWorldPosition.get(rig.bones.hips));
  const anchor = mode === "in-place" ? new Vector3(rest.x, 0, rest.z) : start;
  for (let i = 0; i < n; i++) {
    const path = new Vector3(pathX[i], 0, pathZ[i]);
    parent.worldToLocal(world[i].clone().sub(path).add(anchor)).toArray(motion.hips, i * 3);
  }
  if (mode === "in-place" || !rootBone) return null;
  const grand = /** @type {import("three").Object3D} */ (rootBone.parent);
  grand.updateMatrixWorld(true);
  const restWorld = /** @type {Vector3} */ (rig.restWorldPosition.get(rootBone));
  const positions = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const moved = restWorld.clone().add(new Vector3(pathX[i], 0, pathZ[i]).sub(start));
    grand.worldToLocal(moved).toArray(positions, i * 3);
  }
  return { bone: rootBone, positions };
}

/**
 * For a move that repeats, finds the stretch that loops best and blends its end into its start, so it
 * plays seamlessly on repeat. Returns the motion cut to that stretch, or the motion as it was if it's
 * too short to loop.
 * @param {Motion} motion @param {Rig} rig
 * @param {{ from: number, to: number }} [window]  Use this stretch instead of searching, so a second
 *   character gets the same loop as the first and plays in step with the video.
 * @returns {{ motion: Motion, from: number, to: number, error: number }}
 */
export function loopMotion(motion, rig, window) {
  const n = motion.n;
  const minLength = Math.max(Math.round(motion.fps * 1), Math.round(n * 0.4));
  // Too short to loop: returned as it was, with NaN as the error to say nothing was looped.
  if (!window && n < minLength + 4) return { motion, from: 0, to: n - 1, error: NaN };
  const parent = /** @type {import("three").Object3D} */ (rig.bones.hips.parent);
  parent.updateMatrixWorld(true);
  const hips = Array.from({ length: n }, (_, i) => parent.localToWorld(new Vector3().fromArray(motion.hips, i * 3)));
  const q1 = new Quaternion();
  const q2 = new Quaternion();
  /** Summed bone angles between two frames, in radians. */
  const poseDistance = (/** @type {number} */ a, /** @type {number} */ b) => {
    let d = 0;
    for (const track of motion.rotations) {
      q1.fromArray(track, a * 4);
      q2.fromArray(track, b * 4);
      d += 2 * Math.acos(Math.min(1, Math.abs(q1.dot(q2))));
    }
    return d;
  };
  const at = (/** @type {number} */ i) => Math.min(n - 1, Math.max(0, i));
  /**
   * How different two moments are: the poses over a few frames around each, so the motion has to be
   * going the same way and not just pass through the same pose, plus the hips' height and speed.
   */
  const distance = (/** @type {number} */ a, /** @type {number} */ b) => {
    let d = 0;
    for (let k = -2; k <= 2; k++) d += poseDistance(at(a + k), at(b + k)) / 5;
    const va = hips[Math.min(n - 1, a + 1)].clone().sub(hips[a]);
    const vb = hips[Math.min(n - 1, b + 1)].clone().sub(hips[b]);
    return d + Math.abs(hips[a].y - hips[b].y) * 10 + va.sub(vb).length() * motion.fps * 2;
  };
  let best = window ? { from: window.from, to: window.to, error: 0 } : { from: 0, to: n - 1, error: Infinity };
  for (let a = 0; !window && a <= Math.floor(n * 0.35); a++) {
    for (let b = a + minLength; b < n; b++) {
      // A slight preference for longer loops, so a near tie keeps more of the move.
      const error = distance(a, b) - (b - a) / n;
      if (error < best.error) best = { from: a, to: b, error };
    }
  }
  const { from, to } = best;
  const length = to - from;
  const blend = Math.max(2, Math.min(Math.round(motion.fps * 0.25), Math.floor(length / 4)));
  // The clip keeps one more frame than the loop is long: its last frame is its first again (moved by
  // the loop's travel, which stays in), so a player that wraps at the clip's duration spends a whole frame on that step.
  const rotations = motion.rotations.map((track) => track.slice(from * 4, (to + 1) * 4));
  const hipsOut = new Float32Array((length + 1) * 3);
  for (let i = 0; i <= length; i++) hips[from + i].toArray(hipsOut, i * 3);
  // Frame `to` is close to frame `from` but not equal. The difference, per bone, is eased in over the
  // last frames, added on top of each frame's own pose, so the motion keeps its speed up to the seam
  // and lands exactly on the first frame.
  const seam = motion.rotations.map((track) => {
    q1.fromArray(track, to * 4);
    q2.fromArray(track, from * 4);
    if (q1.dot(q2) < 0) q2.set(-q2.x, -q2.y, -q2.z, -q2.w);
    return q1.clone().invert().multiply(q2);
  });
  const lift = hips[from].y - hips[to].y;
  const none = new Quaternion();
  for (let k = 0; k <= blend; k++) {
    const s = to - blend + k;
    const t = k / blend;
    const w = t * t * (3 - 2 * t);
    motion.rotations.forEach((track, b) => {
      q1.fromArray(track, s * 4);
      q2.copy(none).slerp(seam[b], w);
      q1.multiply(q2).normalize().toArray(rotations[b], (s - from) * 4);
    });
    hips[s].clone().add(new Vector3(0, lift * w, 0)).toArray(hipsOut, (s - from) * 3);
  }
  for (let i = 0; i <= length; i++) parent.worldToLocal(new Vector3().fromArray(hipsOut, i * 3)).toArray(hipsOut, i * 3);
  return { motion: { ...motion, n: length + 1, rotations, hips: hipsOut }, from, to, error: best.error };
}

/**
 * Jitter: the mean angle each moving bone turns from one frame to the next, in degrees a second, and
 * the part of that which is frame-to-frame noise: how far each frame sits from the midpoint of its
 * neighbors, also in degrees a second.
 * @param {Motion} motion
 */
export function jitter(motion) {
  const a = new Quaternion();
  const b = new Quaternion();
  const c = new Quaternion();
  let speed = 0;
  let noise = 0;
  let count = 0;
  for (const track of motion.rotations) {
    for (let i = 1; i < motion.n - 1; i++) {
      a.fromArray(track, (i - 1) * 4);
      b.fromArray(track, i * 4);
      c.fromArray(track, (i + 1) * 4);
      speed += 2 * Math.acos(Math.min(1, Math.abs(a.dot(b))));
      const midpoint = a.clone().slerp(c, 0.5);
      noise += 2 * Math.acos(Math.min(1, Math.abs(midpoint.dot(b))));
      count++;
    }
  }
  const toDegPerSecond = (180 / Math.PI) * motion.fps;
  return { degPerSecond: count ? (speed / count) * toDegPerSecond : 0, noiseDegPerSecond: count ? (noise / count) * toDegPerSecond : 0 };
}
