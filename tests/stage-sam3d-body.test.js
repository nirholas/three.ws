import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs, planGated, planExternal, checkAccess, EXTERNAL, ACCESS_FILE } from '../scripts/stage-sam3d-body.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const SCRIPT = resolve(ROOT, 'scripts/stage-sam3d-body.mjs');

describe('stage-sam3d-body', () => {
	it('refuses to stage until the SAM License is explicitly accepted', () => {
		const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', env: { PATH: process.env.PATH, HF_TOKEN: 'hf_x' } });
		expect(r.status).toBe(2);
		expect(r.stderr).toMatch(/SAM License has not been accepted/);
		expect(r.stderr).toMatch(/huggingface\.co\/facebook\/sam-3d-body-dinov3/);
		expect(r.stdout).toMatch(/Trade Controls/);
	});

	it('refuses without a token even when the licence is accepted', () => {
		const r = spawnSync(process.execPath, [SCRIPT, '--accept-sam-license'], { encoding: 'utf8', env: { PATH: process.env.PATH } });
		expect(r.status).toBe(2);
		expect(r.stderr).toMatch(/HF_TOKEN is not set/);
	});

	it('parses options and rejects unknown or malformed ones', () => {
		const o = parseArgs(['--accept-sam-license', '--dry-run', '--bucket', 'b1', '--variant', 'vith'], { HF_TOKEN: 't' });
		expect(o).toMatchObject({ accept: true, dryRun: true, bucket: 'b1', prefix: 'sam3d-body', variant: 'vith', token: 't' });
		expect(parseArgs([], {})).toMatchObject({ accept: false, variant: 'dinov3' });
		expect(() => parseArgs(['--nope'])).toThrow(/unknown option/);
		expect(() => parseArgs(['--bucket'])).toThrow(/needs a value/);
		expect(() => parseArgs(['--variant', 'huge'])).toThrow(/--variant must be one of/);
		expect(() => parseArgs(['--bucket', 'a;rm -rf /'])).toThrow(/unexpected characters/);
	});

	it('plans the gated files under the variant and skips repo chrome', () => {
		const plan = planGated(
			[
				{ rfilename: '.gitattributes' },
				{ rfilename: 'README.md', size: 5 },
				{ rfilename: 'model.ckpt', size: 3000 },
				{ rfilename: 'model_config.yaml', size: 50 },
				{ rfilename: 'assets/mhr_model.pt', size: 700 },
			],
			'dinov3',
			'bk',
			'sam3d-body',
		);
		expect(plan.map((p) => p.dest)).toEqual([
			'gs://bk/sam3d-body/dinov3/model.ckpt',
			'gs://bk/sam3d-body/dinov3/model_config.yaml',
			'gs://bk/sam3d-body/dinov3/assets/mhr_model.pt',
		]);
		expect(plan.every((p) => p.gated)).toBe(true);
	});

	it('fails loudly when upstream drops a file the loader needs', () => {
		expect(() => planGated([{ rfilename: 'model.ckpt', size: 1 }, { rfilename: 'model_config.yaml', size: 1 }], 'vith', 'bk', 'p')).toThrow(/assets\/mhr_model\.pt/);
	});

	it('plans the ungated detector, camera model and licence texts without a token', () => {
		const plan = planExternal(EXTERNAL.map(() => 1), 'bk', 'sam3d-body');
		const dests = plan.map((p) => p.dest);
		expect(dests).toContain('gs://bk/sam3d-body/vitdet/model_final_f05665.pkl');
		expect(dests).toContain('gs://bk/sam3d-body/moge2/model.pt');
		expect(dests).toContain('gs://bk/sam3d-body/LICENSE');
		expect(plan.every((p) => !p.gated)).toBe(true);
	});
});

