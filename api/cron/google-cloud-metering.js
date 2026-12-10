// @ts-check
// GET /api/cron/google-cloud-metering: report metered usage for Google Cloud
// Marketplace entitlements to Service Control.
//
// Off until usage-based pricing is set up (see docs/google-cloud-marketplace.md):
// the run is skipped unless GCM_SERVICE_NAME and at least one GCM_METRIC_* env
// var are set. A flat-rate listing never needs it.
//
// Every hour, for each entitlement that is entitled and linked to a three.ws account:
//
//   1. Work out the completed hours not yet metered (hoursToMeter: the hour
//      after metered_through, or the activation hour, up to the last full hour,
//      never further back than the backlog cap).
//   2. Count the linked account's real usage_events in each of those hours for
//      every dimension in data/google-cloud-marketplace.json that has a metric
//      configured (status 'ok' only; a failed call is never billed).
//   3. Store one google_cloud_usage_events row per entitlement, dimension and
//      hour, with a deterministic operation id, so a rerun never double counts.
//   4. For each entitlement with pending rows: services.check, then a single
//      services.report batch only when checkErrors is empty. Each operation is
//      settled from reportErrors (absent means accepted; transient gRPC codes
//      stay pending; anything else is rejected with Google's message).
//
// metered_through advances only after the hour's rows are stored, so a crash
// between steps resumes from the same hour.

import { json, method, wrapCron } from '../_lib/http.js';
import { requireCron } from '../_lib/cron-auth.js';
import { sql } from '../_lib/db.js';
import { sendOpsAlert } from '../_lib/alerts.js';
import {
	METERING_BACKLOG_HOURS, REPORT_BATCH_MAX, SERVICE_OFF_CODES,
	meteringConfig, hoursToMeter, operationIdFor, checkUsage, reportUsage, settleReportOutcome, chunk,
} from '../_lib/google-cloud-marketplace.js';
import { entitlesState } from '../_lib/google-cloud-plans.js';

const HOUR_MS = 3_600_000;
const ENTITLEMENTS_PER_TICK = 200;

export default wrapCron(async (req, res) => {
	if (!method(req, res, ['GET', 'POST'])) return;
	if (!requireCron(req, res)) return;
	const config = meteringConfig();
	if (!config.ready) {
		return json(res, 200, { ok: true, skipped: 'not_configured', detail: 'GCM_SERVICE_NAME and at least one GCM_METRIC_* variable are not set' });
	}

	const now = new Date();
	const recorded = await recordUsage(config, now);
	const posted = await postPending(config, now);
	if (posted.rejected > 0) {
		await sendOpsAlert(
			'Google Cloud Marketplace metering: usage rejected',
			`${posted.rejected} usage operation(s) were rejected by Service Control this hour. First reason: ${posted.firstRejection}. ` +
			'Check that each GCM_METRIC_* value matches the metric name shown in Producer Portal.',
			{ signature: 'google-cloud-metering-rejected' },
		);
	}
	if (posted.service_off > 0) {
		await sendOpsAlert(
			'Google Cloud Marketplace metering: customer service switched off',
			`${posted.service_off} entitlement(s) failed services.check with ${SERVICE_OFF_CODES.join(', ')}; their usage is held until Google reports the service active again.`,
			{ signature: 'google-cloud-metering-service-off' },
		);
	}
	return json(res, 200, { ok: true, ...recorded, ...posted });
});

/** Steps 1 to 3: turn usage_events into pending rows. */
async function recordUsage(config, now) {
	const entitlements = await sql`
		select e.id, e.state, e.activated_at, e.metered_through, a.user_id
		from google_cloud_entitlements e
		join google_cloud_accounts a on a.id = e.account_id
		where a.user_id is not null and a.deleted_at is null and e.usage_reporting_id is not null
		order by e.metered_through asc nulls first
		limit ${ENTITLEMENTS_PER_TICK}
	`;
	let rows = 0;
	let hoursCovered = 0;
	let metered = 0;
	for (const ent of entitlements) {
		if (!entitlesState(ent.state)) continue;
		metered += 1;
		const hours = hoursToMeter({ meteredThrough: ent.metered_through, activatedAt: ent.activated_at, now });
		if (!hours.length) continue;
		const from = hours[0];
		const to = new Date(hours[hours.length - 1].getTime() + HOUR_MS);
		const kinds = config.metrics.map((d) => d.usage_kind);
		const counts = await sql`
			select kind, date_trunc('hour', created_at) as hour, count(*)::int as n
			from usage_events
			where user_id = ${ent.user_id} and status = 'ok'
			  and kind = any(${kinds}::text[]) and created_at >= ${from} and created_at < ${to}
			group by kind, date_trunc('hour', created_at)
		`;
		for (const c of counts) {
			if (!c.n) continue;
			for (const dim of config.metrics.filter((d) => d.usage_kind === c.kind)) {
				const hour = new Date(c.hour);
				const inserted = await sql`
					insert into google_cloud_usage_events (entitlement_id, dimension, effective_start_time, quantity, operation_id)
					values (${ent.id}, ${dim.id}, ${hour.toISOString()}, ${c.n}, ${operationIdFor(ent.id, dim.id, hour)})
					on conflict (entitlement_id, dimension, effective_start_time) do nothing
					returning id
				`;
				rows += inserted.length;
			}
		}
		const last = hours[hours.length - 1];
		await sql`update google_cloud_entitlements set metered_through = ${last.toISOString()}, updated_at = now() where id = ${ent.id}`;
		hoursCovered += hours.length;
	}
	return { entitlements: metered, hours: hoursCovered, recorded: rows };
}

