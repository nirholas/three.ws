// Puts the captured motion on a rigged character as bone rotations.
//
// Each bone gets a full orientation, not just a direction: a primary axis along the bone (shoulder to
// elbow, say) and a secondary one that fixes how it's twisted (the plane the elbow bends in). The same
// two axes are measured on the character in its rest pose, and the rotation that takes the rest frame
// to the captured frame is applied to the bone. Bones only rotate, so the character keeps its own
// proportions and nothing stretches, whatever its size or rest pose.
import { Matrix4, Quaternion, Vector3 } from "three";
import { LANDMARK as L } from "./landmarks.js";

/**
 * @typedef {import("./rig.js").Rig} Rig
 * @typedef {import("./rig.js").BoneName} BoneName
 * @typedef {import("./landmarks.js").Track} Track
 * @typedef {{ rotation: Quaternion, offset: Vector3 }} Stage
 *   Takes camera space to the stage, where the floor is y = 0: p' = rotation × p + offset.
 * @typedef {{
 *   fps: number, n: number,
 *   bones: import("three").Bone[],
 *   rotations: Float32Array[],
 *   hips: Float32Array,
 *   scale: number,
 * }} Motion
 *   bones: the bones that move. rotations[i]: bone i's local quaternion in every frame, x y z w.
 *   hips: the hip bone's local position in every frame. scale: character leg length over the performer's.
 */

const UP = new Vector3(0, 1, 0);
const DEG = Math.PI / 180;
/** Below this bend a limb is treated as straight, and its twist carries over from the frame before. */
const STRAIGHT = Math.sin(12 * DEG);
const BENT = Math.sin(35 * DEG);
/** The nose sits a little below the ears, so the line from the ears to the nose points down this much. */
const NOSE_DROP = 14 * DEG;
/** How far a hand may turn away from its forearm. The hand landmarks are coarse, so more is noise. */
const HAND_LIMIT = 70 * DEG;
/** How much of the pelvis's tilt follows the torso rather than the thighs. */
const PELVIS_TORSO = 0.65;

/**
 * A rotation whose x axis is `primary` and whose xy plane contains `secondary`.
 * @param {Vector3} primary
 * @param {Vector3} secondary
 */
export function basis(primary, secondary) {
  const x = primary.clone().normalize();
  const z = new Vector3().crossVectors(x, secondary);
  if (z.lengthSq() < 1e-10) z.crossVectors(x, Math.abs(x.y) < 0.9 ? UP : new Vector3(1, 0, 0));
  z.normalize();
  const y = new Vector3().crossVectors(z, x);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
}

/**
 * The rotation that takes the rest frame (restPrimary, restSecondary) to the target frame.
 * @param {Vector3} primary @param {Vector3} secondary @param {Vector3} restPrimary @param {Vector3} restSecondary
 */
export function delta(primary, secondary, restPrimary, restSecondary) {
  return basis(primary, secondary).multiply(basis(restPrimary, restSecondary).invert());
}

/** @param {number} a @param {number} b @param {number} x */
function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * The axis a two-bone limb bends around (the elbow's or the knee's), from the two bones' directions.
 * When the limb is nearly straight the bend can't be seen, so the axis eases over to the one from the
 * frame before, or to `fallback` in the first frame, which keeps the twist from flipping.
 * @param {Vector3} upper @param {Vector3} lower @param {Vector3 | null} previous @param {Vector3} fallback
 */
export function bendAxis(upper, lower, previous, fallback) {
  const cross = new Vector3().crossVectors(upper, lower);
  const sin = cross.length() / (upper.length() * lower.length() || 1);
  const u = upper.clone().normalize();
  const carry = (previous ?? fallback).clone();
  carry.sub(u.clone().multiplyScalar(carry.dot(u)));
  if (carry.lengthSq() < 1e-8) carry.copy(fallback).sub(u.clone().multiplyScalar(fallback.dot(u)));
  carry.normalize();
  const w = smoothstep(STRAIGHT, BENT, sin);
  if (w === 0 || cross.lengthSq() < 1e-12) return carry;
  return cross.normalize().multiplyScalar(w).add(carry.multiplyScalar(1 - w)).normalize();
}

