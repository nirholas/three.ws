import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { APP_DIR } from "./static.ts";

// MediaPipe's heavy pose model (Apache-2.0). It's 30 MB, so it isn't in the repo: the first run downloads
// it from this fixed URL into models/ and checks it against a known SHA-256, so the file can't be swapped.
const URL_ = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task";
const SHA256 = "64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b";
export const POSE_MODEL_PATH = join(APP_DIR, "models", "pose_landmarker_heavy.task");

let ready: Promise<void> | undefined;

export function ensurePoseModel(log: (line: string) => void = () => {}): Promise<void> {
  ready ??= (async () => {
    try {
      if (sha256(await readFile(POSE_MODEL_PATH)) === SHA256) return;
    } catch {
      // Not downloaded yet.
    }
    log("Downloading the pose model (30 MB, once)...");
    await mkdir(join(APP_DIR, "models"), { recursive: true });
    let bytes: Buffer;
    try {
      const response = await fetch(URL_, { signal: AbortSignal.timeout(180_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      bytes = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      // Some networks stall Node's download while other tools get through, so say how to fetch it by hand.
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Couldn't download the pose model (${reason}). Download it yourself with: curl --create-dirs -o "${POSE_MODEL_PATH}" "${URL_}"`);
    }
    if (sha256(bytes) !== SHA256) throw new Error("The pose model download doesn't match its known checksum.");
    await mkdir(join(APP_DIR, "models"), { recursive: true });
    await writeFile(`${POSE_MODEL_PATH}.part`, bytes);
    await rename(`${POSE_MODEL_PATH}.part`, POSE_MODEL_PATH);
  })();
  ready.catch(() => (ready = undefined));
  return ready;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
