// The 2026-11-25 rollout of agent-sniper (revision agent-sniper-00041) went out
// through `gcloud run services update --image` and the new revision carried
// maxScale=1 but no minScale. The audit log shows the ReplaceService request
// itself omitted the annotation, so nothing kept an instance alive: Cloud Run
// scaled the worker to zero five minutes after boot and it stayed dead (no
// heartbeat, no feed) with live strategies configured. The worker holds a
// websocket feed and an in-process spend lock, so it must run exactly one
// always-on instance. The rollout pins that explicitly instead of trusting the
// previous revision's annotations to survive, and checks the result.
//
// It also carries the API's Cloud KMS custody settings: secret-box refuses to
// open a kms1 envelope on a process without WALLET_KMS_KEY, so a sniper rolled
// without it could not sign for any agent whose keys are sealed.
import { describe, it, expect } from 'vitest';
import {
	rolloutUpdateArgs,
	custodyEnvToCarry,
	scalingProblems,
} from '../scripts/lib/sniper-rollout-image.mjs';

const IMAGE = 'us-central1-docker.pkg.dev/aerial-vehicle-466722-p5/workers/agent-sniper@sha256:' + 'ba'.repeat(32);
const KEY = 'projects/aerial-vehicle-466722-p5/locations/us-central1/keyRings/wallet-custody/cryptoKeys/secret-box';

describe('sniper rollout scaling', () => {
	it('pins exactly one always-on instance on every image rollout', () => {
		const args = rolloutUpdateArgs({ service: 'agent-sniper', region: 'us-central1', image: IMAGE });
		expect(args.slice(0, 3)).toEqual(['run', 'services', 'update']);
		expect(args).toContain('agent-sniper');
		expect(args).toContain(`--image=${IMAGE}`);
		expect(args).toContain('--min-instances=1');
		expect(args).toContain('--max-instances=1');
		expect(args).toContain('--no-cpu-throttling');
	});

	it('never touches the running env unless custody settings must be carried', () => {
		const args = rolloutUpdateArgs({ service: 'agent-sniper', region: 'us-central1', image: IMAGE });
		expect(args.some((a) => a.startsWith('--update-env-vars') || a.startsWith('--set-env-vars'))).toBe(false);
	});

	it('carries the KMS custody settings with --update-env-vars, never --set-env-vars', () => {
		const args = rolloutUpdateArgs({
			service: 'agent-sniper',
			region: 'us-central1',
			image: IMAGE,
			envUpdates: { WALLET_KMS_KEY: KEY, WALLET_KMS_WRITES: 'all' },
		});
		expect(args).toContain(`--update-env-vars=WALLET_KMS_KEY=${KEY},WALLET_KMS_WRITES=all`);
		expect(args.some((a) => a.startsWith('--set-env-vars'))).toBe(false);
	});

	it('flags a revision that lost its minimum instance', () => {
		expect(scalingProblems({ 'autoscaling.knative.dev/maxScale': '1' })).toEqual([
			'minScale is unset (the worker scales to zero and stops trading and heartbeating)',
		]);
		expect(scalingProblems({ 'autoscaling.knative.dev/minScale': '1', 'autoscaling.knative.dev/maxScale': '1' })).toEqual([]);
		expect(scalingProblems({ 'autoscaling.knative.dev/minScale': '1', 'autoscaling.knative.dev/maxScale': '3' })).toEqual([
			'maxScale is 3, not 1 (two instances would each pass the daily budget check)',
		]);
	});
});

describe('sniper custody env carry', () => {
	it('copies the KMS key and write mode the API runs with when the sniper lacks them', () => {
		expect(custodyEnvToCarry({ api: { WALLET_KMS_KEY: KEY, WALLET_KMS_WRITES: 'all' }, sniper: {} })).toEqual({
			WALLET_KMS_KEY: KEY,
			WALLET_KMS_WRITES: 'all',
		});
	});

	it('changes nothing when the sniper already matches, or the API has no KMS key', () => {
		expect(custodyEnvToCarry({ api: { WALLET_KMS_KEY: KEY }, sniper: { WALLET_KMS_KEY: KEY } })).toEqual({});
		expect(custodyEnvToCarry({ api: {}, sniper: {} })).toEqual({});
	});

	it('carries the previous-key list so rows sealed under a retired key keep opening', () => {
		expect(custodyEnvToCarry({
			api: { WALLET_KMS_KEY: KEY, WALLET_KMS_KEY_PREVIOUS: 'projects/x/locations/y/keyRings/z/cryptoKeys/old' },
			sniper: { WALLET_KMS_KEY: KEY },
		})).toEqual({ WALLET_KMS_KEY_PREVIOUS: 'projects/x/locations/y/keyRings/z/cryptoKeys/old' });
	});
});
