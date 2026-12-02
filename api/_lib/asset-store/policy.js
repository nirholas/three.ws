// Version policy: how a scene's reference to an asset resolves to a version.
//
// A reference is `{ policy, pinned_version, applied_version }` against an asset
// whose newest published version is `latest`.
//
//   latest  follows the asset. The scene shows `applied_version` until someone
//           applies the update; once a newer version exists the scene is offered
//           it (`update_available`). Applying sets `applied_version = latest`.
//   pinned  is held at `pinned_version`, always. A newer version is reported
//           (`newer_exists`) so the owner can choose to re-pin, but the scene is
//           never prompted to change by itself and `target` never moves.
//
// This is the same split USD makes between a reference to a fixed layer and one
// that tracks a published asset path. All functions are pure.

export const POLICIES = Object.freeze(['pinned', 'latest']);

export class PolicyError extends Error {
	constructor(code, message) {
		super(message);
		this.name = 'PolicyError';
		this.code = code;
	}
}

function positiveInt(n) {
	return Number.isInteger(n) && n >= 1;
}

/**
 * The version a reference should show right now.
 * @param {{ policy: string, pinned_version: number }} ref
 * @param {number} latest the asset's newest published version (0 when none)
 */
export function targetVersion(ref, latest) {
	if (!POLICIES.includes(ref?.policy)) throw new PolicyError('bad_policy', `policy must be one of ${POLICIES.join(', ')}`);
	if (!positiveInt(latest)) throw new PolicyError('no_versions', 'This asset has no published version yet.');
	if (ref.policy === 'latest') return latest;
	if (!positiveInt(ref.pinned_version)) throw new PolicyError('bad_pin', 'A pinned reference needs pinned_version of 1 or more.');
	if (ref.pinned_version > latest) throw new PolicyError('pin_missing', `Version ${ref.pinned_version} does not exist (newest is ${latest}).`);
	return ref.pinned_version;
}

/**
 * What a scene should be told about one reference.
 * @returns {{ target: number, applied: number, latest: number, state: 'current'|'update_available'|'repin_needed'|'newer_exists', needs_update: boolean }}
 *   `needs_update` is true whenever the scene is showing something other than `target`:
 *   a latest reference behind the asset, or a pinned reference whose applied version
 *   differs from its pin (a scene restored from an older save). `newer_exists` is
 *   information only.
 */
export function refStatus(ref, latest) {
	const target = targetVersion(ref, latest);
	const applied = ref.applied_version;
	if (applied !== target) {
		return { target, applied, latest, state: ref.policy === 'latest' ? 'update_available' : 'repin_needed', needs_update: true };
	}
	if (ref.policy === 'pinned' && latest > target) {
		return { target, applied, latest, state: 'newer_exists', needs_update: false };
	}
	return { target, applied, latest, state: 'current', needs_update: false };
}

/**
 * The reference after the user accepts the offered update. A latest reference
 * moves to the newest version. A pinned reference whose applied version drifted
 * goes back to its pin; one that is already on its pin is re-pinned to the newest
 * (the explicit "move my pin" action).
 */
export function applyUpdate(ref, latest) {
	const { target, state } = refStatus(ref, latest);
	if (ref.policy === 'latest') return { ...ref, applied_version: target };
	if (state === 'repin_needed') return { ...ref, applied_version: target };
	return { ...ref, pinned_version: latest, applied_version: latest };
}

/** Switch a reference's policy, keeping what it currently shows. */
export function setPolicy(ref, policy, latest) {
	if (!POLICIES.includes(policy)) throw new PolicyError('bad_policy', `policy must be one of ${POLICIES.join(', ')}`);
	if (policy === 'pinned') return { ...ref, policy, pinned_version: ref.applied_version };
	return { ...ref, policy, pinned_version: ref.pinned_version || latest };
}
