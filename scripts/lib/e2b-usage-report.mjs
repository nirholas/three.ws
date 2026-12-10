// The E2B credit burn report behind `npm run sandbox:e2b:usage`.
//
// E2B bills a sandbox per second of its life at its vCPU and memory size, so
// the estimate uses each execution's end-to-end time in the API (started_at to
// finished_at: boot, workspace upload, the program and the result read), not
// the program's wall_ms. That slightly overstates the bill, which is the safe
// direction for a grant ledger. The Pro tier fee is charged monthly on top.
//
// Rates are E2B's published prices (https://e2b.dev/pricing, read 2026-12-10).
// Override them with E2B_VCPU_SECOND_USD, E2B_GIB_SECOND_USD and
// E2B_PRO_MONTHLY_USD if E2B changes them, and the grant with
// E2B_CREDIT_GRANT_USD and E2B_CREDIT_GRANTED_AT (ISO date the credits landed).

export const E2B_DEFAULTS = Object.freeze({
	vcpuSecondUsd: 0.000014,
	gibSecondUsd: 0.0000045,
	proMonthlyUsd: 150,
	grantUsd: 20_000,
	grantedAt: '2026-12-10',
});

const num = (v, d) => {
	if (v === undefined || v === null || String(v).trim() === '') return d;
	const n = Number(v);
	return Number.isFinite(n) && n >= 0 ? n : d;
};

export function e2bRates(env = process.env) {
	const g = env.E2B_CREDIT_GRANTED_AT;
	return {
		vcpuSecondUsd: num(env.E2B_VCPU_SECOND_USD, E2B_DEFAULTS.vcpuSecondUsd),
		gibSecondUsd: num(env.E2B_GIB_SECOND_USD, E2B_DEFAULTS.gibSecondUsd),
		proMonthlyUsd: num(env.E2B_PRO_MONTHLY_USD, E2B_DEFAULTS.proMonthlyUsd),
		grantUsd: num(env.E2B_CREDIT_GRANT_USD, E2B_DEFAULTS.grantUsd),
		grantedAt: g && !Number.isNaN(Date.parse(g)) ? g : E2B_DEFAULTS.grantedAt,
	};
}

/** Estimated E2B compute cost of aggregated vCPU-seconds and GiB-seconds. */
export function e2bComputeUsd({ vcpuSeconds, gibSeconds }, rates) {
	return (Number(vcpuSeconds) || 0) * rates.vcpuSecondUsd + (Number(gibSeconds) || 0) * rates.gibSecondUsd;
}

/** Pro tier months billed from the grant date to `now`, counting the current month. */
export function proMonthsSince(grantedAt, now = new Date()) {
	const g = new Date(grantedAt);
	const months = (now.getUTCFullYear() - g.getUTCFullYear()) * 12 + (now.getUTCMonth() - g.getUTCMonth()) + 1;
	return Math.max(1, months);
}

const WINDOWS = [
	['24 hours', 1],
	['7 days', 7],
	['30 days', 30],
];

async function windowRow(sql, since) {
	const [r] = await sql`
		select count(*)::int as executions,
		       count(*) filter (where status = 'succeeded')::int as succeeded,
		       count(*) filter (where status = 'error')::int as errored,
		       coalesce(sum(extract(epoch from (finished_at - started_at))), 0)::float8 as vm_seconds,
		       coalesce(sum(extract(epoch from (finished_at - started_at)) * coalesce((limits->>'cpu')::float8, 1)), 0)::float8 as vcpu_seconds,
		       coalesce(sum(extract(epoch from (finished_at - started_at)) * coalesce((limits->>'memoryMb')::float8, 1024) / 1024), 0)::float8 as gib_seconds,
		       coalesce(sum(wall_ms), 0)::float8 / 1000 as program_seconds,
		       coalesce(sum(charged_usd), 0)::float8 as charged_usd
		from sandbox_executions
		where backend = 'e2b' and started_at is not null and finished_at is not null
		  and finished_at >= ${since}::timestamptz
	`;
	return r;
}

export async function buildReport(sql, { env = process.env, now = new Date() } = {}) {
	const rates = e2bRates(env);
	const windows = [];
	for (const [label, days] of WINDOWS) {
		const r = await windowRow(sql, new Date(now.getTime() - days * 86_400_000).toISOString());
		windows.push({ label, ...r, computeUsd: e2bComputeUsd({ vcpuSeconds: r.vcpu_seconds, gibSeconds: r.gib_seconds }, rates) });
	}
	const total = await windowRow(sql, new Date(rates.grantedAt).toISOString());
	const computeUsd = e2bComputeUsd({ vcpuSeconds: total.vcpu_seconds, gibSeconds: total.gib_seconds }, rates);
	const proMonths = proMonthsSince(rates.grantedAt, now);
	const spentUsd = computeUsd + proMonths * rates.proMonthlyUsd;
	const remainingUsd = Math.max(0, rates.grantUsd - spentUsd);
	const monthlyBurn = windows[2].computeUsd + rates.proMonthlyUsd;
	return {
		rates,
		windows,
		sinceGrant: { ...total, computeUsd, proMonths, proUsd: proMonths * rates.proMonthlyUsd, spentUsd },
		remainingUsd,
		runwayMonths: monthlyBurn > 0 ? remainingUsd / monthlyBurn : null,
	};
}

const usd = (n) => `$${Number(n).toFixed(Math.abs(n) < 10 ? 4 : 2)}`;

export function formatReport(rep) {
	const lines = [];
	lines.push(`E2B sandbox usage (backend e2b). Rates: ${rep.rates.vcpuSecondUsd} USD/vCPU-s, ${rep.rates.gibSecondUsd} USD/GiB-s, Pro ${usd(rep.rates.proMonthlyUsd)}/month.`);
	lines.push('');
	lines.push('window      executions     ok  errors  VM hours  program hours  E2B compute  charged to users');
	for (const w of rep.windows) {
		lines.push(
			[
				w.label.padEnd(11),
				String(w.executions).padStart(10),
				String(w.succeeded).padStart(6),
				String(w.errored).padStart(7),
				(w.vm_seconds / 3600).toFixed(2).padStart(9),
				(w.program_seconds / 3600).toFixed(2).padStart(14),
				usd(w.computeUsd).padStart(12),
				usd(w.charged_usd).padStart(17),
			].join(''),
		);
	}
	const s = rep.sinceGrant;
	lines.push('');
	lines.push(
		`since the grant (${rep.rates.grantedAt}): ${s.executions} executions, compute ${usd(s.computeUsd)} + Pro ${s.proMonths} month(s) ${usd(s.proUsd)} = ${usd(s.spentUsd)} of ${usd(rep.rates.grantUsd)}`,
	);
	lines.push(`remaining: ${usd(rep.remainingUsd)}${rep.runwayMonths === null ? '' : `, about ${rep.runwayMonths.toFixed(1)} months at the last 30 days' rate`}`);
	lines.push('Estimates from our own ledger. The E2B dashboard (Usage) is the bill of record.');
	return lines.join('\n');
}