/**
 * Works out the floor and returns the transform from camera space to the stage. The floor is the plane
 * through the points where the feet rest: heel and toe positions in frames where the foot is still.
 * When the feet cover too little of the floor to show its slope, the floor is level with the camera.
 * @param {Track} track
 * @returns {Stage}
 */
export function findStage(track) {
  /** @type {Vector3[]} */
  const points = [];
  const feet = [L.leftHeel, L.leftToe, L.rightHeel, L.rightToe];
  for (let i = 1; i < track.n; i++) {
    if (!track.valid[i] || !track.valid[i - 1]) continue;
    for (const j of feet) {
      const p = track.joints[i][j].clone().add(track.root[i]);
      const q = track.joints[i - 1][j].clone().add(track.root[i - 1]);
      if (p.distanceTo(q) * track.fps < 0.4) points.push(p);
    }
  }
  const rotation = new Quaternion();
  if (points.length >= 8) {
    // Keep the lowest half of the still foot points: feet also pause in the air.
    const heights = points.map((p) => p.y).sort((a, b) => a - b);
    const cut = heights[Math.floor(heights.length / 2)];
    const low = points.filter((p) => p.y <= cut);
    const plane = fitPlane(low);
    // Only trust the slope when the points spread at least 30 cm across and in depth, and the floor
    // tilts less than 30 degrees, which a camera on a tripod or a video model's camera won't exceed.
    if (plane && plane.spread[0] > 0.3 && plane.spread[1] > 0.3 && plane.normal.angleTo(UP) < 30 * DEG) {
      rotation.setFromUnitVectors(plane.normal, UP);
    }
  }
  // Floor height: the foot points' low end once the stage is level. Then the hips start above the origin.
  const turned = points.map((p) => p.clone().applyQuaternion(rotation).y).sort((a, b) => a - b);
  const all = track.joints.flatMap((pose, i) => (track.valid[i] ? feet.map((j) => pose[j].clone().add(track.root[i]).applyQuaternion(rotation).y) : []));
  all.sort((a, b) => a - b);
  const floor = turned.length >= 8 ? turned[Math.floor(turned.length * 0.1)] : all.length ? all[Math.floor(all.length * 0.02)] : 0;
  const first = Math.max(0, track.valid.indexOf(true));
  const start = track.root[first].clone().applyQuaternion(rotation);
  return { rotation, offset: new Vector3(-start.x, -floor, -start.z) };
}

/**
 * Least-squares plane through points, from the eigenvectors of their covariance. Returns the normal
 * (pointing up) and how far the points spread along the plane's two axes (two standard deviations).
 * @param {Vector3[]} points
 */
export function fitPlane(points) {
  if (points.length < 3) return undefined;
  const c = points.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(points.length);
  const m = [0, 0, 0, 0, 0, 0]; // xx xy xz yy yz zz
  for (const p of points) {
    const x = p.x - c.x;
    const y = p.y - c.y;
    const z = p.z - c.z;
    m[0] += x * x;
    m[1] += x * y;
    m[2] += x * z;
    m[3] += y * y;
    m[4] += y * z;
    m[5] += z * z;
  }
  const { values, vectors } = symmetricEigen3(m.map((v) => v / points.length));
  // The smallest eigenvalue's vector is the normal.
  const order = [0, 1, 2].sort((a, b) => values[a] - values[b]);
  const normal = vectors[order[0]].clone().normalize();
  if (normal.y < 0) normal.negate();
  return { normal, center: c, spread: [2 * Math.sqrt(Math.max(0, values[order[2]])), 2 * Math.sqrt(Math.max(0, values[order[1]]))] };
}

/**
 * Eigen decomposition of a symmetric 3×3 matrix by Jacobi rotations.
 * @param {number[]} m  xx xy xz yy yz zz
 */
