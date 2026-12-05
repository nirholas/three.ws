#!/usr/bin/env node
// Stage everything the SAM 3D Body worker loads into the model-weights bucket,
// after the account owner has accepted the SAM License. One command:
//
//   HF_TOKEN=hf_... npm run stage:sam3d-body -- --accept-sam-license
//
// What it does, in order:
//   1. Refuses to run without --accept-sam-license. That flag is the owner saying
//      "I have read the SAM License and I accept it for this account". It is
//      never implied, never defaulted, and never set by CI.
//   2. Proves the token can read the gated repo by downloading a real file
//      (model_config.yaml) through /resolve/main/. The tree listing endpoint
//      answers 200 for gated repos with no token at all, so it proves nothing:
//      a 401 or 403 on the file means the licence has not been accepted for the
//      account behind the token, and the script prints the page to accept it on.
//   3. Streams every transitive model the pipeline loads, so the container never
//      reaches Hugging Face or the internet at runtime:
//        facebook/sam-3d-body-<variant>   SAM License, gated (model.ckpt, config, assets/mhr_model.pt)
//        ViTDet-H person detector         Apache-2.0 (detectron2 model zoo, dl.fbaipublicfiles.com)
//        Ruicheng/moge-2-vitl-normal      MIT (camera field of view)
//      into gs://<bucket>/sam3d-body/, skipping objects already at the right size.
//   4. Copies the SAM LICENSE and the MoGe and detectron2 licence texts next to
//      the weights, because each licence requires its text to travel with them.
//   5. Creates the Artifact Registry repository the worker image is pushed to.
//
// The token reaches curl through the environment, never argv, and is sent only
// to huggingface.co/facebook/... Options:
//   --variant X   dinov3 (default, 840M) or vith (631M)
//   --dry-run     print every file it would copy, change nothing
//   --bucket X    default three-ws-model-weights
//   --prefix X    default sam3d-body
//   --project X   default aerial-vehicle-466722-p5
//   --region X    default us-central1

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const VARIANTS = { dinov3: 'facebook/sam-3d-body-dinov3', vith: 'facebook/sam-3d-body-vith' };
export const LICENSE_URL = 'https://github.com/facebookresearch/sam-3d-body/blob/main/LICENSE';
export const HF = 'https://huggingface.co';
export const ACCESS_FILE = 'model_config.yaml';
export const AR_REPO = 'model-sam3d-body';

/** Ungated transitive models and licence texts. Sizes come from a HEAD request. */
export const EXTERNAL = [
	{
		label: 'ViTDet-H person detector (Apache-2.0)',
		url: 'https://dl.fbaipublicfiles.com/detectron2/ViTDet/COCO/cascade_mask_rcnn_vitdet_h/f328730692/model_final_f05665.pkl',
		path: 'vitdet/model_final_f05665.pkl',
	},
	{
		label: 'MoGe-2 ViT-L camera model (MIT)',
		url: `${HF}/Ruicheng/moge-2-vitl-normal/resolve/main/model.pt`,
		path: 'moge2/model.pt',
	},
	{
		label: 'detectron2 licence text (Apache-2.0)',
		url: 'https://raw.githubusercontent.com/facebookresearch/detectron2/main/LICENSE',
		path: 'licenses/detectron2-LICENSE',
	},
	{
		label: 'MoGe licence text (MIT)',
		url: 'https://raw.githubusercontent.com/microsoft/MoGe/main/LICENSE',
		path: 'licenses/MoGe-LICENSE',
	},
	{
		label: 'SAM 3D Body licence text (SAM License)',
		url: 'https://raw.githubusercontent.com/facebookresearch/sam-3d-body/main/LICENSE',
		path: 'LICENSE',
	},
];

export const accessUrl = (repo) => `${HF}/${repo}`;

export const LICENSE_SUMMARY = [
	'SAM License (Meta, last updated November 19, 2025). Read the full text: ' + LICENSE_URL,
	'  - Use, reproduce, modify and distribute are allowed, royalty-free, subject to the agreement.',
	'  - Anyone you give the SAM Materials to receives them under this same agreement, with a copy of it.',
	'  - Use must comply with Trade Controls (sanctions and export controls). You must not be a target of',
	'    them. No ITAR, military, warfare, nuclear, espionage or weapons end uses.',
	'  - No reverse engineering, decompiling or discovering the underlying components of the SAM Materials.',
	'  - Research publications that use the SAM Materials must acknowledge it.',
	'  - Provided as is, no warranty, no support, no liability.',
	'  - The weights are gated on Hugging Face by manual approval and are refused in comprehensively',
	'    sanctioned jurisdictions.',
];

