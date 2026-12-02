// Guarded writes: how a setpoint change reaches a plant.
//
// An agent, a page or an API caller never writes to a tag. They PROPOSE a write,
// which parks a request in the approvals inbox (api/_lib/approvals.js) and
// returns approval_required. A human answers it in the inbox (web, push or
// chat). Only then does the `twin_write` executor below run, and it hands the
// bridge the approval id the bridge insists on. No code path an agent can reach
// holds an approval it did not get from a person, and nothing here auto-approves:
// the venue is registered `auto: false`.
//
// The executor writes ONLY what is stored in the request payload, so editing the
// request in flight cannot change what runs.

import { createApprovalRequest } from '../approvals.js';
import { TWIN_ERR, TwinError } from './adapter.js';
import { withTwin } from './runtime.js';
import { getTwin, logWrite } from './store.js';

const TTL_MS = 30 * 60_000;
const VALUE_MAX = 200;

function describe(value) {
	return typeof value === 'string' ? JSON.stringify(value.slice(0, VALUE_MAX)) : String(value);
}

/**
 * Park a write for a human to approve.
 *
 * @param {object} p
 * @param {object} p.twin a row from store.getTwin
 * @param {string} p.userId
 * @param {string} p.tag
 * @param {number|boolean|string} p.value
 * @param {number|string|boolean|null} [p.current] the live value, shown to the approver
 * @param {string} [p.reason] why, in the proposer's words (shown as untrusted text)
 * @param {string|null} [p.agentId]
 */
export async function proposeWrite({ twin, userId, tag, value, current = null, reason = '', agentId = null }) {
	if (typeof tag !== 'string' || !tag || tag.length > 400) throw new TwinError(TWIN_ERR.UNKNOWN_TAG, 'A write needs the tag it targets.');
	if (!['number', 'boolean', 'string'].includes(typeof value) || (typeof value === 'number' && !Number.isFinite(value))) {
		throw new TwinError(TWIN_ERR.BAD_VALUE, 'A setpoint must be a finite number, a boolean or a string.');
	}
	const cleanReason = String(reason || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300);
	const { request } = await createApprovalRequest({
		userId,
		agentId,
		requesterRole: agentId ? 'agent' : 'user',
		source: 'twin_write',
		sourceRef: `${twin.id}:${tag}`,
		actionType: 'twin_write',
		venue: 'twin_write',
		payload: { twin_id: twin.id, tag, value },
		summary: `Write ${describe(value)} to ${tag} on "${twin.label}"${current === null ? '' : ` (now ${describe(current)})`}.${cleanReason ? ` Reason given: ${cleanReason}` : ''}`,
		chain: 'none',
		network: 'none',
		recipientLabel: twin.label,
		riskNotes: ['This changes a setpoint on live plant equipment.', 'Nothing is sent until you approve. The request expires in 30 minutes.'],
		gateReason: 'plant write',
		idempotencyKey: `twin_write:${twin.id}:${tag}:${describe(value)}:${Math.floor(Date.now() / TTL_MS)}`,
		ttlMs: TTL_MS,
		autoApprovable: false,
	});
	return request;
}

/** The approvals executor for source `twin_write`. Contract: see api/_lib/approvals.js. */
export async function executeApprovedTwinWrite(row) {
	const { twin_id: twinId, tag, value } = row.payload || {};
	const twin = await getTwin(twinId, row.user_id);
	if (!twin) return { status: 'error', note: 'That twin no longer exists, so nothing was written.' };
	try {
		const result = await withTwin(twin, (bridge) => bridge.write(tag, value, { approval: { id: row.id, by: row.user_id } }));
		await logWrite({ twinId, userId: row.user_id, approvalId: row.id, tag, value, outcome: 'written' });
		return { status: 'ok', note: `Wrote ${describe(value)} to ${tag}.`, data: result };
	} catch (err) {
		await logWrite({ twinId, userId: row.user_id, approvalId: row.id, tag, value, outcome: 'failed', detail: err?.message }).catch(() => {});
		return { status: 'error', note: err?.message || 'The write failed.' };
	}
}
