// Worker thread entry for glb-photo-paint.js. One job per thread: the shape and
// the picture arrive as workerData, the painted GLB goes back as a transfer.

import { parentPort, workerData } from 'node:worker_threads';
import { paintGlb } from './glb-photo-paint.js';

try {
	const { painted, reason, buffer, stats } = await paintGlb(workerData.glb, workerData.image);
	const bytes = painted ? new Uint8Array(buffer) : null;
	parentPort.postMessage({ painted, reason, stats, buffer: bytes }, bytes ? [bytes.buffer] : []);
} catch (err) {
	parentPort.postMessage({ error: err?.message || String(err) });
}
