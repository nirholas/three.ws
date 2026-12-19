// Renders the animated character from the camera that filmed the clip, so a frame of the video and the
// same frame of the animation can be laid side by side: for a person to look at, and for Grok to judge.
import { AmbientLight, DirectionalLight, Group, HemisphereLight, Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGLRenderer } from "three";
import { applyFrame } from "./retarget.js";

/**
 * @typedef {ReturnType<typeof import("./solve.js").solveMotion>} Solved
 * @typedef {{ time: number, video: HTMLCanvasElement, render: HTMLCanvasElement }} Pair
 */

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
      renderer.render(scene, camera);
      const shot = document.createElement("canvas");
      shot.width = width;
      shot.height = height;
      /** @type {CanvasRenderingContext2D} */ (shot.getContext("2d")).drawImage(renderer.domElement, 0, 0);
      pairs.push({ time, video: still, render: shot });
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
 * Lays pairs out in a grid, video on the left of each pair and the character on the right, with the time
 * on each. This is the image Grok compares.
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
    ctx.fillText(`#${k + 1}  ${pair.time.toFixed(2)} s   video | 3D`, x + 4, y + 16);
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
