// Downloads the public reference USD assets the /usd viewer test opens (Apple Quick Look
// sample USDZ files, NVIDIA SimReady Assets stages) into a cache directory and prints the
// directory. SimReady stages are fetched without their 4K textures and MDL sources (about 80 MB
// each): geometry, composition and units are what the viewer test asserts. The assets are not committed: they are fetched at test time from their publishers.
//   node scripts/usd-fetch-reference-assets.mjs [--dir=<cache dir>]
import { mkdir, writeFile, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';

export const APPLE = [
	{ id: 'apple-baseball', url: 'https://developer.apple.com/quick-look-gallery/models/baseball/ball_baseball_realistic.usdz' },
	{ id: 'apple-baseball-glove', url: 'https://developer.apple.com/quick-look-gallery/models/baseball-glove/glove_baseball_mtl_variant.usdz' },
	{ id: 'apple-biplane', url: 'https://developer.apple.com/quick-look-gallery/models/biplane/toy_biplane_realistic.usdz' },
];
export const SIMREADY = [
	{ id: 'simready-eyeglasses', asset: 'accessory_eyeglasses_a01', root: 'sm_accessory_eyeglasses_a01_01.usd' },
	{ id: 'simready-tv', asset: 'TV_a01', root: 'sm_TV_a01_01.usd' },
	{ id: 'simready-iv-pole', asset: 'IV_pole_a01', root: 'sm_IV_pole_a01_01.usd' },
];
const HF = 'https://huggingface.co';
const DATASET = 'nvidia/simready-assets';

async function get(url) {
	const res = await fetch(url, { redirect: 'follow' });
	if (!res.ok) throw new Error(`${url} answered HTTP ${res.status}`);
	return Buffer.from(await res.arrayBuffer());
}

async function exists(path) {
	try {
		return (await stat(path)).size > 0;
	} catch {
		return false;
	}
}

async function cached(path, url) {
	if (await exists(path)) return;
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, await get(url));
}

export async function fetchReferenceAssets(dir) {
	for (const a of APPLE) await cached(join(dir, a.id, a.url.split('/').pop()), a.url);
	for (const s of SIMREADY) {
		const listing = JSON.parse((await get(`${HF}/api/datasets/${DATASET}/tree/main/${s.asset}/simready_usd?recursive=true`)).toString());
		for (const f of listing) {
			if (f.type !== 'file' || f.path.split('/').some((seg) => seg.startsWith('.')) || /\/(source_assets|Textures)\//.test(f.path)) continue;
			const rel = f.path.slice(`${s.asset}/simready_usd/`.length);
			await cached(join(dir, s.id, 'simready_usd', rel), `${HF}/datasets/${DATASET}/resolve/main/${f.path}`);
		}
	}
	return dir;
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const arg = process.argv.find((a) => a.startsWith('--dir='));
	const dir = arg ? arg.slice(6) : join(tmpdir(), 'threews-usd-reference-assets');
	console.log(await fetchReferenceAssets(dir));
}
