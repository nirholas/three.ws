/**
 * Copy a classic material into its node twin without the console warning.
 *
 * three's NodeMaterial.copy walks every setter on the node material's
 * prototype chain and reads the same property off the source. One of those is
 * the deprecated `iridescenceThicknessRange` alias, and reading it off a
 * MeshPhysicalMaterial logs a deprecation warning on every page that swaps a
 * physical material for a node material. The alias only forwards to
 * `iridescenceThicknessMinimum` / `iridescenceThicknessMaximum`, which the
 * copy also walks, so hiding the alias from the copy loses nothing.
 */

const DEPRECATED_ALIASES = new Set(['iridescenceThicknessRange']);

/**
 * @template {import('three').Material} T
 * @param {T} node a NodeMaterial (MeshPhysicalNodeMaterial and friends)
 * @param {import('three').Material} source the classic material it replaces
 * @returns {T} `node`, with every property NodeMaterial.copy carries
 */
export function copyToNodeMaterial(node, source) {
	const view = new Proxy(source, {
		get(target, property) {
			return DEPRECATED_ALIASES.has(property) ? undefined : Reflect.get(target, property, target);
		},
	});
	return node.copy(view);
}
