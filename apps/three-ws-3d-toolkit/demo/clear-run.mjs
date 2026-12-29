import fs from 'node:fs';
import path from 'node:path';

const OWN = /^(transcript\.json|img-\d+\.\w+|turn-\d+\.jsonl)$/;

/** Make `dir` ready for a new recording: remove what an earlier one wrote there and leave everything else. */
export function clearRun(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) if (OWN.test(f)) fs.rmSync(path.join(dir, f), { force: true });
}
