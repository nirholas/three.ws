// Wire format of the twin dial-out relay, shared by the platform and the
// plant-side agent. One WebSocket carries many TCP connections:
//
//   frame = [type u8][connection id u32 big-endian][payload]
//     OPEN  (1)  the platform accepted a connection; the agent dials its target
//     DATA  (2)  bytes for that connection, either direction
//     CLOSE (3)  that connection ended, either direction
//
// The tunnel is opaque TCP. An OPC UA secure channel is negotiated end to end
// between the platform and the plant server, so the relay only ever sees
// ciphertext when the twin uses Sign or SignAndEncrypt.

export const FRAME = Object.freeze({ OPEN: 1, DATA: 2, CLOSE: 3 });
export const MAX_FRAME = 1024 * 1024;
const HEADER = 5;

export function encodeFrame(type, conn, payload) {
	const body = payload ? Buffer.from(payload) : Buffer.alloc(0);
	const out = Buffer.allocUnsafe(HEADER + body.length);
	out.writeUInt8(type, 0);
	out.writeUInt32BE(conn >>> 0, 1);
	body.copy(out, HEADER);
	return out;
}

/** @returns {{ type: number, conn: number, payload: Buffer } | null} null for a malformed frame */
export function decodeFrame(data) {
	const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
	if (buf.length < HEADER) return null;
	const type = buf.readUInt8(0);
	if (type !== FRAME.OPEN && type !== FRAME.DATA && type !== FRAME.CLOSE) return null;
	return { type, conn: buf.readUInt32BE(1), payload: buf.subarray(HEADER) };
}
