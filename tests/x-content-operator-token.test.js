// `npm run x:content -- review` runs the AI editor on Vertex. Off Cloud Run the
// only identity gcp-auth.js finds is this machine's metadata server, whose token
// lacks the cloud-platform scope, so every local review died with "Vertex 403:
// Request had insufficient authentication scopes" (e2b-startups-hype,
// 2026-12-10). Model-calling commands sign as the operator's gcloud account off
// Cloud Run, the way the backfill CLIs already do.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { operatorSigningReason, signAsOperatorOffCloudRun } from '../scripts/lib/operator-gcp-token.mjs';

describe('operatorSigningReason', () => {
	it('signs as the operator on a workstation with no service-account key', () => {
		expect(operatorSigningReason({})).toBe(null);
	});

	it('keeps the platform identity on Cloud Run and when a service-account key is configured', () => {
		expect(operatorSigningReason({ K_SERVICE: 'three-ws-api' })).toMatch(/Cloud Run/);
		expect(operatorSigningReason({ GCP_SERVICE_ACCOUNT_JSON: '{"client_email":"x"}' })).toMatch(/service-account/);
		expect(operatorSigningReason({ GCP_SERVICE_ACCOUNT_JSON: '""' })).toBe(null);
	});
});

describe('signAsOperatorOffCloudRun', () => {
	it('registers the gcloud token source off Cloud Run', () => {
		const register = vi.fn();
		expect(signAsOperatorOffCloudRun({}, { register })).toBe(true);
		expect(register).toHaveBeenCalledOnce();
	});

	it('leaves the model chain to fall through when gcloud has no login', () => {
		const register = vi.fn(() => { throw new Error('gcloud auth print-access-token failed (no login)'); });
		expect(signAsOperatorOffCloudRun({}, { register })).toBe(false);
	});

	it('does nothing on Cloud Run', () => {
		const register = vi.fn();
		expect(signAsOperatorOffCloudRun({ K_SERVICE: 'three-ws-api' }, { register })).toBe(false);
		expect(register).not.toHaveBeenCalled();
	});
});

describe('x-content CLI', () => {
	it('signs model calls as the operator for the commands that run the AI editor', () => {
		const source = readFileSync(new URL('../scripts/x-content.mjs', import.meta.url), 'utf8');
		expect(source).toMatch(/import \{ signAsOperatorOffCloudRun \} from '\.\/lib\/operator-gcp-token\.mjs'/);
		const wiring = source.match(/MODEL_COMMANDS = new Set\(\[([^\]]+)\]\)/);
		expect(wiring).not.toBe(null);
		for (const name of ['review', 'advance']) expect(wiring[1]).toContain(`'${name}'`);
		expect(source).toMatch(/if \(MODEL_COMMANDS\.has\(command\)\) signAsOperatorOffCloudRun\(\)/);
	});
});
