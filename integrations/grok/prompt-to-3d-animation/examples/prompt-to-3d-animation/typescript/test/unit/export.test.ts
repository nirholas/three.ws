import assert from "node:assert/strict";
import { test } from "node:test";
import { AnimationMixer, Quaternion, type Object3D, type Bone } from "three";
import { BVHLoader } from "three/addons/loaders/BVHLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
// @ts-ignore The motion code is plain JavaScript shared with the page.
import { clipName, toBVH, toClip, toGLB } from "../../public/motion/export.js";
// @ts-ignore
import { createMannequin } from "../../public/motion/mannequin.js";
// @ts-ignore
import { retarget } from "../../public/motion/retarget.js";
// @ts-ignore
import { describeRig, resetPose } from "../../public/motion/rig.js";
import { LEVEL, landmarks, pose, trackFrom } from "./pose-helpers.ts";

// GLTFExporter reads blobs with FileReader, which Node doesn't have. This is the part of it the exporter uses.
class NodeFileReader {
  result: ArrayBuffer | string | null = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(blob: Blob) {
    void blob.arrayBuffer().then((buffer) => {
      this.result = buffer;
      this.onloadend?.();
    });
  }
  readAsDataURL(blob: Blob) {
    void blob.arrayBuffer().then((buffer) => {
      this.result = `data:${blob.type || "application/octet-stream"};base64,${Buffer.from(buffer).toString("base64")}`;
      this.onloadend?.();
    });
  }
}
(globalThis as { FileReader?: unknown }).FileReader ??= NodeFileReader;

function waving() {
  const body = createMannequin();
  const frames = [];
  for (let i = 0; i < 24; i++) {
    pose(body, { LeftUpperArm: [0, 0, 30 + Math.sin(i / 3) * 40], LeftLowerArm: [0, -60, 0], RightUpperLeg: [-20, 0, 0], RightLowerLeg: [30, 0, 0] });
    frames.push(landmarks(body));
  }
  const model = createMannequin();
  const rig = describeRig(model);
  const motion = retarget(trackFrom(frames, 24), rig, LEVEL);
  resetPose(rig);
  return { model, rig, motion };
}

test("clip names keep letters, digits, spaces, and dashes", () => {
  assert.equal(clipName("Jab-cross!"), "Jab-cross");
  assert.equal(clipName("<script>"), "script");
  assert.equal(clipName("???"), "Move");
});

test("the GLB re-imports with the same tracks, duration, and values", async () => {
  const { model, rig, motion } = waving();
  const clip = toClip(motion, rig, null, "Wave");
  const glb = await toGLB(model, clip);
  assert.equal(new DataView(glb).getUint32(0, true), 0x46546c67, "starts with glTF");
  const gltf = await new GLTFLoader().parseAsync(glb, "");
  assert.equal(gltf.animations.length, 1);
  const back = gltf.animations[0];
  assert.equal(back.name, "Wave");
  assert.ok(Math.abs(back.duration - clip.duration) < 1e-4, `${back.duration} vs ${clip.duration}`);
  assert.equal(back.tracks.length, clip.tracks.length);
  for (const track of clip.tracks) {
    const same = back.tracks.find((t) => t.name === track.name);
    assert.ok(same, `track ${track.name} is in the GLB`);
    assert.equal(same.times.length, track.times.length);
    for (let i = 0; i < track.values.length; i++) assert.ok(Math.abs(same.values[i] - track.values[i]) < 1e-5, `${track.name}[${i}]`);
  }
  // And it plays: the left arm in the re-imported model turns the way the motion says at frame 12.
  const imported = gltf.scene;
  const mixer = new AnimationMixer(imported);
  mixer.clipAction(back).play();
  mixer.setTime(12 / 24);
  const arm = imported.getObjectByName("LeftUpperArm") as Bone;
  const k = motion.bones.indexOf(rig.bones.leftUpperArm);
  assert.ok(arm.quaternion.angleTo(new Quaternion().fromArray(motion.rotations[k], 12 * 4)) < 1e-4);
  void (imported as Object3D);
});

test("the BVH has the mannequin's skeleton, and its frames turn the joints the same way", () => {
  const { rig, motion } = waving();
  const text = toBVH(motion, rig, null);
  assert.match(text, /^HIERARCHY\nROOT Hips\n/);
  assert.match(text, new RegExp(`Frames: ${motion.n}\nFrame Time: ${(1 / 24).toFixed(6)}`));
  // A looped motion ends on its first frame again, which the BVH leaves out.
  assert.match(toBVH(motion, rig, null, { looped: true }), new RegExp(`Frames: ${motion.n - 1}\n`));
  const bvh = new BVHLoader().parse(text);
  const names = bvh.skeleton.bones.map((b) => b.name);
  for (const name of ["Hips", "Spine", "Chest", "Neck", "Head", "LeftUpperArm", "LeftLowerArm", "LeftHand", "RightUpperLeg", "RightFoot", "LeftToes"]) assert.ok(names.includes(name), name);
  const track = bvh.clip.tracks.find((t) => t.name === "LeftUpperArm.quaternion");
  assert.ok(track);
  const k = motion.bones.indexOf(rig.bones.leftUpperArm);
  for (const i of [0, 7, 23]) {
    const a = new Quaternion().fromArray(track.values, i * 4);
    const b = new Quaternion().fromArray(motion.rotations[k], i * 4);
    assert.ok(a.angleTo(b) < 1e-3, `frame ${i}: ${a.angleTo(b)}`);
  }
  // Offsets are in centimeters.
  assert.match(text, /JOINT LeftLowerArm\n\s+\{\n\s+OFFSET 28\.0000 0\.0000 0\.0000/);
});

test("BVH export refuses a skeleton whose rest rotations aren't zero", () => {
  const { model, motion } = waving();
  const rig = describeRig(model);
  rig.restLocal.set(rig.bones.leftUpperArm, new Quaternion(0, 0, 0.7071068, 0.7071068));
  assert.throws(() => toBVH(motion, rig, null), /rest rotations/);
});
