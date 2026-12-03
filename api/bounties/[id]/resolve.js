// POST /api/bounties/:id/resolve: the poster picks a winner and closes the
// bounty. Body: { submission_id, tx_hash? }.
//
// This is the destructive end of the board. It accepts one submission, rejects
// every other one, and closes the bounty permanently (a second call 409s). It
// records the payout tx hash the poster supplies; it never moves funds itself.
//
// Only an open, poster-paid bounty resolves here. A Coin Control bounty
// (agent_id set) pays its reward from the agent wallet through
// confirmBountyPayout, which holds the bounty in 'resolving' while the send or
// the owner's approval is in flight; closing it here would mark a winner who is
// never paid, or a second winner while the approval pays the first.

import { sql } from '../../_lib/db.js';
import { cors, json, error, readJson, wrap, method } from '../../_lib/http.js';
import { getSessionUser } from '../../_lib/auth.js';
import { requireCsrf } from '../../_lib/csrf.js';
import { isUuid } from '../../_lib/validate.js';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'POST,OPTIONS' })) return;
	if (!method(req, res, ['POST'])) return;

	// getSessionUser resolves to null for an anonymous caller rather than
	// throwing, so the null case needs its own guard (reading user.id off null
	// surfaced as a 500 on every signed-out request, not the intended 401).
	const user = await getSessionUser(req).catch(() => null);
	if (!user) return error(res, 401, 'unauthorized', 'sign in required');
	if (!(await requireCsrf(req, res, user.id))) return;

	const id = req.query?.id;
	// A non-uuid segment reaching a uuid-typed query throws NeonDbError and 500s;
	// treat it as a miss, matching api/bounties/[id].js.
	if (!id || !isUuid(id)) return error(res, 404, 'not_found', 'bounty not found');

	const [bounty] = await sql`
		SELECT id, user_id, status, reward_sol, agent_id FROM bounties
		WHERE id = ${id} AND deleted_at IS NULL
	`;
	if (!bounty) return error(res, 404, 'not_found', 'bounty not found');
	if (bounty.user_id !== user.id) return error(res, 403, 'forbidden', 'only the bounty poster can resolve');
	if (bounty.status === 'closed') return error(res, 409, 'already_closed', 'bounty already resolved');
	if (bounty.status !== 'open') return error(res, 409, 'bounty_not_open', 'This bounty is being paid out right now, so it cannot be resolved by hand.');
	if (bounty.agent_id) {
		return error(res, 409, 'agent_payout_required', 'This bounty pays its reward from your agent wallet. Pay the winner from Coin Control instead.');
	}

	const body = await readJson(req, 16_000);
	const submissionId = body?.submission_id;
	const txHash = typeof body?.tx_hash === 'string' ? body.tx_hash.trim() : '';
	if (!submissionId) return error(res, 400, 'bad_request', 'submission_id required');
	if (!isUuid(submissionId)) return error(res, 400, 'bad_request', 'submission_id must be a uuid');
	if (txHash.length > 128) return error(res, 400, 'bad_request', 'tx_hash too long (max 128)');

	const [submission] = await sql`
		SELECT id FROM bounty_submissions WHERE id = ${submissionId} AND bounty_id = ${id}
	`;
	if (!submission) return error(res, 404, 'not_found', 'submission not found on this bounty');

	// One statement: the close, the losers and the winner commit together or
	// not at all (a partial write would leave every submission rejected with no
	// winner, which no later call can repair). The close only matches a bounty
	// that is still open and poster-paid, so a payout that claimed it after the
	// read above wins and this call writes nothing.
	const [winner] = await sql`
		WITH closed AS (
			UPDATE bounties SET status = 'closed', winner_submission_id = ${submissionId}
			WHERE id = ${id} AND status = 'open' AND agent_id IS NULL
			RETURNING id
		), losers AS (
			UPDATE bounty_submissions SET status = 'rejected'
			WHERE bounty_id IN (SELECT id FROM closed) AND id != ${submissionId}
		)
		UPDATE bounty_submissions
		SET status = 'accepted', reward_sol = ${bounty.reward_sol || null}, tx_hash = ${txHash || null}
		WHERE id = ${submissionId} AND bounty_id IN (SELECT id FROM closed)
		RETURNING *
	`;
	if (!winner) return error(res, 409, 'bounty_not_open', 'This bounty was closed or claimed for payout while you were resolving it.');

	return json(res, 200, { winner });
});
