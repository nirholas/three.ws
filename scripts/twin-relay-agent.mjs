#!/usr/bin/env node
// The plant-side half of the twin dial-out relay. Run it on a machine inside the
// plant network that can reach the OPC UA server. It only ever dials OUT: one
// WebSocket to three.ws, and TCP to the fixed --target you give it. three.ws
// cannot make it dial anything else.
//
//   node scripts/twin-relay-agent.mjs \
//     --url wss://three.ws/api/twin-relay/<twin id> \
//     --token twr_... \
//     --target 192.168.10.20:4840
//
// The token is shown once when you create the relay on the twin. The OPC UA
// session is secured end to end between three.ws and your server, so this agent
// carries ciphertext when the twin uses Sign or SignAndEncrypt.
import net from 'node:net';
import { pathToFileURL } from 'node:url';
import WebSocket from 'ws';
import { decodeFrame, encodeFrame, FRAME } from '../api/_lib/twin/relay-protocol.js';

/**
 * @param {{ url: string, token: string, target: string, log?: (line: string) => void }} opts
 * @returns {{ stop: () => void }}
 */
export function runRelayAgent({ url, token, target, log = () => {} }) {
	const [host, portText] = String(target).split(/:(?=\d+$)/);
	const port = Number(portText);
	if (!host || !Number.isInteger(port)) throw new Error('--target must look like host:port, for example 192.168.10.20:4840');
	let stopped = false;
	let ws = null;
	let delay = 1000;
	let timer = null;
	const conns = new Map();

	const connect = () => {
		if (stopped) return;
		ws = new WebSocket(url, { headers: { authorization: `Bearer ${token}` } });
		ws.on('open', () => {
			delay = 1000;
			log('relay connected');
		});
		ws.on('message', (data) => {
			const f = decodeFrame(data);
			if (!f) return;
			if (f.type === FRAME.OPEN) {
				const socket = net.connect(port, host);
				const entry = { socket, ready: false, queue: [] };
				conns.set(f.conn, entry);
				socket.on('connect', () => {
					entry.ready = true;
					for (const b of entry.queue) socket.write(b);
					entry.queue = [];
				});
				socket.on('data', (chunk) => ws.readyState === WebSocket.OPEN && ws.send(encodeFrame(FRAME.DATA, f.conn, chunk)));
				socket.on('close', () => {
					if (conns.delete(f.conn) && ws.readyState === WebSocket.OPEN) ws.send(encodeFrame(FRAME.CLOSE, f.conn));
				});
				socket.on('error', (err) => log(`plant connection ${f.conn}: ${err.message}`));
			} else if (f.type === FRAME.DATA) {
				const e = conns.get(f.conn);
				if (!e) return;
				if (e.ready) e.socket.write(f.payload);
				else e.queue.push(Buffer.from(f.payload));
			} else if (f.type === FRAME.CLOSE) {
				conns.get(f.conn)?.socket.end();
			}
		});
		ws.on('close', () => {
			for (const e of conns.values()) e.socket.destroy();
			conns.clear();
			if (stopped) return;
			log(`relay disconnected, retrying in ${Math.round(delay / 1000)} s`);
			timer = setTimeout(connect, delay);
			delay = Math.min(delay * 2, 30_000);
		});
		ws.on('error', (err) => log(`relay error: ${err.message}`));
	};
	connect();
	return {
		stop() {
			stopped = true;
			clearTimeout(timer);
			for (const e of conns.values()) e.socket.destroy();
			ws?.terminate();
		},
	};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const args = process.argv.slice(2);
	const flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : process.env[`TWIN_RELAY_${n.slice(2).toUpperCase()}`]);
	const url = flag('--url');
	const token = flag('--token');
	const target = flag('--target');
	if (!url || !token || !target) {
		console.error('Usage: node scripts/twin-relay-agent.mjs --url wss://three.ws/api/twin-relay/<twin id> --token twr_... --target host:port');
		process.exit(2);
	}
	const agent = runRelayAgent({ url, token, target, log: (l) => console.log(`[twin-relay] ${l}`) });
	for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => (agent.stop(), process.exit(0)));
}
