// @ts-check
// GET /api/cron/studio-teams-photo-sweep: deletes photos uploaded through
// three.ws 3D Studio for teams (/api/mcp-studio/teams get_photo_upload_url)
// that no finished job collected, once they are six hours old, and clears the
// forge's own copy of each from any model card that used it. A finished job
// deletes its photos at once; this is the backstop for a bot that stopped
// polling, a refused call, or a photo that was never used.
// See api/_mcp-studio/teams/privacy.js sweepStaleUploads.
//
// Auth: the shared, fail-closed cron gate (api/_lib/cron-auth.js).

import { json, method, wrapCron } from '../_lib/http.js';
import { requireCron } from '../_lib/cron-auth.js';
import { objectStorageConfigured } from '../_lib/r2.js';
import { sweepStaleUploads } from '../_mcp-studio/teams/privacy.js';

export default wrapCron(async (req, res) => {
	if (!method(req, res, ['GET', 'POST'])) return;
	if (!requireCron(req, res)) return;
	if (!objectStorageConfigured()) {
		return json(res, 200, { ok: true, skipped: 'storage_unconfigured' });
	}
	const summary = await sweepStaleUploads();
	return json(res, 200, { ok: true, ...summary });
});
