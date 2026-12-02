// A real Eclipse Mosquitto broker for tests, started in Docker on a free
// loopback port. Real protocol, real broker process: nothing in the twin tests
// is a stub of MQTT.
//
// `dockerAvailable()` lets a suite skip itself on a machine with no Docker
// daemon instead of failing for a reason that is not a bug.

import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

const IMAGE = 'eclipse-mosquitto:2';

export function dockerAvailable() {
	const r = spawnSync('docker', ['image', 'inspect', IMAGE], { stdio: 'ignore' });
	return r.status === 0;
}

export function freePort() {
	return new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.listen(0, '127.0.0.1', () => {
			const { port } = srv.address();
			srv.close(() => resolve(port));
		});
		srv.on('error', reject);
	});
}

function waitForPort(port, timeoutMs = 15_000) {
	const deadline = Date.now() + timeoutMs;
	return new Promise((resolve, reject) => {
		const attempt = () => {
			const s = net.connect(port, '127.0.0.1');
			s.once('connect', () => {
				s.destroy();
				resolve();
			});
			s.once('error', () => {
				s.destroy();
				if (Date.now() > deadline) reject(new Error('mosquitto did not open its port'));
				else setTimeout(attempt, 150);
			});
		};
		attempt();
	});
}

/**
 * @param {{ user?: string, password?: string }} [auth] when set, anonymous access is refused
 * @returns {Promise<{ port: number, stop: () => void, restart: () => Promise<void>, pause: () => void, resume: () => void }>}
 */
export async function startMosquitto(auth) {
	const dir = mkdtempSync(path.join(tmpdir(), 'twin-mosquitto-'));
	chmodSync(dir, 0o755);
	const port = await freePort();
	let conf = 'listener 1883\npersistence false\n';
	if (auth) {
		execFileSync('docker', ['run', '--rm', '-v', `${dir}:/cfg`, IMAGE, 'sh', '-c', `touch /cfg/passwd && mosquitto_passwd -b /cfg/passwd '${auth.user}' '${auth.password}' && chmod 0644 /cfg/passwd`], { stdio: 'ignore' });
		conf += 'allow_anonymous false\npassword_file /mosquitto/config/passwd\n';
	} else {
		conf += 'allow_anonymous true\n';
	}
	writeFileSync(path.join(dir, 'mosquitto.conf'), conf);
	const id = execFileSync('docker', ['run', '-d', '--rm', '-p', `127.0.0.1:${port}:1883`, '-v', `${dir}:/mosquitto/config:ro`, IMAGE], { encoding: 'utf8' }).trim();
	await waitForPort(port);
	// The port opens before the broker accepts MQTT; a short settle avoids a flaky first CONNECT.
	await new Promise((r) => setTimeout(r, 300));
	return {
		port,
		stop() {
			spawnSync('docker', ['rm', '-f', id], { stdio: 'ignore' });
		},
		pause() {
			execFileSync('docker', ['pause', id], { stdio: 'ignore' });
		},
		resume() {
			execFileSync('docker', ['unpause', id], { stdio: 'ignore' });
		},
		async restart() {
			execFileSync('docker', ['restart', '-t', '0', id], { stdio: 'ignore' });
			await waitForPort(port);
			await new Promise((r) => setTimeout(r, 300));
		},
	};
}
