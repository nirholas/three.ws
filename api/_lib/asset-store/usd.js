// OpenUSD export of a scene that uses workspace assets.
//
// Every distinct asset version becomes a small package:
//
//   assets/<slug>_<id8>/v<N>/asset.usda      wrapper layer. defaultPrim "Asset", carries
//                                            the asset id, version, license and attribution
//                                            as customData and loads the geometry as a payload
//   assets/<slug>_<id8>/v<N>/geometry.usda   the GLB's meshes and materials (glb.js)
//   assets/<slug>_<id8>/v<N>/textures/...    the textures the geometry layer names
//
// and the scene stage, `scene.usda`, places each instance as a USD reference to
// the wrapper:
//
//   def Xform "Chair" ( prepend references = @./assets/.../v3/asset.usda@ ) { transform }
//
// so a viewer can load the stage with payloads unloaded (placement only), load a
// single asset's payload, or swap a version by pointing the reference at another
// wrapper. Nothing is flattened. Y is up, units are meters, as in the glTF.

import { zipSync } from 'fflate';
import { glbToUsd, primName } from './glb.js';

const f = (n) => (Math.abs(n) < 1e-9 ? '0' : String(Math.round(n * 1e6) / 1e6));
const q = (s) => JSON.stringify(String(s));

const slug = (s) =>
	String(s || 'asset')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '_')
		.replace(/^_+|_+$/g, '')
		.slice(0, 40) || 'asset';

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function matrixLiteral(m) {
	const a = Array.isArray(m) && m.length === 16 && m.every(Number.isFinite) ? m : IDENTITY;
	return `(${[0, 4, 8, 12].map((o) => `(${[0, 1, 2, 3].map((k) => f(a[o + k])).join(', ')})`).join(', ')})`;
}

function customData(entries, depth = 1) {
	const t = '\t'.repeat(depth);
	const lines = Object.entries(entries)
		.filter(([, v]) => v !== undefined && v !== null && v !== '')
		.map(([k, v]) => (typeof v === 'number' ? `${t}\tint ${k} = ${v}` : `${t}\tstring ${k} = ${q(v)}`));
	return `${t}customData = {\n${lines.join('\n')}\n${t}}`;
}

/** Wrapper layer for one asset version: identity in customData, geometry as a payload. */
export function assetWrapperUsda({ asset, version }) {
	return [
		'#usda 1.0',
		'(',
		'\tdefaultPrim = "Asset"',
		'\tmetersPerUnit = 1',
		'\tupAxis = "Y"',
		`\tdoc = ${q(`${asset.name}, version ${version.version} (${version.label || 'unlabeled'}). Geometry loads as a payload.`)}`,
		')',
		'',
		'def Xform "Asset" (',
		'\tkind = "component"',
		customData({
			threewsAssetId: asset.id,
			threewsAssetVersion: version.version,
			threewsAssetName: asset.name,
			threewsAssetClass: asset.class,
			threewsLicense: version.license,
			threewsAttribution: version.attribution,
			threewsSha256: version.sha256,
		}),
		'\tprepend payload = @./geometry.usda@',
		')',
		'{',
		'}',
		'',
	].join('\n');
}

/** Folder of one asset version inside the export. */
export function versionDir(asset, version) {
	return `assets/${slug(asset.name)}_${String(asset.id).replace(/-/g, '').slice(0, 8)}/v${version.version}`;
}

/**
 * Build the files of a scene export.
 *
 * @param {object} p
 * @param {string} p.title
 * @param {Array<{ name?: string, asset: object, version: object, policy?: string, matrix?: number[] }>} p.instances
 *   `version` is the resolved row (policy already applied by the caller).
 * @param {(version: object) => Promise<Uint8Array>} p.loadGlb  bytes of a version's GLB
 * @returns {Promise<{ files: Record<string, string|Uint8Array>, report: object }>}
 */
export async function buildSceneUsd({ title, instances, loadGlb }) {
	if (!Array.isArray(instances) || !instances.length) throw new Error('A scene export needs at least one instance.');
	const files = {};
	const wrappers = new Map();
	const report = { assets: [], instances: instances.length, triangles: 0 };

	for (const inst of instances) {
		const key = `${inst.asset.id}@${inst.version.version}`;
		if (wrappers.has(key)) continue;
		const dir = versionDir(inst.asset, inst.version);
		const geo = await glbToUsd(await loadGlb(inst.version), { rootName: 'Asset' });
		files[`${dir}/geometry.usda`] = geo.usda;
		for (const t of geo.textures) files[`${dir}/${t.path}`] = t.data;
		files[`${dir}/asset.usda`] = assetWrapperUsda(inst);
		wrappers.set(key, `./${dir}/asset.usda`);
		report.assets.push({ asset_id: inst.asset.id, name: inst.asset.name, version: inst.version.version, triangles: geo.stats.triangles, license: inst.version.license });
		report.triangles += geo.stats.triangles;
	}

	const taken = new Set();
	const prims = instances.map((inst) => {
		const name = primName(inst.name || inst.asset.name, taken);
		const ref = wrappers.get(`${inst.asset.id}@${inst.version.version}`);
		return [
			`\t\tdef Xform ${q(name)} (`,
			`\t\t\tprepend references = @${ref}@`,
			customData({ threewsAssetId: inst.asset.id, threewsAssetVersion: inst.version.version, threewsPolicy: inst.policy }, 3),
			`\t\t)`,
			`\t\t{`,
			`\t\t\tmatrix4d xformOp:transform = ${matrixLiteral(inst.matrix)}`,
			`\t\t\tuniform token[] xformOpOrder = ["xformOp:transform"]`,
			`\t\t}`,
		].join('\n');
	});

	files['scene.usda'] = [
		'#usda 1.0',
		'(',
		'\tdefaultPrim = "World"',
		'\tmetersPerUnit = 1',
		'\tupAxis = "Y"',
		`\tdoc = ${q(`${title || 'Scene'}: ${instances.length} instance(s) of ${report.assets.length} asset version(s), each a USD reference to its asset layer.`)}`,
		')',
		'',
		'def Xform "World"',
		'{',
		'\tdef Scope "Assets"',
		'\t{',
		prims.join('\n'),
		'\t}',
		'}',
		'',
	].join('\n');
	return { files, report };
}

/** Pack the files into one zip (scene.usda at the top level). */
export function zipFiles(files) {
	const enc = new TextEncoder();
	const entries = {};
	for (const [path, data] of Object.entries(files)) entries[path] = typeof data === 'string' ? enc.encode(data) : data;
	return zipSync(entries, { level: 6 });
}
