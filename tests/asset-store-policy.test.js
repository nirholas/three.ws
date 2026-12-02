// Version policy for scene references to workspace assets (api/_lib/asset-store/policy.js).
import { describe, it, expect } from 'vitest';
import { targetVersion, refStatus, applyUpdate, setPolicy, PolicyError } from '../api/_lib/asset-store/policy.js';
import { can, rank, ASSIGNABLE_ROLES } from '../api/_lib/asset-store/roles.js';

const latestRef = (applied) => ({ policy: 'latest', pinned_version: null, applied_version: applied });
const pinnedRef = (pin, applied = pin) => ({ policy: 'pinned', pinned_version: pin, applied_version: applied });

describe('targetVersion', () => {
	it('a latest reference targets the newest version', () => {
		expect(targetVersion(latestRef(1), 4)).toBe(4);
	});
	it('a pinned reference stays on its pin however many versions follow', () => {
		expect(targetVersion(pinnedRef(2), 9)).toBe(2);
	});
	it('refuses a pin that does not exist, a missing pin, an unknown policy and an empty asset', () => {
		expect(() => targetVersion(pinnedRef(5), 3)).toThrow(expect.objectContaining({ code: 'pin_missing' }));
		expect(() => targetVersion({ policy: 'pinned', applied_version: 1 }, 3)).toThrow(expect.objectContaining({ code: 'bad_pin' }));
		expect(() => targetVersion({ policy: 'newest' }, 3)).toThrow(expect.objectContaining({ code: 'bad_policy' }));
		expect(() => targetVersion(latestRef(1), 0)).toThrow(PolicyError);
	});
});

describe('refStatus', () => {
	it('latest at the newest version is current', () => {
		expect(refStatus(latestRef(3), 3)).toMatchObject({ state: 'current', needs_update: false, target: 3 });
	});
	it('latest behind the asset is offered the update', () => {
		expect(refStatus(latestRef(1), 3)).toMatchObject({ state: 'update_available', needs_update: true, target: 3, applied: 1, latest: 3 });
	});
	it('pinned with a newer version only reports that one exists, never prompts', () => {
		expect(refStatus(pinnedRef(2), 5)).toMatchObject({ state: 'newer_exists', needs_update: false, target: 2 });
	});
	it('pinned but showing another version (a restored older save) needs repair', () => {
		expect(refStatus(pinnedRef(3, 1), 3)).toMatchObject({ state: 'repin_needed', needs_update: true, target: 3 });
	});
});

describe('applyUpdate', () => {
	it('moves a latest reference to the newest version', () => {
		expect(applyUpdate(latestRef(1), 4)).toMatchObject({ policy: 'latest', applied_version: 4 });
	});
	it('puts a drifted pinned reference back on its pin', () => {
		expect(applyUpdate(pinnedRef(2, 1), 4)).toMatchObject({ pinned_version: 2, applied_version: 2 });
	});
	it('re-pins a pinned reference that is on its pin to the newest version', () => {
		expect(applyUpdate(pinnedRef(2), 4)).toMatchObject({ pinned_version: 4, applied_version: 4 });
	});
	it('does not mutate its input', () => {
		const ref = latestRef(1);
		applyUpdate(ref, 4);
		expect(ref.applied_version).toBe(1);
	});
});

describe('setPolicy', () => {
	it('pinning keeps what the scene shows now', () => {
		expect(setPolicy(latestRef(2), 'pinned', 5)).toMatchObject({ policy: 'pinned', pinned_version: 2, applied_version: 2 });
	});
	it('switching to latest keeps the applied version so the update is still offered', () => {
		const next = setPolicy(pinnedRef(2), 'latest', 5);
		expect(next).toMatchObject({ policy: 'latest', applied_version: 2 });
		expect(refStatus(next, 5).state).toBe('update_available');
	});
	it('rejects an unknown policy', () => {
		expect(() => setPolicy(latestRef(1), 'newest', 2)).toThrow(PolicyError);
	});
});

describe('roles', () => {
	it('viewers read and use only; editors also write; only the owner manages', () => {
		expect(['read', 'use', 'write', 'manage'].map((c) => can('viewer', c))).toEqual([true, true, false, false]);
		expect(['read', 'use', 'write', 'manage'].map((c) => can('editor', c))).toEqual([true, true, true, false]);
		expect(['read', 'use', 'write', 'manage'].map((c) => can('owner', c))).toEqual([true, true, true, true]);
	});
	it('unknown roles can do nothing and ownership is never assignable', () => {
		expect(can('guest', 'read')).toBe(false);
		expect(rank('guest')).toBe(0);
		expect(ASSIGNABLE_ROLES).not.toContain('owner');
	});
});
