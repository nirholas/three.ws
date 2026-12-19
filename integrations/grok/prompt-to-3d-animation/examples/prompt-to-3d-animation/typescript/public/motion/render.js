// Renders the animated character from the camera that filmed the clip, so a frame of the video and the
// same frame of the animation can be laid side by side: for a person to look at, and for Grok to judge.
import { AmbientLight, DirectionalLight, Group, HemisphereLight, Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Scene, Vector3, WebGLRenderer } from "three";
import { applyFrame } from "./retarget.js";

/**
 * @typedef {ReturnType<typeof import("./solve.js").solveMotion>} Solved
 * @typedef {"left side nearer" | "right side nearer" | "facing the camera" | "back to the camera"} CameraSide
 * @typedef {{ time: number, video: HTMLCanvasElement, render: HTMLCanvasElement, side?: CameraSide }} Pair
 *   side: how the character stands toward the camera in that frame, measured in the 3D scene.
 */

/**
 * How a body stands toward the camera, from its left-right axis: one side nearer the camera when that axis
 * points at least 35 degrees toward the camera, otherwise facing it or turned away. In a side view a vision
 * model can't reliably tell the near arm from the far one, so this is written on each render for the judge.
 * @param {Vector3} camera  The camera's position.
 * @param {Vector3} left  A point on the body's left (say, between the left shoulder and hip).
 * @param {Vector3} right  The same point on its right.
 * @param {Vector3} up  The world's up.
 * @returns {CameraSide}
 */
export function cameraSide(camera, left, right, up) {
  const across = left.clone().sub(right).normalize();
  const center = left.clone().add(right).multiplyScalar(0.5);
  const view = center.sub(camera).normalize();
  const leftAway = across.dot(view);
  if (leftAway > Math.sin((35 * Math.PI) / 180)) return "right side nearer";
  if (leftAway < -Math.sin((35 * Math.PI) / 180)) return "left side nearer";
  // Facing is left crossed with up, the same convention as describeRig().
  const forward = new Vector3().crossVectors(across, up);
  return forward.dot(view) < 0 ? "facing the camera" : "back to the camera";
}

/**
 * A scene with soft light and a floor, holding the character scaled to the performer's size, so it lines
 * up with the person in the video when seen from the video's camera.
 * @param {import("three").Object3D} model
 * @param {number} scale  The character's leg length over the performer's.
 */
