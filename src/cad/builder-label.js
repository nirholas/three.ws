// The progress line for a part the kernel accepted, naming where it was built:
// the cad-forge worker on Cloud Run or a fresh E2B Firecracker microVM. The
// server sends `builder` and `builder_ms` on the `built` stage
// (api/_lib/cad/forge.js); an older server sends neither.

const BUILDERS = {
	cloudrun: 'on our Cloud Run builder',
	e2b: 'in its own E2B microVM',
};

export function builtStepText(event = {}) {
	const where = BUILDERS[event.builder];
	if (!where) return 'Kernel accepted the solid';
	const ms = Number(event.builder_ms);
	const took = Number.isFinite(ms) && ms > 0 ? `, ${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s` : '';
	return `Kernel accepted the solid (built ${where}${took})`;
}
