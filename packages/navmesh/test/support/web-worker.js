// The browser's Worker on top of node:worker_threads, enough to run
// src/bake.worker.js for real.
import { Worker as NodeWorker } from 'node:worker_threads';

const BOOT = `
const { parentPort, workerData } = require('node:worker_threads');
globalThis.self = { postMessage: (data, transfer) => parentPort.postMessage(data, transfer), onmessage: null };
const ready = import(workerData);
parentPort.on('message', (data) => ready.then(() => self.onmessage({ data })));
`;

export class WebWorker {
	static started = 0;
	static terminated = 0;

	constructor(url) {
		WebWorker.started++;
		this.thread = new NodeWorker(BOOT, { eval: true, workerData: String(url) });
		this.thread.on('message', (data) => this.onmessage?.({ data }));
		this.thread.on('error', (err) => this.onerror?.({ message: err.message }));
	}

	postMessage(data, transfer) {
		this.thread.postMessage(data, transfer);
	}

	terminate() {
		WebWorker.terminated++;
		this.thread.terminate();
	}
}
