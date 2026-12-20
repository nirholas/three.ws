import assert from "node:assert/strict";
import { test } from "node:test";
import { Quaternion, Vector3 } from "three";
// @ts-ignore The motion code is plain JavaScript shared with the page.
import { findContacts, footSlide, jitter, lockFeet, loopMotion, solePoints, trackFeet } from "../../public/motion/cleanup.js";
// @ts-ignore
import { LANDMARK as L, prepareTrack, wholeBodyInFrame } from "../../public/motion/landmarks.js";
// @ts-ignore
import { createMannequin } from "../../public/motion/mannequin.js";
// @ts-ignore
import { applyFrame, retarget } from "../../public/motion/retarget.js";
// @ts-ignore
import { describeRig } from "../../public/motion/rig.js";
// @ts-ignore
import { CaptureError, solveMotion, solveOutputs } from "../../public/motion/solve.js";
// @ts-ignore
import { toBVH } from "../../public/motion/export.js";
import { LEVEL, landmarks, pose, trackFrom } from "./pose-helpers.ts";

// What MediaPipe would report for a world-space pose seen by a pinhole camera at the origin looking down
// -z with the given vertical field of view: image landmarks from 0 to 1, and world landmarks around the
// hips with x right, y down, z away from the camera.
function project(points: Vector3[], vfov: number, aspect: number) {
  const f = 0.5 / Math.tan(((vfov / 2) * Math.PI) / 180);
  const hip = points[L.leftHip].clone().add(points[L.rightHip]).multiplyScalar(0.5);
  return {
    image: points.map((p) => [0.5 + (f * p.x) / -p.z / aspect, 0.5 - (f * p.y) / -p.z, 0, 0.99]),
    world: points.map((p) => [p.x - hip.x, -(p.y - hip.y), -(p.z - hip.z), 0.99]),
  };
}

function captureOf(frames: Vector3[][], fps = 30) {
  return { fps, width: 1280, height: 720, duration: frames.length / fps, frames: frames.map((points, i) => ({ t: i / fps, ...project(points, 40, 16 / 9) })) };
}

test("prepareTrack() finds the hips' distance from the camera from the body's size", () => {
  const body = createMannequin();
  pose(body, {});
  const frames = [3, 3.5, 4, 4.5, 5].flatMap((d) => Array.from({ length: 6 }, () => landmarks(body).map((p) => p.clone().add(new Vector3(0.4, -1.1, -d)))));
  const track = prepareTrack(captureOf(frames), { depth: { minCutoff: 1e6, beta: 0, dCutoff: 1 }, screen: { minCutoff: 1e6, beta: 0, dCutoff: 1 }, joints: { minCutoff: 1e6, beta: 0, dCutoff: 1 } });
  for (const i of [0, 12, 29]) {
    const truth = frames[i][L.leftHip].clone().add(frames[i][L.rightHip]).multiplyScalar(0.5);
    assert.ok(track.root[i].distanceTo(truth) < 0.02, `frame ${i}: ${track.root[i].toArray()} vs ${truth.toArray()}`);
  }
  // World landmarks come out with y up and z toward the camera.
  assert.ok(track.joints[0][L.nose].y > 0.5 && track.joints[0][L.nose].z > 0);
  assert.ok(track.fullBody.every(Boolean));
});

test("frames with no body are counted, and a mostly empty clip fails with a clear message", () => {
  const body = createMannequin();
  pose(body, {});
  const frames = Array.from({ length: 30 }, () => landmarks(body).map((p) => p.clone().add(new Vector3(0, -1, -4))));
  const capture = captureOf(frames);
  capture.frames.forEach((frame, i) => {
    if (i % 5 !== 0) Object.assign(frame, { image: null, world: null });
  });
  assert.throws(() => solveMotion(capture, createMannequin(), {}), (error: Error) => error instanceof CaptureError && /Pose tracking lost the full body in 80% of frames/.test(error.message));
});