function symmetricEigen3(m) {
  const a = [
    [m[0], m[1], m[2]],
    [m[1], m[3], m[4]],
    [m[2], m[4], m[5]],
  ];
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let sweep = 0; sweep < 32; sweep++) {
    const off = a[0][1] ** 2 + a[0][2] ** 2 + a[1][2] ** 2;
    if (off < 1e-18) break;
    for (const [p, q] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ]) {
      if (Math.abs(a[p][q]) < 1e-20) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const cos = 1 / Math.sqrt(t * t + 1);
      const sin = t * cos;
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p];
        const akq = a[k][q];
        a[k][p] = cos * akp - sin * akq;
        a[k][q] = sin * akp + cos * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k];
        const aqk = a[q][k];
        a[p][k] = cos * apk - sin * aqk;
        a[q][k] = sin * apk + cos * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p];
        const vkq = v[k][q];
        v[k][p] = cos * vkp - sin * vkq;
        v[k][q] = sin * vkp + cos * vkq;
      }
    }
  }
  return {
    values: [a[0][0], a[1][1], a[2][2]],
    vectors: [0, 1, 2].map((k) => new Vector3(v[0][k], v[1][k], v[2][k])),
  };
}

/**
 * Solves the character's pose in every frame of the track.
 * @param {Track} track
 * @param {Rig} rig
 * @param {Stage} stage
 * @returns {Motion}
 */
