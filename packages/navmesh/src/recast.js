// Lazy loader for Recast/Detour (recast-navigation-js, MIT, WASM). Nothing
// imports @recast-navigation/* at module load: the first bake or query pulls
// it in, so a page that never bakes or walks never downloads it.

let loading = null;

/** Resolves { core, generators } once the WASM module is initialised. */
export function loadRecast() {
	if (!loading) {
		loading = (async () => {
			const [core, generators] = await Promise.all([
				import('@recast-navigation/core'),
				import('@recast-navigation/generators'),
			]);
			await core.init();
			return { core, generators };
		})();
		// A failed load (offline, blocked WASM) may succeed on a later try.
		loading.catch(() => {
			loading = null;
		});
	}
	return loading;
}
