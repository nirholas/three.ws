#!/usr/bin/env node
// Proves the browser upload path of the team asset store against REAL object
// storage: presigned PUT, ingest from the uploaded key, content-addressed copy,
// public URL. The database is an in-process Postgres (nothing touches production);
// the storage credentials come from the S3_* environment variables of the caller.
// Every object it writes is under a random workspaces/<uuid>/ prefix and is deleted
// before the script exits.
//
//   S3_ENDPOINT=... S3_BUCKET=... S3_PUBLIC_DOMAIN=... S3_ACCESS_KEY_ID=... \
//   S3_SECRET_ACCESS_KEY=... node scripts/asset-store-storage-proof.mjs
//
// With STORAGE_FALLBACK_BUCKET and GCP_SERVICE_ACCOUNT_JSON also set (production's
// values), a rejected R2 credential makes presignUpload sign a GCS URL, exactly as
// production does, and every helper below follows that path.
import http from 'node:http';

for (const k of ['S3_ENDPOINT', 'S3_BUCKET', 'S3_PUBLIC_DOMAIN', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']) {
	if (!String(process.env[k] || '').trim()) {
		console.error(`${k} is not set.`);
		process.exit(2);
	}
}
process.env.JWT_SECRET ||= 'asset-store-proof-only-secret-0123456789abcdef';
process.env.NODE_ENV = 'development';
process.env.CSRF_DISABLED = '1';
delete process.env.REDIS_URL;
delete process.env.UPSTASH_REDIS_REST_URL;

const { useIsolatedDb } = await import('./lib/isolated-db.mjs');
const { sql } = await useIsolatedDb();
const { createSession } = await import('../api/_lib/auth.js');
const workspaces = (await import('../api/workspaces/[...route].js')).default;
const r2 = await import('../api/_lib/r2.js');
const store = await import('../api/_lib/asset-store/store.js');

const [u] = await sql`insert into users (email, display_name) values ('storage-proof@example.invalid', 'Storage Proof') returning id`;
const cookie = await createSession({ userId: u.id, userAgent: 'storage-proof', ip: '127.0.0.1', recordActivity: false });
const server = http.createServer((req, res) => {
	req.query = Object.fromEntries(new URL(req.url, 'http://x').searchParams);
	Promise.resolve(workspaces(req, res)).catch((err) => { console.error(err); if (!res.headersSent) res.writeHead(500); res.end(); });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (path, init = {}) => {
	const res = await fetch(base + path, { ...init, headers: { cookie: `__Host-sid=${cookie}`, 'content-type': 'application/json', ...init.headers }, body: init.body ? JSON.stringify(init.body) : undefined });
	const json = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(`${init.method || 'GET'} ${path} -> ${res.status} ${JSON.stringify(json)}`);
	return json.data ?? json;
};

const created = [];
const result = {};
try {
	const SAMPLE = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/Box/glTF-Binary/Box.glb';
	const glb = new Uint8Array(await (await fetch(SAMPLE)).arrayBuffer());
	const { workspace } = await api('/api/workspaces', { method: 'POST', body: { name: 'storage proof (temporary)' } });
	const slot = await api(`/api/workspaces/${workspace.id}/uploads`, { method: 'POST', body: {} });
	created.push(slot.storage_key);
	result.upload_key = slot.storage_key;
	const put = await fetch(slot.upload_url, { method: slot.method, headers: slot.headers, body: glb });
	result.presigned_put_status = put.status;
	if (!put.ok) throw new Error(`presigned PUT answered ${put.status}`);
	result.uploaded_object_bytes = (await r2.headObject(slot.storage_key))?.ContentLength ?? null;

	const out = await api(`/api/workspaces/${workspace.id}/assets`, { method: 'POST', body: { name: 'Storage proof box', class: 'prop', license: 'CC0', source: { storage_key: slot.storage_key } } });
	const [row] = await sql`select version, storage_key, glb_url, size_bytes, sha256, polycount from workspace_asset_versions where asset_id = ${out.asset.id}`;
	result.version_row = { version: row.version, polycount: row.polycount, size_bytes: Number(row.size_bytes), glb_url: row.glb_url };
	if (row.storage_key) created.push(row.storage_key);
	const head = await r2.headObject(row.storage_key);
	result.content_object_bytes = head?.ContentLength ?? null;
	result.content_object_matches_upload = head?.ContentLength === glb.byteLength && Number(row.size_bytes) === glb.byteLength;
	result.temp_upload_removed_by_ingest = !(await r2.headObject(slot.storage_key).catch(() => null));
	const pub = await fetch(row.glb_url, { method: 'HEAD' });
	result.public_url_status = pub.status;
	const [{ n }] = await sql`select count(*)::int as n from workspace_asset_versions where asset_id = ${out.asset.id}`;
	result.version_rows = n;
	await store.deleteAssetRow(out.asset.id);
	const [{ left }] = await sql`select count(*)::int as left from workspace_assets where id = ${out.asset.id}`;
	result.asset_row_deleted = left === 0;
} finally {
	result.cleanup = [];
	for (const key of created) {
		const deleteError = await r2.deleteObject(key).then(() => null, (e) => String(e.message));
		const stillThere = Boolean(await r2.headObject(key).catch(() => null));
		result.cleanup.push({ key, still_there: stillThere, ...(stillThere && deleteError ? { error: deleteError } : {}) });
	}
	server.close();
	console.log(JSON.stringify(result, null, 2));
	process.exit(0);
}
