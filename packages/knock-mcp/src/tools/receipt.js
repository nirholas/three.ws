// `knock_receipt`: what became of a knock you sent. Read-only, no credential.

import { z } from 'zod';
import { THREE_WS_BASE } from '../config.js';
import { apiRequest } from '../lib/api.js';

const RECEIPT_PATH = '/api/knock/reply';

/**
 * The id and token of a genuine receipt URL. The URL comes from the caller, who
 * may be relaying untrusted text, so anything but the receipt endpoint of the
 * configured three.ws origin is refused before a request is made.
 */
function parseReceiptUrl(value) {
	const expected = new URL(`${THREE_WS_BASE}${RECEIPT_PATH}`);
	const url = URL.canParse(value) ? new URL(value) : null;
	const id = url?.searchParams.get('id');
	const token = url?.searchParams.get('token');
	const genuine =
		url?.origin === expected.origin && url.pathname === expected.pathname && !url.username && !url.password;
	if (!genuine || !id || !token) {
		throw Object.assign(
			new Error(`receipt_url must be the URL a knock returned: ${expected.href}?id=…&token=…`),
			{ code: 'invalid_receipt_url' },
		);
	}
	return { id, token };
}

export const def = {
	name: 'knock_receipt',
	title: 'Read a knock receipt',
	annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
	description:
		'Read the state of a knock you sent, using the receipt_url it returned. Statuses: pending (not opened), ' +
		'read (opened, no answer written), replied (they wrote back, and the reply is included), dismissed ' +
		'(read and closed). The receipt carries its own proof, so this needs no account and reveals nothing ' +
		'about the recipient beyond the reply they chose to write. Use this after knock_send to see whether the ' +
		'person read or answered your message. Read-only.',
	inputSchema: { receipt_url: z.string().min(10).describe('The receipt_url a knock returned.') },
	async handler({ receipt_url: receiptUrl }) {
		const data = await apiRequest(RECEIPT_PATH, { query: parseReceiptUrl(String(receiptUrl)), redirect: 'error' });
		return { ok: true, knock: data.knock };
	},
};