// A walk-like motion: the left foot planted while the body drifts, so it slides unless locked.
function slidingMotion() {
  const body = createMannequin();
  const frames: Vector3[][] = [];
  for (let i = 0; i < 40; i++) {
    pose(body, { LeftUpperLeg: [-10, 0, 0], RightUpperLeg: [10, 0, 0], RightLowerLeg: [20, 0, 0] }, new Vector3(0, 0.93, 0));
    frames.push(landmarks(body).map((p) => p.clone().add(new Vector3(i * 0.004, 0, 0))));
  }
  const model = createMannequin();
  const rig = describeRig(model);
  return { motion: retarget(trackFrom(frames), rig, LEVEL), rig, model };
}

test("a side view's hidden far leg still counts as a whole body; a body cut off by the frame doesn't", () => {
  // Every joint clearly visible, in the middle of the picture.
  const body = () => Array.from({ length: 33 }, (_, j) => [0.4 + (j % 2) * 0.05, 0.1 + j * 0.025, 0, 0.99]);
  assert.ok(wholeBodyInFrame(body()));
  // Side view: the far knee and ankle are behind the near leg, placed by the model with low visibility.
  const side = body();
  side[L.rightKnee][3] = 0.1;
  side[L.rightAnkle][3] = 0.15;
  assert.ok(wholeBodyInFrame(side), "one leg hidden behind the other");
  // Both ankles hidden is not a side view, it's a body whose feet can't be seen.
  const noFeet = body();
  noFeet[L.leftAnkle][3] = 0.2;
  noFeet[L.rightAnkle][3] = 0.2;
  assert.ok(!wholeBodyInFrame(noFeet), "neither ankle visible");
  // Feet below the bottom of the picture.
  const cropped = body();
  cropped[L.leftAnkle][1] = 1.1;
  assert.ok(!wholeBodyInFrame(cropped), "an ankle outside the frame");
  const noHead = body();
  noHead[L.nose][1] = -0.1;
  assert.ok(!wholeBodyInFrame(noHead), "the head above the frame");
  // When the model reports presence, a joint it says isn't in the picture doesn't count.
  const absent = body().map((p) => [...p, 0.99]);
  absent[L.leftKnee][4] = 0.1;
  assert.ok(!wholeBodyInFrame(absent), "a knee the model says isn't present");
});

test("a long stretch with nobody in view doesn't pull the frames beside it toward zero", () => {
  const body = createMannequin();
  pose(body, {});
  const frames = Array.from({ length: 60 }, () => landmarks(body).map((p) => p.clone().add(new Vector3(0, -1, -4))));
  const capture = captureOf(frames, 24);
  // Half a second with no pose, longer than the gaps that get filled.
  for (let i = 20; i < 32; i++) Object.assign(capture.frames[i], { image: null, world: null });
  const track = prepareTrack(capture);
  const nose = (i: number) => track.joints[i][L.nose].y;
  for (const i of [19, 32, 33]) assert.ok(Math.abs(nose(i) - nose(0)) < 0.005, `frame ${i}: nose at ${nose(i)} vs ${nose(0)}`);
  assert.equal(track.valid.filter((v: boolean) => !v).length, 12, "the empty frames stay invalid");
});

test("a planted foot is detected, and foot locking stops it sliding", () => {
  const { motion, rig, model } = slidingMotion();
  const feet = trackFeet(motion, rig, solePoints(rig, model));
  const contacts = findContacts(feet, motion.fps);
  assert.ok(contacts.left.filter(Boolean).length > 30, "the left foot is planted");
  const before = footSlide(feet, contacts).cmPerFrame;
  assert.ok(before > 0.3, `it slides ${before} cm a frame before`);
  const result = lockFeet(motion, rig, model);
  assert.ok(result.after.cmPerFrame < 0.05, `and ${result.after.cmPerFrame} cm a frame after`);
  // Bones still only rotate.
  for (const b of rig.all) if (b !== rig.bones.hips) assert.ok(b.position.distanceTo(rig.restPosition.get(b)) < 1e-9);
});