/** Parse argv into options. Pure, so it is unit-tested. */
export function parseArgs(argv, env = {}) {
	const opts = {
		accept: false,
		dryRun: false,
		variant: 'dinov3',
		bucket: 'three-ws-model-weights',
		prefix: 'sam3d-body',
		project: 'aerial-vehicle-466722-p5',
		region: 'us-central1',
		token: env.HF_TOKEN || '',
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--accept-sam-license') opts.accept = true;
		else if (a === '--dry-run') opts.dryRun = true;
		else if (['--variant', '--bucket', '--prefix', '--project', '--region'].includes(a)) {
			const value = argv[++i];
			if (!value || value.startsWith('--')) throw new Error(`${a} needs a value`);
			opts[a.slice(2)] = value;
		} else throw new Error(`unknown option ${a}`);
	}
	if (!Object.hasOwn(VARIANTS, opts.variant)) throw new Error(`--variant must be one of ${Object.keys(VARIANTS).join(', ')}`);
	for (const key of ['bucket', 'prefix', 'project', 'region']) {
		if (!/^[a-z0-9][a-z0-9._-]*$/i.test(opts[key])) throw new Error(`--${key} has unexpected characters`);
	}
	return opts;
}

/**
 * Prove the token can read the gated repo by downloading a real file. Returns
 * { ok, status, reason }. 401 and 403 mean the licence has not been accepted for
 * the account behind the token (or the token is wrong); anything else that is
 * not a 2xx is a transient Hugging Face problem, reported separately so the
 * caller does not tell the owner to re-accept a licence they already accepted.
 * `base` is overridable so the check is tested against a real local HTTP server.
 */
export async function checkAccess(repo, token, { base = HF, fetchImpl = fetch } = {}) {
	const url = `${base}/${repo}/resolve/main/${ACCESS_FILE}`;
	let res;
	try {
		res = await fetchImpl(url, {
			headers: token ? { Authorization: `Bearer ${token}` } : {},
			redirect: 'follow',
		});
	} catch (err) {
		return { ok: false, status: 0, licence: false, reason: `could not reach Hugging Face: ${err.message}` };
	}
	try {
		await res.body?.cancel();
	} catch {
		/* the body is not needed, only the status */
	}
	if (res.status === 401 || res.status === 403) {
		return {
			ok: false,
			status: res.status,
			licence: true,
			reason: `${repo} refused ${token ? 'this token' : 'an anonymous request'} (HTTP ${res.status}): the licence has not been accepted for this account. Accept it at ${accessUrl(repo)}`,
		};
	}
	if (!res.ok) {
		return { ok: false, status: res.status, licence: false, reason: `Hugging Face answered HTTP ${res.status} for ${repo}; retry shortly` };
	}
	return { ok: true, status: res.status, licence: false, reason: '' };
}

/**
 * Turn the gated repo's file listing into copy-plan entries under <variant>/.
 * Every file the loader needs must be present or the upstream layout changed.
 * Pure, so it is unit-tested.
 */
export function planGated(siblings, variant, bucket, prefix) {
	const dest = `gs://${bucket}/${prefix}`;
	const plan = [];
	for (const s of siblings) {
		if (s.rfilename === '.gitattributes' || s.rfilename === 'README.md') continue;
		plan.push({ label: `${VARIANTS[variant]}/${s.rfilename}`, src: s.rfilename, size: s.size || 0, dest: `${dest}/${variant}/${s.rfilename}`, gated: true });
	}
	for (const required of ['model.ckpt', 'model_config.yaml', 'assets/mhr_model.pt']) {
		if (!plan.some((p) => p.src === required)) throw new Error(`${required} is not in the ${VARIANTS[variant]} listing; upstream layout changed`);
	}
	return plan;
}

export function planExternal(sizes, bucket, prefix) {
	return EXTERNAL.map((e, i) => ({ label: e.label, src: e.url, size: sizes[i] || 0, dest: `gs://${bucket}/${prefix}/${e.path}`, gated: false }));
}

function run(cmd, args, options = {}) {
	return spawnSync(cmd, args, { encoding: 'utf8', ...options });
}

async function headSize(url) {
	const res = await fetch(url, { method: 'HEAD', redirect: 'follow' });
	return res.ok ? Number(res.headers.get('content-length')) || 0 : 0;
}

