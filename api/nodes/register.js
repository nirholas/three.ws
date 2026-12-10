// POST /api/nodes/register: register an inference node (phase 4 open network).
//
// The operator client (packages/node-operator) calls this once at boot. The
// node's Solana ed25519 public key IS its identity: registration is an
// idempotent upsert on that key, authenticated by an ed25519 signature over
// the domain-separated string `threews-node-register:{publicKey}:{registeredAt}`.
// Nobody else can register or re-register a key they cannot sign for.
//
// Body: { publicKey, label?, capabilities: [{capability, model}], registeredAt, signature, pq? }
// 200:  { ok: true, node: { id, publicKey, capabilities, pq?: { kid } } }
// 400:  malformed body  ·  401: bad signature  ·  409: pq_key_mismatch  ·  429: rate limited
//
// `pq` registers the node's ML-DSA-87 key (three.ws/pq-cosign/v1): { publicKey
// (base64url), proof (a node-register co-signature), signature (the node's
// ed25519 over the same statement) }. The first key a node registers is
// pinned; presenting a different one is 409 pq_key_mismatch (no rotation yet).
// Once pinned, every result receipt from that node must carry a co-signature
// under it (api/nodes/jobs/[id]/result.js). A node that registers no key keeps
// working exactly as before.

import { cors, error, json, method, readJson, wrap, rateLimited } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { registerNode, verifyNodePqRegistration, verifyNodeSignature } from '../_lib/inference-nodes.js';

const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

export default wrap(async (req, res) => {
	cors(req, res);
	if (!method(req, res, ['POST'])) return;
	const rl = await limits.nodeRegisterIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	let body;
	try {
		body = await readJson(req, 32_000);
	} catch {
		return error(res, 400, 'invalid_json', 'request body must be JSON');
	}

	const { publicKey, label, capabilities, registeredAt, signature, pq } = body || {};
	if (typeof publicKey !== 'string' || publicKey.length < 32 || publicKey.length > 44) {
		return error(res, 400, 'invalid_public_key', 'publicKey must be a base58 ed25519 key');
	}
	if (!Array.isArray(capabilities) || capabilities.length === 0) {
		return error(res, 400, 'invalid_capabilities', 'capabilities must be a non-empty array');
	}
	if (typeof registeredAt !== 'number' || Math.abs(Date.now() - registeredAt) > MAX_CLOCK_SKEW_MS) {
		return error(res, 400, 'stale_registration', 'registeredAt is missing or too far from server time');
	}
	if (typeof signature !== 'string' || !verifyNodeSignature(publicKey, `threews-node-register:${publicKey}:${registeredAt}`, signature)) {
		return error(res, 401, 'bad_signature', 'registration signature does not verify against publicKey');
	}

	let pqKey;
	if (pq !== undefined && pq !== null) {
		const checked = verifyNodePqRegistration({ publicKey, registeredAt, pq });
		if (!checked.ok) return error(res, checked.status, checked.code, checked.message);
		pqKey = { kid: checked.kid, publicKey: checked.publicKey };
	}

	const node = await registerNode({ publicKey, label, capabilities, pq: pqKey });
	if (pqKey && node.pq_kid !== pqKey.kid) {
		return error(
			res,
			409,
			'pq_key_mismatch',
			`this node already registered ML-DSA-87 key ${node.pq_kid}; keys cannot be replaced`,
		);
	}
	return json(res, 200, {
		ok: true,
		node: {
			id: node.public_key,
			publicKey: node.public_key,
			label: node.label,
			capabilities: node.capabilities,
			...(node.pq_kid ? { pq: { kid: node.pq_kid } } : {}),
		},
	});
});
