import { describe, it, expect } from 'vitest';
import { redactPublicHealth } from '../api/_lib/ops/public-redact.js';

describe('public health redaction', () => {
	it('drops service-account emails and upstream error bodies, keeps status and numbers', () => {
		const detail =
			'18445MB of 20992MB mark (88%). archive skipped: agent_onchain_events (gcs upload 403: {\n  "error": {\n    "message": "vercel-inference@aerial-vehicle-466722-p5.iam.gserviceaccount.com does not have storage.objects.create), next';
		const out = redactPublicHealth({ status: 'degraded', counts: { ok: 12 }, subsystems: [{ detail }] });
		const text = JSON.stringify(out);
		expect(text).not.toMatch(/gserviceaccount|aerial-vehicle|@/);
		expect(text).not.toContain('storage.objects.create');
		expect(out.status).toBe('degraded');
		expect(out.counts.ok).toBe(12);
		expect(out.subsystems[0].detail).toContain('18445MB of 20992MB mark (88%)');
		expect(out.subsystems[0].detail).toContain('), next');
	});
});

describe('public health wiring', () => {
	it('both public health handlers run their body through the redactor', async () => {
		const { readFile } = await import('node:fs/promises');
		for (const f of ['api/healthz.js', 'api/health.js']) {
			const src = await readFile(new URL(`../${f}`, import.meta.url), 'utf8');
			expect(src).toMatch(/redactPublicHealth\(/);
		}
	});
});