describe('checkAccess downloads a real file, not the tree listing', () => {
	const seen = [];
	let server;
	let base;
	beforeAll(async () => {
		server = createServer((req, res) => {
			seen.push({ url: req.url, auth: req.headers.authorization || '' });
			if (req.url.startsWith('/api/models/')) {
				// The listing is public for gated repos: it must never decide access.
				res.writeHead(200, { 'content-type': 'application/json' });
				res.end('{"siblings":[]}');
				return;
			}
			const repo = req.url.split('/resolve/')[0];
			if (repo === '/facebook/accepted') {
				if (req.headers.authorization === 'Bearer good') {
					res.writeHead(200);
					res.end('model: sam3d');
				} else {
					res.writeHead(401);
					res.end('{"error":"Invalid credentials"}');
				}
			} else if (repo === '/facebook/not-accepted') {
				res.writeHead(403);
				res.end('{"error":"Access to model is restricted. You must have access to it and be authenticated"}');
			} else if (repo === '/facebook/flaky') {
				res.writeHead(503);
				res.end('busy');
			} else {
				res.writeHead(404);
				res.end();
			}
		});
		await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
		base = `http://127.0.0.1:${server.address().port}`;
	});
	afterAll(() => new Promise((ok) => server.close(ok)));

	it('passes when the account can fetch the file, requesting resolve/main and not the listing', async () => {
		const r = await checkAccess('facebook/accepted', 'good', { base });
		expect(r.ok).toBe(true);
		expect(seen.at(-1)).toEqual({ url: `/facebook/accepted/resolve/main/${ACCESS_FILE}`, auth: 'Bearer good' });
		expect(seen.some((s) => s.url.startsWith('/api/models/'))).toBe(false);
	});

	it('reads 403 as licence not accepted and prints the page to accept it on', async () => {
		const r = await checkAccess('facebook/not-accepted', 'good', { base });
		expect(r).toMatchObject({ ok: false, status: 403, licence: true });
		expect(r.reason).toMatch(/licence has not been accepted/);
		expect(r.reason).toMatch(/huggingface\.co\/facebook\/not-accepted/);
	});

	it('reads 401 (wrong token or no access) as licence not accepted', async () => {
		const r = await checkAccess('facebook/accepted', 'wrong', { base });
		expect(r).toMatchObject({ ok: false, status: 401, licence: true });
	});

	it('does not tell the owner to re-accept when Hugging Face is just failing', async () => {
		const r = await checkAccess('facebook/flaky', 'good', { base });
		expect(r).toMatchObject({ ok: false, status: 503, licence: false });
		expect(r.reason).not.toMatch(/licence/);
	});

	it('reports an unreachable host without throwing', async () => {
		const r = await checkAccess('facebook/x', 'good', { base: 'http://127.0.0.1:1' });
		expect(r).toMatchObject({ ok: false, status: 0, licence: false });
		expect(r.reason).toMatch(/could not reach/);
	});

	it('a listing that answers 200 anonymously proves nothing: the check still fails without a token', async () => {
		const r = await checkAccess('facebook/accepted', '', { base });
		expect(r.ok).toBe(false);
		expect(r.licence).toBe(true);
	});
});

describe('workers/model-sam3d-body build files', () => {
	const read = (f) => readFileSync(resolve(ROOT, 'workers/model-sam3d-body', f), 'utf8');

	it('cloudbuild pins both service accounts, scales to zero, serialises requests and never replaces the env set', () => {
		const y = read('cloudbuild.yaml');
		expect(y).toMatch(/serviceAccount: projects\/aerial-vehicle-466722-p5\/serviceAccounts\/three-ws-build@/);
		expect(y).toMatch(/_RUN_SA: avatar-reconstruction-sa@/);
		expect(y).toMatch(/_MIN_INSTANCES: "0"/);
		expect(y).toMatch(/--concurrency=1/);
		expect(y).toMatch(/--no-gpu-zonal-redundancy/);
		expect(y).toMatch(/--update-env-vars=/);
		expect(y).not.toMatch(/--set-env-vars/);
		expect(y).toMatch(/WEIGHTS_ROOT=\/weights\/sam3d-body/);
	});

	it('Dockerfile bakes no weights, forces the TorchScript MHR path, runs non-root and copies every module', () => {
		const d = read('Dockerfile');
		expect(d).toMatch(/MOMENTUM_ENABLED=0/);
		expect(d).toMatch(/USER worker/);
		expect(d).toMatch(/facebookresearch_dinov3_main/);
		expect(d).not.toMatch(/huggingface-cli download|hf_hub_download|HF_TOKEN/);
		for (const f of ['worker_security.py', 'storage_backend.py', 'request_policy.py', 'image_quality.py', 'mhr_output.py', 'pipeline.py', 'main.py', 'entrypoint.sh']) {
			expect(d).toContain(f);
		}
	});

	it('entrypoint refuses to start without every staged asset', () => {
		const e = read('entrypoint.sh');
		for (const f of ['model.ckpt', 'model_config.yaml', 'assets/mhr_model.pt', 'vitdet/model_final_f05665.pkl', 'moge2/model.pt']) {
			expect(e).toContain(f);
		}
		expect(e).toMatch(/exit 1/);
	});
});