// A jump straight up: a second standing, 0.6 s in the air peaking 0.3 m up, a second standing.
function jumpingMotion() {
  const body = createMannequin();
  pose(body, {}, new Vector3(0, 0.93, 0));
  const standing = landmarks(body);
  const fps = 24;
  const flight = 0.6 * fps;
  const rise = (i: number) => (i < fps || i >= fps + flight ? 0 : 0.3 * Math.sin((Math.PI * (i - fps)) / flight));
  const frames = Array.from({ length: 2 * fps + flight }, (_, i) => standing.map((p) => p.clone().add(new Vector3(0, rise(i), 0))));
  const model = createMannequin();
  const rig = describeRig(model);
  return { motion: retarget(trackFrom(frames, fps), rig, LEVEL), rig, model, rise };
}

test("foot locking keeps a jump in the air: the hips' height between plants isn't pulled toward the floor", () => {
  const { motion, rig, model, rise } = jumpingMotion();
  const hipsY = (i: number) => motion.hips[i * 3 + 1];
  const before = Array.from({ length: motion.n }, (_, i) => hipsY(i));
  lockFeet(motion, rig, model);
  const after = Array.from({ length: motion.n }, (_, i) => hipsY(i));
  // Measured against standing, before and after, so the floor's level doesn't matter.
  const peak = (ys: number[]) => Math.max(...ys) - ys[5];
  assert.ok(Math.abs(peak(before) - 0.3) < 0.02, `the input jumps ${peak(before)} m`);
  // The correction between plants used to be a cubic eased from the plants' last per-frame slopes; over a
  // flight that overshot and pulled the hips down (live: a 0.22 m jump came out at 0.03 m).
  assert.ok(peak(after) > 0.25, `the jump keeps ${peak(after).toFixed(3)} m of its 0.3 m`);
  for (let i = 0; i < motion.n; i++) {
    const lift = after[i] - after[5];
    assert.ok(lift > rise(i) - 0.06, `frame ${i}: hips ${lift.toFixed(3)} m up while the body is ${rise(i).toFixed(3)} m up`);
  }
});

test("the feet's sole points come from the rest pose, whatever pose retargeting left the bones in", () => {
  const model = createMannequin();
  const rig = describeRig(model);
  const atRest = solePoints(rig, model);
  // Retargeting leaves the bones in the last frame's pose: here the body turned 90° with a knee bent.
  pose(model, { Hips: [0, 90, 0], LeftUpperLeg: [-40, 0, 0], LeftLowerLeg: [70, 0, 0], RightFoot: [30, 0, 0] });
  const afterPose = solePoints(rig, model);
  for (const side of ["left", "right"] as const) {
    for (const point of ["heel", "toe"] as const) {
      const d = atRest[side][point].distanceTo(afterPose[side][point]);
      assert.ok(d < 1e-6, `${side} ${point} moved ${d} m`);
    }
  }
  assert.ok(Math.abs(atRest.floor - afterPose.floor) < 1e-6, "same floor");
});

test("loopMotion() cuts a repeating move so its last frame runs into its first", () => {
  const body = createMannequin();
  const frames: Vector3[][] = [];
  for (let i = 0; i < 90; i++) {
    const a = Math.sin((i / 30) * 2 * Math.PI) * 60;
    pose(body, { LeftUpperArm: [0, 0, a], RightUpperArm: [0, 0, -a] });
    frames.push(landmarks(body));
  }
  const model = createMannequin();
  const rig = describeRig(model);
  const motion = retarget(trackFrom(frames), rig, LEVEL);
  const looped = loopMotion(motion, rig);
  assert.equal((looped.to - looped.from) % 30, 0, `a whole number of cycles: ${looped.from} to ${looped.to}`);
  const k = motion.bones.indexOf(rig.bones.leftUpperArm);
  const track = looped.motion.rotations[k];
  const frame = (i: number) => new Quaternion().fromArray(track, i * 4);
  const n = looped.motion.n;
  assert.equal(n, looped.to - looped.from + 1, "the clip ends on its first frame again");
  // The last frame is the first one, so a player that wraps at the clip's duration doesn't jump.
  assert.ok(frame(n - 1).angleTo(frame(0)) < 2e-3, `last frame is the first: ${frame(n - 1).angleTo(frame(0))}`);
  // And the motion keeps its speed into the seam: each of the last frames moves about as far as the
  // same frames of the source motion did, instead of slowing to a stop.
  const source = motion.rotations[k];
  const sourceFrame = (i: number) => new Quaternion().fromArray(source, i * 4);
  for (let i = n - 6; i < n - 1; i++) {
    const step = frame(i).angleTo(frame(i + 1));
    const expected = sourceFrame(looped.from + i).angleTo(sourceFrame(looped.from + i + 1));
    assert.ok(Math.abs(step - expected) <= expected * 0.35 + 1e-3, `frame ${i}: step ${step.toFixed(4)} vs ${expected.toFixed(4)}`);
  }
});

