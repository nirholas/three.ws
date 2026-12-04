import { afterEach, describe, expect, it } from 'vitest';

import { cacheDel, cacheSet } from '../api/_lib/cache.js';
import { GCP_PROJECT } from '../api/_lib/cloud-domains.js';
import { quotaStatus } from '../api/_lib/domains-service.js';

// Cloud Domains meters its daily quota per project. When the registrar moves to
// a new project, the counter and the exhausted flag the old project left behind
// must not block the new project's fresh quota.

function quotaDay(now = new Date()) {
	return new Date(now.getTime() - 7 * 3600_000).toISOString().slice(0, 10);
}

const day = quotaDay();
const written = [];
async function put(key, value) {
	written.push(key);
	await cacheSet(key, value, 600);
}

afterEach(async () => {
	while (written.length) await cacheDel(written.pop());
});

describe('domains quota is scoped to the registrar project', () => {
	it('ignores a flag and count left under the old unscoped keys', async () => {
		await put(`domains:quota-exhausted:${day}`, 1);
		await put(`domains:quota-used:${day}`, 726);
		const status = await quotaStatus();
		expect(status.exhausted).toBe(false);
		expect(status.used).toBe(0);
	});

	it('ignores a flag and count another project spent', async () => {
		await put(`domains:quota-exhausted:some-other-project:${day}`, 1);
		await put(`domains:quota-used:some-other-project:${day}`, 300);
		const status = await quotaStatus();
		expect(status.exhausted).toBe(false);
		expect(status.used).toBe(0);
	});

	it('honours the flag and count this project spent', async () => {
		await put(`domains:quota-exhausted:${GCP_PROJECT}:${day}`, 1);
		await put(`domains:quota-used:${GCP_PROJECT}:${day}`, 42);
		const status = await quotaStatus();
		expect(status.exhausted).toBe(true);
		expect(status.used).toBe(42);
	});
});