export function retarget(track, rig, stage) {
  const b = rig.bones;
  /** @param {import("three").Bone | undefined} bone */
  const restAt = (bone) => /** @type {Vector3} */ (rig.restWorldPosition.get(/** @type {import("three").Bone} */ (bone))).clone();
  /** @param {Vector3} a @param {Vector3} c */
  const mid = (a, c) => a.clone().add(c).multiplyScalar(0.5);

  // The rest frames, measured on the character once.
  const restHipJoints = mid(restAt(b.leftUpperLeg), restAt(b.rightUpperLeg));
  const restShoulderJoints = mid(restAt(b.leftUpperArm), restAt(b.rightUpperArm));
  const restPelvisLateral = restAt(b.leftUpperLeg).sub(restAt(b.rightUpperLeg));
  const restShoulderLateral = restAt(b.leftUpperArm).sub(restAt(b.rightUpperArm));
  const restTorsoUp = restShoulderJoints.clone().sub(restHipJoints);
  const restHipsOffset = restAt(b.hips).sub(restHipJoints);
  /** @param {"left" | "right"} side */
  const restLimb = (side) => {
    const arm = restAt(b[`${side}LowerArm`]).sub(restAt(b[`${side}UpperArm`]));
    const fore = (b[`${side}Hand`] ? restAt(b[`${side}Hand`]) : restAt(b[`${side}LowerArm`]).add(arm)).sub(restAt(b[`${side}LowerArm`]));
    const thigh = restAt(b[`${side}LowerLeg`]).sub(restAt(b[`${side}UpperLeg`]));
    const shin = restAt(b[`${side}Foot`]).sub(restAt(b[`${side}LowerLeg`]));
    // MediaPipe's toe point is the tip of the toes, on the floor. The rig's nearest joint is the ball of
    // the foot, so the rest direction aims past it, at floor level, half a toe-bone length further on.
    const ankle = restAt(b[`${side}Foot`]);
    const ball = b[`${side}Toes`] ? restAt(b[`${side}Toes`]) : ankle.clone().addScaledVector(rig.forward, 0.12);
    const tip = ball.clone().addScaledVector(rig.up, rig.floor - ball.dot(rig.up)).addScaledVector(rig.forward, 0.5 * ball.distanceTo(ankle));
    const toes = tip.sub(ankle);
    return {
      arm,
      fore,
      armAxis: perpendicular(arm, rig.forward, rig.up),
      thigh,
      shin,
      legAxis: perpendicular(thigh, rig.forward.clone().negate(), rig.up),
      toes,
      shinUp: restAt(b[`${side}LowerLeg`]).sub(restAt(b[`${side}Foot`])),
    };
  };
  const rest = { left: restLimb("left"), right: restLimb("right") };

  // Scale for the hips' travel: the character's legs over the performer's.
  let legSum = 0;
  let legCount = 0;
  for (let i = 0; i < track.n; i++) {
    if (!track.valid[i]) continue;
    const p = track.joints[i];
    for (const [h, k, a] of [
      [L.leftHip, L.leftKnee, L.leftAnkle],
      [L.rightHip, L.rightKnee, L.rightAnkle],
    ]) {
      legSum += p[h].distanceTo(p[k]) + p[k].distanceTo(p[a]);
      legCount++;
    }
  }
  const scale = legCount ? rig.legLength / (legSum / legCount) : 1;

  /** @type {import("three").Bone[]} */
  const driven = [b.hips, ...rig.spine];
  for (const name of /** @type {BoneName[]} */ (["neck", "head", "leftUpperArm", "leftLowerArm", "leftHand", "rightUpperArm", "rightLowerArm", "rightHand", "leftUpperLeg", "leftLowerLeg", "leftFoot", "rightUpperLeg", "rightLowerLeg", "rightFoot"])) {
    const bone = b[name];
    if (bone && !driven.includes(bone)) driven.push(bone);
  }
  const rotations = driven.map(() => new Float32Array(track.n * 4));
  const hips = new Float32Array(track.n * 3);

  /** @type {Record<string, Vector3 | null>} */
  const axes = { leftArm: null, rightArm: null, leftLeg: null, rightLeg: null };
  /** @type {Map<import("three").Bone, Quaternion> | null} */
  let last = null;
  let lastHips = /** @type {Vector3 | null} */ (null);
  const parentWorld = new Quaternion();
  const scratch = new Quaternion();

  for (let i = 0; i < track.n; i++) {
    /** @type {Map<import("three").Bone, Quaternion>} */
    const world = new Map();
    let hipsPosition;
    if (track.valid[i]) {
      const P = track.joints[i].map((p) => p.clone().applyQuaternion(stage.rotation));
      const hipJoints = mid(P[L.leftHip], P[L.rightHip]);
      const shoulders = mid(P[L.leftShoulder], P[L.rightShoulder]);
      const torsoUp = shoulders.clone().sub(hipJoints);
      const pelvisLateral = P[L.leftHip].clone().sub(P[L.rightHip]);
      const shoulderLateral = P[L.leftShoulder].clone().sub(P[L.rightShoulder]);
      const thighsDown = mid(P[L.leftKnee], P[L.rightKnee]).sub(hipJoints).normalize();
      const pelvisUp = torsoUp.clone().normalize().multiplyScalar(PELVIS_TORSO).addScaledVector(thighsDown, -(1 - PELVIS_TORSO));
      const torsoForward = new Vector3().crossVectors(shoulderLateral, torsoUp).normalize();
      const pelvisForward = new Vector3().crossVectors(pelvisLateral, pelvisUp).normalize();

      const pelvis = delta(pelvisLateral, pelvisUp, restPelvisLateral, restTorsoUp);
      const chest = delta(shoulderLateral, torsoUp, restShoulderLateral, restTorsoUp);
      world.set(b.hips, pelvis.clone().multiply(/** @type {Quaternion} */ (rig.restWorld.get(b.hips))));
      rig.spine.forEach((bone, k) => {
        const d = pelvis.clone().slerp(chest, (k + 1) / rig.spine.length);
        world.set(bone, d.multiply(/** @type {Quaternion} */ (rig.restWorld.get(bone))));
      });

      // The head: across from ear to ear, and forward from the ears to the nose, raised by NOSE_DROP.
      if (b.head) {
        const ears = mid(P[L.leftEar], P[L.rightEar]);
        const across = P[L.leftEar].clone().sub(P[L.rightEar]);
        const face = P[L.nose].clone().sub(ears);
        const lift = new Vector3().crossVectors(face, across).normalize();
        face.sub(across.clone().normalize().multiplyScalar(face.dot(across.clone().normalize()))).normalize();
        face.addScaledVector(lift, Math.tan(NOSE_DROP)).normalize();
        const head = delta(across, face, rig.left, rig.forward);
        // The neck takes half of the turn between the chest and the head.
        if (b.neck) world.set(b.neck, chest.clone().slerp(head, 0.5).multiply(/** @type {Quaternion} */ (rig.restWorld.get(b.neck))));
        world.set(b.head, head.multiply(/** @type {Quaternion} */ (rig.restWorld.get(b.head))));
      }

      for (const side of /** @type {const} */ (["left", "right"])) {
        const s = side === "left";
        const r = rest[side];
        // Arm: shoulder to elbow, elbow to wrist, bending around the elbow's axis.
        const shoulder = P[s ? L.leftShoulder : L.rightShoulder];
        const elbow = P[s ? L.leftElbow : L.rightElbow];
        const wrist = P[s ? L.leftWrist : L.rightWrist];
        const arm = elbow.clone().sub(shoulder);
        const fore = wrist.clone().sub(elbow);
        const armAxis = bendAxis(arm, fore, axes[`${side}Arm`], perpendicular(arm, torsoForward, torsoUp));
        axes[`${side}Arm`] = armAxis;
        const upperArm = delta(arm, armAxis, r.arm, r.armAxis);
        const lowerArm = delta(fore, armAxis, r.fore, r.armAxis);
        world.set(/** @type {any} */ (b[`${side}UpperArm`]), upperArm.multiply(/** @type {Quaternion} */ (rig.restWorld.get(/** @type {any} */ (b[`${side}UpperArm`])))));
        world.set(/** @type {any} */ (b[`${side}LowerArm`]), lowerArm.clone().multiply(/** @type {Quaternion} */ (rig.restWorld.get(/** @type {any} */ (b[`${side}LowerArm`])))));
        const hand = b[`${side}Hand`];
        if (hand) {
          // Hand: from the wrist to between the index and little finger knuckles, with the index side
          // toward the front in the rest pose. Turning past HAND_LIMIT from the forearm is clamped.
          const index = P[s ? L.leftIndex : L.rightIndex];
          const pinky = P[s ? L.leftPinky : L.rightPinky];
          const along = mid(index, pinky).sub(wrist);
          const d = delta(along, index.clone().sub(pinky), r.fore, rig.forward);
          const relative = lowerArm.clone().invert().multiply(d);
          const angle = 2 * Math.acos(Math.min(1, Math.abs(relative.w)));
          if (angle > HAND_LIMIT) relative.slerp(new Quaternion(), 1 - HAND_LIMIT / angle);
          world.set(hand, lowerArm.clone().multiply(relative).multiply(/** @type {Quaternion} */ (rig.restWorld.get(hand))));
        }

        // Leg: hip to knee, knee to ankle, bending around the knee's axis, then the foot from the ankle to the toes.
        const hip = P[s ? L.leftHip : L.rightHip];
        const knee = P[s ? L.leftKnee : L.rightKnee];
        const ankle = P[s ? L.leftAnkle : L.rightAnkle];
        const toe = P[s ? L.leftToe : L.rightToe];
        const thigh = knee.clone().sub(hip);
        const shin = ankle.clone().sub(knee);
        const legAxis = bendAxis(thigh, shin, axes[`${side}Leg`], perpendicular(thigh, pelvisForward.clone().negate(), pelvisUp));
        axes[`${side}Leg`] = legAxis;
        world.set(/** @type {any} */ (b[`${side}UpperLeg`]), delta(thigh, legAxis, r.thigh, r.legAxis).multiply(/** @type {Quaternion} */ (rig.restWorld.get(/** @type {any} */ (b[`${side}UpperLeg`])))));
        world.set(/** @type {any} */ (b[`${side}LowerLeg`]), delta(shin, legAxis, r.shin, r.legAxis).multiply(/** @type {Quaternion} */ (rig.restWorld.get(/** @type {any} */ (b[`${side}LowerLeg`])))));
        world.set(/** @type {any} */ (b[`${side}Foot`]), delta(toe.clone().sub(ankle), knee.clone().sub(ankle), r.toes, r.shinUp).multiply(/** @type {Quaternion} */ (rig.restWorld.get(/** @type {any} */ (b[`${side}Foot`])))));
      }

      // The hips travel as the performer's did, scaled to the character's legs, with the hip bone's own
      // offset from the hip joints turned with the pelvis.
      const root = track.root[i].clone().applyQuaternion(stage.rotation).add(stage.offset);
      hipsPosition = root.multiplyScalar(scale).add(restHipsOffset.clone().applyQuaternion(pelvis));
    }

    // A frame without a pose, after a gap too long to fill, holds the last pose.
    if (!track.valid[i]) {
      if (last) for (const [bone, q] of last) world.set(bone, q.clone());
      hipsPosition = lastHips?.clone();
    }
    // World rotations to local ones, parents first, which is the order of `driven`.
    driven.forEach((bone, k) => {
      const target = world.get(bone);
      if (target) {
        /** @type {import("three").Object3D} */ (bone.parent).getWorldQuaternion(parentWorld);
        scratch.copy(parentWorld).invert().multiply(target);
        bone.quaternion.copy(scratch);
      } else {
        bone.quaternion.copy(/** @type {Quaternion} */ (rig.restLocal.get(bone)));
      }
      bone.updateMatrixWorld(true);
      bone.quaternion.toArray(rotations[k], i * 4);
    });
    if (hipsPosition) {
      const local = /** @type {import("three").Object3D} */ (b.hips.parent).worldToLocal(hipsPosition.clone());
      local.toArray(hips, i * 3);
      lastHips = hipsPosition;
    } else {
      /** @type {Vector3} */ (rig.restPosition.get(b.hips)).toArray(hips, i * 3);
    }
    if (world.size) last = world;
  }
  // Frames before the first pose (nobody in view yet) take the first pose, not the rest pose, so the clip
  // doesn't open with a T-pose that snaps into the move.
  const first = track.valid.indexOf(true);
  for (let i = 0; i < first; i++) {
    for (const t of rotations) t.copyWithin(i * 4, first * 4, first * 4 + 4);
    hips.copyWithin(i * 3, first * 3, first * 3 + 3);
  }
  // Keep quaternions on one side, so interpolating between frames takes the short way round.
  for (const track of rotations) {
    for (let i = 1; i * 4 < track.length; i++) {
      const dot = track[i * 4] * track[i * 4 - 4] + track[i * 4 + 1] * track[i * 4 - 3] + track[i * 4 + 2] * track[i * 4 - 2] + track[i * 4 + 3] * track[i * 4 - 1];
      if (dot < 0) for (let c = 0; c < 4; c++) track[i * 4 + c] *= -1;
    }
  }
  return { fps: track.fps, n: track.n, bones: driven, rotations, hips, scale };
}

/**
 * A unit vector perpendicular to `along`, in the direction of along × toward (or along × alternate when
 * `toward` is nearly parallel to it). It's the bend axis a limb would have in a neutral twist.
 * @param {Vector3} along @param {Vector3} toward @param {Vector3} alternate
 */
export function perpendicular(along, toward, alternate) {
  const a = along.clone().normalize();
  const c = new Vector3().crossVectors(a, toward);
  if (c.lengthSq() < 0.04) c.crossVectors(a, alternate);
  return c.normalize();
}

/**
 * Poses the character as it is in frame i of a motion.
 * @param {Motion} motion @param {Rig} rig @param {number} i
 */
export function applyFrame(motion, rig, i) {
  motion.bones.forEach((bone, k) => bone.quaternion.fromArray(motion.rotations[k], i * 4));
  rig.bones.hips.position.fromArray(motion.hips, i * 3);
  rig.bones.hips.updateMatrixWorld(true);
}
