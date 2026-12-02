// Operator CLIs that open custodial secrets sealed under Cloud KMS (secret-box
// with WALLET_KMS_KEY) run on a workstation, whose metadata identity has no
// rights on the production key. This routes secret-box's KMS calls through the
// operator's own gcloud login instead, refreshed before the hour-long token
// expires. Account: KMS_GCLOUD_ACCOUNT, else RESEAL_GCLOUD_ACCOUNT, else the
// active gcloud account. Runbook: docs/ops/wallet-kms.md.

import { execFileSync } from 'node:child_process';
import { ensureGcloudOnPath } from './gcloud-path.mjs';

const REFRESH_MS = 30 * 60 * 1000;

/** True when this process is configured to open KMS-sealed secrets. */
export function kmsConfigured(env = process.env) {
	return Boolean(env.WALLET_KMS_KEY || env.WALLET_KMS_KEY_PREVIOUS);
}

/** Install the gcloud token provider on secret-box. Returns the account used (or null for the active one). */
export async function useGcloudKmsToken({ account = process.env.KMS_GCLOUD_ACCOUNT || process.env.RESEAL_GCLOUD_ACCOUNT || null } = {}) {
	ensureGcloudOnPath();
	const { useOperatorKmsToken } = await import('../../api/_lib/secret-box.js');
	let token = null;
	let mintedAt = 0;
	useOperatorKmsToken(() => {
		if (!token || Date.now() - mintedAt > REFRESH_MS) {
			const args = ['auth', 'print-access-token', ...(account ? ['--account', account] : [])];
			token = execFileSync('gcloud', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
			mintedAt = Date.now();
		}
		return token;
	});
	return account;
}
