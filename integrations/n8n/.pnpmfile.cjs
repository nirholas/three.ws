// n8n-workflow lists zod 3.25.76 as both a dependency and a peer. pnpm satisfies
// the peer from @n8n/node-cli's zod 4, and n8n-workflow then crashes on zod 3
// APIs (z.string().ip) when `n8n-node lint` loads it. npm installs its own zod
// 3.25.76; dropping the duplicate peer makes pnpm do the same.
module.exports = {
	hooks: {
		readPackage(pkg) {
			if (pkg.name === 'n8n-workflow' && pkg.peerDependencies && pkg.dependencies && pkg.dependencies.zod) {
				delete pkg.peerDependencies.zod;
			}
			return pkg;
		},
	},
};
