/** Limits shared by the requests to GitHub, npm and a running console. */

const REQUEST_TIMEOUT_MS = 30000;

/** Covers the headers and the body, so a stalled answer cannot hang a scan. */
export const requestTimeout = () => AbortSignal.timeout(REQUEST_TIMEOUT_MS);

/**
 * Read a fetch response as text, up to `maxBytes`. A longer body is cut when
 * `truncate` is set and is an error otherwise.
 */
export async function readText(res, maxBytes, { truncate = false } = {}) {
	if (!res.body) return '';
	const chunks = [];
	let size = 0;
	for await (const chunk of res.body) {
		const room = maxBytes - size;
		if (chunk.length > room) {
			if (!truncate) throw new Error(`response is larger than ${maxBytes} bytes`);
			chunks.push(chunk.subarray(0, room));
			break;
		}
		chunks.push(chunk);
		size += chunk.length;
	}
	return Buffer.concat(chunks).toString('utf8');
}