export function matchingScene(model, scale) {
  const scene = new Scene();
  scene.add(new HemisphereLight(0xffffff, 0x8d8d8d, 1.6));
  scene.add(new AmbientLight(0xffffff, 0.4));
  const sun = new DirectionalLight(0xffffff, 2.2);
  sun.position.set(2, 4, 3);
  scene.add(sun);
  const floor = new Mesh(new PlaneGeometry(40, 40), new MeshStandardMaterial({ color: 0xbfc4c9, roughness: 1 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.002;
  scene.add(floor);
  const holder = new Group();
  holder.scale.setScalar(1 / scale);
  holder.add(model);
  scene.add(holder);
  return { scene, holder };
}

/**
 * The video's camera, placed in the stage: the stage transform took camera space to the stage, so the
 * camera, which sat at the origin looking down -z, is now at the transform's offset and turned by it.
 * @param {Solved["stage"]} stage @param {number} vfov @param {number} aspect
 */
export function videoCamera(stage, vfov, aspect) {
  const camera = new PerspectiveCamera(vfov, aspect, 0.05, 100);
  camera.position.copy(stage.offset);
  camera.quaternion.copy(stage.rotation);
  camera.updateMatrixWorld(true);
  return camera;
}

/**
 * Renders the character at the given frames from the video's camera, next to the same frames of the
 * video.
 * @param {{ solved: Solved, model: import("three").Object3D, videoUrl: string, frames: number[],
 *   width?: number, captureStart?: number, signal?: AbortSignal }} options
 *   frames: frame indices into the motion. captureStart: where the capture began in the video, in seconds.
 * @returns {Promise<Pair[]>}
 */
export async function renderPairs({ solved, model, videoUrl, frames, width = 480, captureStart = 0, signal }) {
  const { track, stage, rig, motion } = solved;
  const height = Math.round(width / track.aspect);
  const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: false });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.setClearColor(0xe8ebee);
  const { scene, holder } = matchingScene(model, motion.scale);
  // The holder scales the character back to the performer's size, so the stage is in the performer's
  // meters and the camera stays where the stage transform put it.
  const camera = videoCamera(stage, track.vfov, track.aspect);

  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  await new Promise((resolve, reject) => {
    video.addEventListener("loadeddata", resolve, { once: true });
    video.addEventListener("error", () => reject(new Error("The clip couldn't be loaded for comparison.")), { once: true });
    video.src = videoUrl;
  });

  /** @type {Pair[]} */
  const pairs = [];
  try {
    for (const i of frames) {
      signal?.throwIfAborted();
      const time = captureStart + (solved.report.loop ? solved.report.loop.from + i : i) / motion.fps;
      await new Promise((resolve) => {
        video.addEventListener("seeked", resolve, { once: true });
        video.currentTime = time + 0.5 / motion.fps;
      });
      const still = document.createElement("canvas");
      still.width = width;
      still.height = height;
      /** @type {CanvasRenderingContext2D} */ (still.getContext("2d")).drawImage(video, 0, 0, width, height);

      applyFrame(motion, rig, i);
      if (solved.root) solved.root.bone.position.fromArray(solved.root.positions, i * 3);
      holder.updateMatrixWorld(true);
      const side = sideOf(rig, camera);
      renderer.render(scene, camera);
      const shot = document.createElement("canvas");
      shot.width = width;
      shot.height = height;
      /** @type {CanvasRenderingContext2D} */ (shot.getContext("2d")).drawImage(renderer.domElement, 0, 0);
      pairs.push({ time, video: still, render: shot, side });
    }
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
    holder.remove(model);
    video.removeAttribute("src");
    video.load();
  }
  return pairs;
}

/**
 * @param {import("./rig.js").Rig} rig @param {PerspectiveCamera} camera
 * @returns {CameraSide | undefined}
 */
function sideOf(rig, camera) {
  const { bones } = rig;
  if (!bones.leftUpperArm || !bones.rightUpperArm || !bones.leftUpperLeg || !bones.rightUpperLeg) return undefined;
  /** @param {import("three").Bone} a @param {import("three").Bone} b */
  const mid = (a, b) => a.getWorldPosition(new Vector3()).add(b.getWorldPosition(new Vector3())).multiplyScalar(0.5);
  return cameraSide(camera.position, mid(bones.leftUpperArm, bones.leftUpperLeg), mid(bones.rightUpperArm, bones.rightUpperLeg), new Vector3(0, 1, 0));
}

/**
 * Lays pairs out in a grid, video on the left of each pair and the character on the right, with the time
 * on each and, over the character, which side of it is nearer the camera. This is the image Grok compares.
 * @param {Pair[]} pairs @param {number} [columns]
 */
export function contactSheet(pairs, columns = 2) {
  const w = pairs[0].video.width;
  const h = pairs[0].video.height;
  const gap = 8;
  const label = 22;
  const rows = Math.ceil(pairs.length / columns);
  const canvas = document.createElement("canvas");
  canvas.width = columns * (2 * w + gap) + (columns - 1) * gap * 2;
  canvas.height = rows * (h + label + gap);
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = "600 15px system-ui, sans-serif";
  ctx.fillStyle = "#1f2328";
  pairs.forEach((pair, k) => {
    const x = (k % columns) * (2 * w + gap * 3);
    const y = Math.floor(k / columns) * (h + label + gap);
    ctx.fillText(`#${k + 1}  ${pair.time.toFixed(2)} s   video`, x + 4, y + 16);
    ctx.fillText(pair.side ? `3D, ${pair.side}` : "3D", x + w + gap + 4, y + 16);
    ctx.drawImage(pair.video, x, y + label);
    ctx.drawImage(pair.render, x + w + gap, y + label);
  });
  return canvas;
}

/**
 * Evenly spaced frames across a motion, skipping the very first and last.
 * @param {number} n @param {number} count
 */
export function sampleFrames(n, count) {
  return Array.from({ length: count }, (_, k) => Math.min(n - 1, Math.round(((k + 0.5) * n) / count)));
}
