// Who may do what in a workspace. One table; every route, MCP tool and UI gate
// asks `can(role, capability)` instead of comparing role strings.
//
//   owner   the account that created the workspace. Exactly one (schema enforced).
//           Manages the roster and invite links, renames and deletes the workspace.
//   editor  adds assets, publishes versions, edits metadata, archives, registers
//           and updates scene references.
//   viewer  searches, downloads and uses assets in a scene. Changes nothing.

export const WORKSPACE_ROLES = Object.freeze(['owner', 'editor', 'viewer']);

/** Roles an invite or a role change may hand out. Ownership is never handed out. */
export const ASSIGNABLE_ROLES = Object.freeze(['editor', 'viewer']);

export const CAPABILITIES = Object.freeze(['read', 'use', 'write', 'manage']);

const MATRIX = Object.freeze({
	owner: Object.freeze({ rank: 3, can: Object.freeze(new Set(['read', 'use', 'write', 'manage'])) }),
	editor: Object.freeze({ rank: 2, can: Object.freeze(new Set(['read', 'use', 'write'])) }),
	viewer: Object.freeze({ rank: 1, can: Object.freeze(new Set(['read', 'use'])) }),
});

export function can(role, capability) {
	return MATRIX[role]?.can.has(capability) === true;
}

export function rank(role) {
	return MATRIX[role]?.rank ?? 0;
}