/** Step 4: check, then report, each entitlement's pending rows and settle them. */
async function postPending(config, now) {
	const cutoff = new Date(now.getTime() - (METERING_BACKLOG_HOURS + 1) * HOUR_MS);
	const stale = await sql`
		update google_cloud_usage_events
		set status = 'expired', message = 'not accepted by Service Control inside the backlog window', updated_at = now()
		where status = 'pending' and effective_start_time < ${cutoff.toISOString()}
		returning id
	`;
	const pending = await sql`
		select u.id, u.entitlement_id, u.dimension, u.effective_start_time, u.quantity, u.operation_id, e.usage_reporting_id
		from google_cloud_usage_events u
		join google_cloud_entitlements e on e.id = u.entitlement_id
		where u.status = 'pending' and e.usage_reporting_id is not null and u.dimension = any(${config.metrics.map((d) => d.id)}::text[])
		order by u.effective_start_time asc
		limit ${REPORT_BATCH_MAX * 40}
	`;
	const tally = { posted: 0, accepted: 0, rejected: 0, retrying: 0, expired: stale.length, failed_batches: 0, service_off: 0, firstRejection: null };
	const byEntitlement = Map.groupBy(pending, (r) => r.entitlement_id);
	for (const rows of byEntitlement.values()) {
		const consumerId = rows[0].usage_reporting_id;
		let checkErrors;
		try {
			checkErrors = await checkUsage(config.service, { operationId: rows[0].operation_id, consumerId, now });
		} catch (err) {
			tally.failed_batches += 1;
			await noteFailure(rows, err);
			continue;
		}
		if (checkErrors.length) {
			if (checkErrors.some((code) => SERVICE_OFF_CODES.includes(code))) tally.service_off += 1;
			tally.retrying += rows.length;
			await noteFailure(rows, new Error(`services.check refused: ${checkErrors.join(', ')}`));
			continue;
		}
		for (const batch of chunk(rows, REPORT_BATCH_MAX)) {
			let response;
			try {
				response = await reportUsage(config.service, batch.map((r) => operationFor(config, r, consumerId)));
			} catch (err) {
				tally.failed_batches += 1;
				await noteFailure(batch, err);
				continue;
			}
			tally.posted += batch.length;
			for (const row of batch) {
				const settled = settleReportOutcome(row.operation_id, response);
				if (settled.status === 'accepted') tally.accepted += 1;
				else if (settled.status === 'pending') tally.retrying += 1;
				else {
					tally.rejected += 1;
					tally.firstRejection ??= settled.message;
				}
				await sql`
					update google_cloud_usage_events
					set status = ${settled.status}, message = ${settled.message}, attempts = attempts + 1, updated_at = now()
					where id = ${row.id}
				`;
			}
		}
	}
	return tally;
}

function operationFor(config, row, consumerId) {
	const start = new Date(row.effective_start_time);
	const metric = config.metrics.find((d) => d.id === row.dimension);
	return {
		operationId: row.operation_id,
		operationName: 'three.ws hourly usage',
		consumerId,
		startTime: start.toISOString(),
		endTime: new Date(start.getTime() + HOUR_MS).toISOString(),
		metricValueSets: [{ metricName: metric.metricName, metricValues: [{ int64Value: String(Math.round(Number(row.quantity))) }] }],
	};
}

async function noteFailure(rows, err) {
	const ids = rows.map((r) => r.id);
	await sql`
		update google_cloud_usage_events
		set attempts = attempts + 1, message = ${String(err?.message || err).slice(0, 500)}, updated_at = now()
		where id = any(${ids}::uuid[])
	`;
}
