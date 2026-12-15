/**
 * /api/report: the public report and privacy request form (/report).
 *
 *   POST { kind, request?, urls, details?, contact?, signed_name?, on_behalf?, good_faith? }
 *        201 { ok, ref, due_at }
 *   GET  ?ref=XXXX-XXXX-XXXX-XXXX
 *        200 { ok, report: { ref, title, status, decision, due_at, created_at, reviewed_at } }
 *
 * No account is needed and none is looked at. Kinds, required fields and
 * deadlines: api/_lib/safety-reports.js. Guide: docs/reporting.md.
 *
 * When the store is down the answer is a 503 that names the mailbox, never a
 * false "received": some of these reports start a legal clock.
 */

import { cors, error, json, method, rateLimited, readJson, wrap } from './_lib/http.js';
import { limits, clientIp } from './_lib/rate-limit.js';
import { clientCountry } from './_lib/client-geo.js';
import { captureException } from './_lib/sentry.js';
import { fileReport, normalizeReport, parseReference, reportStatus, reporterKey } from './_lib/safety-reports.js';

const NO_STORE = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };
const FALLBACK = 'We could not save that just now. Please email abuse@three.ws (for privacy requests, privacy@three.ws) so it is not lost.';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	const ip = clientIp(req);

	if (req.method === 'GET') {
		const rl = await limits.safetyReportRead(ip);
		if (!rl.success) return rateLimited(res, rl);
		const ref = parseReference(new URL(req.url, 'http://local').searchParams.get('ref'));
		if (!ref) return error(res, 400, 'validation_error', 'That is not a complete reference. It has 16 letters and numbers.', { field: 'ref' });
		let report;
		try {
			report = await reportStatus(ref);
		} catch (err) {
			captureException(err, { route: 'report', stage: 'status' });
			return error(res, 503, 'store_unavailable', 'We could not look that up just now. Try again in a minute.');
		}
		if (!report) return error(res, 404, 'not_found', 'We have no report with that reference. Check it for typos.');
		return json(res, 200, { ok: true, report }, NO_STORE);
	}

	const rl = await limits.safetyReportWrite(ip);
	if (!rl.success) {
		return rateLimited(res, rl, 'Too many reports from this connection. If this is urgent, email abuse@three.ws.');
	}
	const parsed = normalizeReport(await readJson(req, 32_000).catch(() => null));
	if (!parsed.ok) return error(res, 400, 'validation_error', parsed.message, { field: parsed.field });

	try {
		const out = await fileReport(parsed.report, { key: reporterKey(ip), country: clientCountry(req) });
		return json(res, 201, { ok: true, ref: out.ref, due_at: out.due_at }, NO_STORE);
	} catch (err) {
		captureException(err, { route: 'report', stage: 'file', kind: parsed.report.kind });
		return error(res, 503, 'store_unavailable', FALLBACK);
	}
});