async function main() {
	const opts = parseArgs(process.argv.slice(2), process.env);
	const repo = VARIANTS[opts.variant];
	console.log(LICENSE_SUMMARY.join('\n') + '\n');
	if (!opts.accept) {
		console.error(
			'Not staging: the SAM License has not been accepted.\n' +
				`1. Read it: ${LICENSE_URL}\n` +
				`2. Request access with your Hugging Face account (manual approval): ${accessUrl(repo)}\n` +
				'3. Re-run with --accept-sam-license once you accept it for this account.',
		);
		process.exit(2);
	}
	if (!opts.token) {
		console.error(`HF_TOKEN is not set. Create a read token for the account that accepted the licence at ${accessUrl(repo)} and re-run.`);
		process.exit(2);
	}

	const access = await checkAccess(repo, opts.token);
	if (!access.ok) {
		console.error(access.reason);
		process.exit(access.licence ? 2 : 1);
	}

	const listing = await fetch(`${HF}/api/models/${repo}?blobs=true`, { headers: { Authorization: `Bearer ${opts.token}` } });
	if (!listing.ok) {
		console.error(`Could not list ${repo} (HTTP ${listing.status}).`);
		process.exit(1);
	}
	const gated = planGated((await listing.json()).siblings || [], opts.variant, opts.bucket, opts.prefix);
	const sizes = await Promise.all(EXTERNAL.map((e) => headSize(e.url)));
	const plan = [...gated, ...planExternal(sizes, opts.bucket, opts.prefix)];
	const totalGb = plan.reduce((n, p) => n + p.size, 0) / 2 ** 30;
	console.log(`${plan.length} files, ${totalGb.toFixed(1)} GiB -> gs://${opts.bucket}/${opts.prefix}/`);
	if (opts.dryRun) {
		for (const p of plan) console.log(`would copy ${p.label} -> ${p.dest} (${p.size} bytes)`);
		return;
	}

	if (run('gcloud', ['--version']).status !== 0) {
		console.error('gcloud is not installed or not on PATH. Install the Google Cloud CLI and run `gcloud auth login`.');
		process.exit(1);
	}
	const repoCheck = run('gcloud', ['artifacts', 'repositories', 'describe', AR_REPO, `--location=${opts.region}`, `--project=${opts.project}`]);
	if (repoCheck.status !== 0) {
		console.log(`creating Artifact Registry repository ${AR_REPO}`);
		const created = run('gcloud', ['artifacts', 'repositories', 'create', AR_REPO, '--repository-format=docker', `--location=${opts.region}`, `--project=${opts.project}`], { stdio: 'inherit' });
		if (created.status !== 0) process.exit(1);
	}

	const remoteSize = (uri) => {
		const r = run('gcloud', ['storage', 'objects', 'describe', uri, '--format=value(size)']);
		return r.status === 0 ? r.stdout.trim() : '';
	};
	for (const p of plan) {
		if (p.size && remoteSize(p.dest) === String(p.size)) {
			console.log(`skip  ${p.dest}`);
			continue;
		}
		console.log(`copy  ${p.label} -> ${p.dest} (${p.size} bytes)`);
		const url = p.gated ? `${HF}/${repo}/resolve/main/${p.src.split('/').map(encodeURIComponent).join('/')}` : p.src;
		// The token goes only to the gated facebook/ repo, never to the ungated sources.
		const curl = p.gated ? 'curl -fsSL -H "Authorization: Bearer $HF_TOKEN" "$SRC"' : 'curl -fsSL "$SRC"';
		const piped = run('bash', ['-o', 'pipefail', '-c', `${curl} | gcloud storage cp - "$DEST" --quiet`], {
			stdio: ['ignore', 'inherit', 'inherit'],
			env: { ...process.env, HF_TOKEN: opts.token, SRC: url, DEST: p.dest },
		});
		if (piped.status !== 0) {
			console.error(`FAIL  ${p.dest}: copy exited ${piped.status}`);
			process.exit(1);
		}
		const got = remoteSize(p.dest);
		if (p.size && got !== String(p.size)) {
			console.error(`FAIL  ${p.dest}: expected ${p.size} bytes, bucket has ${got || 'none'}`);
			process.exit(1);
		}
	}

	console.log(
		`\nSAM 3D Body (${opts.variant}) and its detector and camera models staged at gs://${opts.bucket}/${opts.prefix}/.\n` +
			'Next: build and deploy the worker (see workers/model-sam3d-body/README.md):\n' +
			'  gcloud builds submit --config workers/model-sam3d-body/cloudbuild.yaml --substitutions=SHORT_SHA=manual$(date +%s) .',
	);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	main().catch((err) => {
		console.error(err.message || err);
		process.exit(1);
	});
}
