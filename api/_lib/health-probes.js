// The four probes behind GET /api/health: database, rpc, worker, wallet.
//
// Each probe reads the live subsystem gatherer (api/_lib/ops/subsystem-health.js)
// and adds one real check of its own where the gatherer has none: the wallet
// probe encrypts and decrypts a canary through the same secret box that guards
// every custodial agent key, because a misconfigured box is the failure that
// makes signup mint wallet-less agents. With WALLET_KMS_KEY set it also seals
// and opens a canary through that Cloud KMS key, since the default path stays on
// the env key in `opt-in` mode and would never notice a missing grant. The
// roll-up is the worst probe.

import { gatherSubsystemHealth } from './ops/subsystem-health.js';
import {
	encryptSecret,
	decryptSecret,
	walletKmsKey,
	walletKmsWriteMode,
	sealWithKmsKey,
	openWithKmsKey,
} from './secret-box.js';

const RANK = { ok: 0, unknown: 0, paused: 0, retired: 0, degraded: 1, down: 2 };

export function worstStatus(statuses) {
	let worst = 'ok';
	for (const s of statuses) if ((RANK[s] ?? 0) > RANK[worst]) worst = s;
	return worst;
}

function fold(name, parts) {
	const live = parts.filter(Boolean);
	if (!live.length) return { name, status: 'unknown', detail: 'no signal' };
	const status = worstStatus(live.map((p) => p.status));
	const bad = live.filter((p) => p.status === 'degraded' || p.status === 'down');
	return {
		name,
		status,
		detail: (bad.length ? bad : live).map((p) => `${p.label || p.name}: ${p.detail || p.status}`).join('; '),
		checks: live.map((p) => ({ name: p.name, status: p.status })),
	};
}

async function probeCustodyCanary() {
	const base = { name: 'secret_box', label: 'Custodial key encryption' };
	try {
		const canary = `health-${Date.now()}`;
		const back = await decryptSecret(await encryptSecret(canary));
		return back === canary ? { ...base, status: 'ok', detail: 'encrypt/decrypt round trip ok' } : { ...base, status: 'down', detail: 'decrypt returned different bytes' };
	} catch (err) {
		return { ...base, status: 'down', detail: `agent wallet keys cannot be sealed: ${err?.message || 'secret box error'}` };
	}
}

// /api/health is public, so the KMS round trip (two HSM operations) is cached
// for a minute: a flood of probes cannot run up KMS usage or quota.
const KMS_CANARY_TTL_MS = 60_000;
let kmsCanaryCache = null;

export function resetKmsCanaryCache() {
	kmsCanaryCache = null;
}

async function runKmsCanary(keyName) {
	const base = { name: 'secret_box_kms', label: 'Cloud KMS key custody' };
	// Opt-in: only owner-sealed agents depend on KMS. `all` (or an invalid mode,
	// which refuses every write): every new wallet does.
	let failed = 'down';
	try {
		if (walletKmsWriteMode() === 'opt-in') failed = 'degraded';
		const canary = `health-${Date.now()}`;
		const back = await openWithKmsKey(await sealWithKmsKey(canary, keyName), keyName);
		return back === canary
			? { ...base, status: 'ok', detail: 'seal/open round trip through Cloud KMS ok' }
			: { ...base, status: failed, detail: 'KMS envelope did not open to the sealed bytes' };
	} catch (err) {
		return { ...base, status: failed, detail: `HSM-sealed keys cannot be sealed or opened: ${err?.message || 'Cloud KMS error'}` };
	}
}

async function probeKmsCanary() {
	let keyName = null;
	try {
		keyName = walletKmsKey();
	} catch (err) {
		return { name: 'secret_box_kms', label: 'Cloud KMS key custody', status: 'down', detail: err?.message || 'WALLET_KMS_KEY is invalid' };
	}
	if (!keyName) return null;
	const now = Date.now();
	if (kmsCanaryCache && kmsCanaryCache.keyName === keyName && now < kmsCanaryCache.expiresAt) return kmsCanaryCache.result;
	const result = await runKmsCanary(keyName);
	kmsCanaryCache = { keyName, expiresAt: now + KMS_CANARY_TTL_MS, result };
	return result;
}

/** @returns {Promise<{ status: string, checked_at: string, probes: Record<string, object> }>} */
export async function gatherHealth() {
	const [health, canary, kmsCanary] = await Promise.all([gatherSubsystemHealth({ probeDb: true }), probeCustodyCanary(), probeKmsCanary()]);
	const by = Object.fromEntries(health.subsystems.map((s) => [s.name, s]));
	const probes = {
		database: fold('database', [by.database]),
		rpc: fold('rpc', [by.rpc_lanes, by.helius]),
		worker: fold('worker', [by.sniper]),
		wallet: fold('wallet', [canary, kmsCanary, by.three_token_rail]),
	};
	return {
		status: worstStatus(Object.values(probes).map((p) => p.status)),
		checked_at: new Date().toISOString(),
		probes,
	};
}