test("loopMotion() keeps the speed at the seam when the best loop isn't exact", () => {
  // A swing whose amplitude grows, so no two cycles match and the blend has a real gap to close.
  const body = createMannequin();
  const frames: Vector3[][] = [];
  for (let i = 0; i < 90; i++) {
    const a = Math.sin((i / 30) * 2 * Math.PI) * (40 + i * 0.3);
    pose(body, { LeftUpperArm: [0, 0, a], RightUpperArm: [0, 0, -a] });
    frames.push(landmarks(body));
  }
  const model = createMannequin();
  const rig = describeRig(model);
  const motion = retarget(trackFrom(frames), rig, LEVEL);
  const looped = loopMotion(motion, rig);
  const k = motion.bones.indexOf(rig.bones.leftUpperArm);
  const frame = (i: number) => new Quaternion().fromArray(looped.motion.rotations[k], i * 4);
  const n = looped.motion.n;
  assert.ok(frame(n - 1).angleTo(frame(0)) < 2e-3, `lands on the first frame: ${frame(n - 1).angleTo(frame(0))}`);
  const steps = Array.from({ length: n - 1 }, (_, i) => frame(i).angleTo(frame(i + 1)));
  const typical = steps.slice().sort((a, b) => a - b)[Math.floor(steps.length / 2)];
  const lastSteps = steps.slice(-4);
  // No frame near the seam stands still or jumps.
  for (const step of lastSteps) assert.ok(step > typical * 0.2 && step < typical * 3, `seam step ${step.toFixed(4)} vs typical ${typical.toFixed(4)}`);
});

test("jitter() measures turning speed and frame-to-frame noise separately", () => {
  const n = 60;
  const smooth = new Float32Array(n * 4);
  const shaky = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (i / 30) * Math.PI).toArray(smooth, i * 4);
    new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (i % 2) * 0.05).toArray(shaky, i * 4);
  }
  const a = jitter({ fps: 30, n, rotations: [smooth] });
  assert.ok(Math.abs(a.degPerSecond - 180) < 1, `${a.degPerSecond}`);
  assert.ok(a.noiseDegPerSecond < 0.5);
  const b = jitter({ fps: 30, n, rotations: [shaky] });
  assert.ok(b.noiseDegPerSecond > 40, `${b.noiseDegPerSecond}`);
});

test("solveMotion() runs the whole motion step and reports its numbers", () => {
  const body = createMannequin();
  const frames: Vector3[][] = [];
  for (let i = 0; i < 60; i++) {
    pose(body, { LeftUpperArm: [0, 0, Math.sin(i / 10) * 50], LeftLowerArm: [0, -40, 0] });
    frames.push(landmarks(body).map((p) => p.clone().add(new Vector3(0, -1.1, -4))));
  }
  const model = createMannequin();
  const solved = solveMotion(captureOf(frames), model, { loop: false });
  assert.equal(solved.motion.n, 60);
  assert.equal(solved.report.fullBody, 1);
  assert.ok(solved.report.noiseDegPerSecond < 5, `noise ${solved.report.noiseDegPerSecond}`);
  applyFrame(solved.motion, solved.rig, 30);
  assert.ok(solved.rig.bones.hips.getWorldPosition(new Vector3()).y > 0.8, "hips above the floor");
});

