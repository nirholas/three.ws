// Turns a solved motion into files: a three.js AnimationClip, an animated GLB with the character, and a
// BVH of the mannequin's skeleton.
import { AnimationClip, Euler, Quaternion, QuaternionKeyframeTrack, VectorKeyframeTrack } from "three";

/**
 * @typedef {import("./retarget.js").Motion} Motion
 * @typedef {{ bone: import("three").Bone, positions: Float32Array } | null} RootTrack
 */

/**
 * An AnimationClip named after the move: a quaternion track for every bone that moves, a position track
 * for the hips, and one for the root bone when the travel was moved there.
 * @param {Motion} motion @param {import("./rig.js").Rig} rig @param {RootTrack} root @param {string} name
 */
export function toClip(motion, rig, root, name) {
  const times = Float32Array.from({ length: motion.n }, (_, i) => i / motion.fps);
  const tracks = motion.bones.map((bone, k) => new QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, motion.rotations[k]));
  tracks.push(new VectorKeyframeTrack(`${rig.bones.hips.name}.position`, times, motion.hips));
  if (root) tracks.push(new VectorKeyframeTrack(`${root.bone.name}.position`, times, root.positions));
  return new AnimationClip(clipName(name), (motion.n - 1) / motion.fps, tracks);
}

/**
 * A clip name from the move: letters, digits, spaces, and dashes, at most 48 characters.
 * @param {string} name
 */
export function clipName(name) {
  return name.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 48) || "Move";
}

/**
 * Writes the character and its animation as a binary glTF.
 * @param {import("three").Object3D} model @param {AnimationClip} clip
 * @returns {Promise<ArrayBuffer>}
 */
export async function toGLB(model, clip) {
  const { GLTFExporter } = await import("three/addons/exporters/GLTFExporter.js");
  const result = await new GLTFExporter().parseAsync(model, { binary: true, animations: [clip], onlyVisible: false });
  return /** @type {ArrayBuffer} */ (result);
}

/**
 * Writes the motion on the mannequin as BVH, the plain-text format most animation tools import. Every
 * mannequin bone has the identity as its rest rotation, so each joint's offset is just its rest position,
 * in centimeters, and its channels are its rotation as Z, X, Y Euler angles in degrees.
 * A looped motion ends on its first frame again; that last frame is left out of the BVH, because BVH
 * players loop over the frames as they are and would show the start pose twice.
 * @param {Motion} motion @param {import("./rig.js").Rig} rig @param {RootTrack} root
 * @param {{ looped?: boolean }} [options]
 */
export function toBVH(motion, rig, root, options = {}) {
  const frames = options.looped ? motion.n - 1 : motion.n;
  const hips = rig.bones.hips;
  const moving = new Map(motion.bones.map((bone, k) => [bone, motion.rotations[k]]));
  for (const bone of rig.all) {
    if (!rig.restLocal.get(bone)?.equals(new Quaternion())) {
      throw new Error("BVH export needs a skeleton whose rest rotations are all zero, like the mannequin's.");
    }
  }
  /** @type {import("three").Bone[]} */
  const order = [];
  const lines = ["HIERARCHY"];
  const cm = (/** @type {number} */ v) => (v * 100).toFixed(4);
  /** @param {import("three").Bone} bone @param {number} depth */
  const write = (bone, depth) => {
    const pad = "  ".repeat(depth);
    const p = /** @type {import("three").Vector3} */ (rig.restPosition.get(bone));
    lines.push(`${pad}${depth === 0 ? "ROOT" : "JOINT"} ${bone.name}`, `${pad}{`);
    lines.push(`${pad}  OFFSET ${cm(p.x)} ${cm(p.y)} ${cm(p.z)}`);
    lines.push(depth === 0 ? `${pad}  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation` : `${pad}  CHANNELS 3 Zrotation Xrotation Yrotation`);
    order.push(bone);
    const children = /** @type {import("three").Bone[]} */ (bone.children.filter((c) => /** @type {import("three").Bone} */ (c).isBone));
    if (children.length) for (const child of children) write(child, depth + 1);
    else lines.push(`${pad}  End Site`, `${pad}  {`, `${pad}    OFFSET 0.0000 ${cm(0.05)} 0.0000`, `${pad}  }`);
    lines.push(`${pad}}`);
  };
  write(hips, 0);
  lines.push("MOTION", `Frames: ${frames}`, `Frame Time: ${(1 / motion.fps).toFixed(6)}`);
  const q = new Quaternion();
  const e = new Euler();
  const deg = 180 / Math.PI;
  for (let i = 0; i < frames; i++) {
    const values = [];
    // The BVH root is the hips, so the root bone's travel is added back to the hips' position.
    const x = motion.hips[i * 3] + (root ? root.positions[i * 3] : 0);
    const y = motion.hips[i * 3 + 1];
    const z = motion.hips[i * 3 + 2] + (root ? root.positions[i * 3 + 2] : 0);
    values.push(cm(x), cm(y), cm(z));
    for (const bone of order) {
      const track = moving.get(bone);
      if (track) q.fromArray(track, i * 4);
      else q.identity();
      e.setFromQuaternion(q, "ZXY");
      values.push((e.z * deg).toFixed(4), (e.x * deg).toFixed(4), (e.y * deg).toFixed(4));
    }
    lines.push(values.join(" "));
  }
  return `${lines.join("\n")}\n`;
}