test("a clip too short to loop is left as it is, reported as not looped, and a second character can follow", () => {
  const body = createMannequin();
  const frames: Vector3[][] = [];
  for (let i = 0; i < 20; i++) {
    pose(body, { LeftUpperArm: [0, 0, Math.sin(i / 4) * 40] });
    frames.push(landmarks(body).map((p) => p.clone().add(new Vector3(0, -1.1, -4))));
  }
  const first = solveMotion(captureOf(frames), createMannequin(), { loop: true });
  assert.equal(first.report.loop, null);
  assert.equal(first.motion.n, 20);
  // What the page does next for a custom character or in-place travel: pass the first loop window on.
  const second = solveMotion(captureOf(frames), createMannequin(), { loop: true, loopWindow: first.report.loop, rootMotion: "in-place" });
  assert.equal(second.motion.n, 20);
});

// A person stepping across the picture: 1.2 m to the right over 2 s, starting left of center.
function crossing() {
  const body = createMannequin();
  const frames: Vector3[][] = [];
  for (let i = 0; i < 60; i++) {
    const swing = Math.sin(i / 4) * 25;
    pose(body, { LeftUpperLeg: [-swing, 0, 0], RightUpperLeg: [swing, 0, 0], LeftUpperArm: [0, 0, 70], RightUpperArm: [0, 0, -70] });
    frames.push(landmarks(body).map((p) => p.clone().add(new Vector3(-0.6 + i * 0.02, -1.1, -4.5))));
  }
  return captureOf(frames);
}

// The Hips position channels of a BVH, in centimeters.
function hipsPositions(bvh: string): number[][] {
  return bvh.split("MOTION\n")[1].trim().split("\n").slice(2).map((line) => line.trim().split(/\s+/).slice(0, 3).map(Number));
}

test("the BVH follows the Travel setting: in place it stays centered, with root motion it travels", () => {
  const capture = crossing();
  const inPlace = solveOutputs(capture, createMannequin(), { loop: false, rootMotion: "in-place" });
  // The judged motion always keeps the travel, so it lines up with the video.
  assert.notEqual(inPlace.bvh, inPlace.judged);
  assert.equal(inPlace.exported, inPlace.bvh, "with no character of the user's, the GLB and BVH share one solve");
  const still = hipsPositions(toBVH(inPlace.bvh.motion, inPlace.bvh.rig, inPlace.bvh.root));
  const xs = still.map((p) => p[0]);
  const zs = still.map((p) => p[2]);
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  // Was: the Hips X channel travelled 47 to 66 cm in place, starting where the person stood.
  assert.ok(Math.max(...xs) - Math.min(...xs) < 10, `in place, the hips move ${(Math.max(...xs) - Math.min(...xs)).toFixed(1)} cm across`);
  assert.ok(Math.abs(mean(xs)) < 5 && Math.abs(mean(zs)) < 5, `in place, the hips are centered: x ${mean(xs).toFixed(1)} cm, z ${mean(zs).toFixed(1)} cm`);

  const travelling = solveOutputs(capture, createMannequin(), { loop: false, rootMotion: "root" });
  assert.equal(travelling.bvh, travelling.judged);
  const moved = hipsPositions(toBVH(travelling.bvh.motion, travelling.bvh.rig, travelling.bvh.root)).map((p) => p[0]);
  assert.ok(moved.at(-1)! - moved[0] > 80, `with root motion, the hips travel ${(moved.at(-1)! - moved[0]).toFixed(1)} cm`);
});

test("in place on the user's own character, the GLB's hips stay centered over the rest position", () => {
  const capture = crossing();
  const character = createMannequin();
  const { exported, bvh } = solveOutputs(capture, createMannequin(), { loop: false, rootMotion: "in-place", character: { model: character } });
  assert.notEqual(exported, bvh);
  assert.equal(exported.root, null, "no root track in place");
  const xs = Array.from({ length: exported.motion.n }, (_, i) => exported.motion.hips[i * 3]);
  const zs = Array.from({ length: exported.motion.n }, (_, i) => exported.motion.hips[i * 3 + 2]);
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  // Was: in-place output sat 0.22 m to one side on a Mixamo character, where the person started.
  assert.ok(Math.abs(mean(xs)) < 0.05 && Math.abs(mean(zs)) < 0.05, `hips at x ${mean(xs).toFixed(3)} m, z ${mean(zs).toFixed(3)} m`);
  assert.ok(Math.max(...xs) - Math.min(...xs) < 0.1);
});
