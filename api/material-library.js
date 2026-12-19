// /api/material-library: the signed-in user's saved Scene Studio material graphs.
//
//   GET    /api/material-library?q=       list (graphs included), newest edit first
//   POST   /api/material-library          { name, tags?, graph, thumbnail? } -> saved material
//   PATCH  /api/material-library          { id, name?, tags?, graph?, thumbnail? }
//   DELETE /api/material-library?id=      remove one
//
// Owner-scoped throughout (api/_lib/material-graph-store.js). Signed out, every
// method answers 401 sign_in_required with where to sign in.

import { cors, json, method, wrap, readJson, rateLimited } from './_lib/http.js';
import { limits } from './_lib/rate-limit.js';
import { getRequestUser } from './_lib/auth.js';
import { signInRequired } from './_lib/creator-account.js';
import { listMaterials, getMaterial, saveMaterial, updateMaterial, deleteMaterial, MaterialLibraryError } from './_lib/material-graph-store.js';

const BODY_LIMIT = 2_400_000; // a graph with texture images (validated to 2 MB) plus a thumbnail

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,PATCH,DELETE,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST', 'PATCH', 'DELETE'])) return;
	const user = await getRequestUser(req, res);
	if (!user) return signInRequired(res, { action: 'save materials to your library' });
	const url = new URL(req.url, 'http://localhost');
	res.setHeader('cache-control', 'private, no-store');

	try {
		if (req.method === 'GET') {
			const read = await limits.materialLibraryRead(`user:${user.id}`);
			if (!read.success) return rateLimited(res, read, 'Too many library requests. Try again shortly.');
			const id = url.searchParams.get('id');
			if (id !== null) return json(res, 200, { material: await getMaterial(user.id, id) });
			const materials = await listMaterials(user.id, { q: url.searchParams.get('q') || '' });
			return json(res, 200, { materials });
		}
		const rl = await limits.materialLibraryWrite(`user:${user.id}`);
		if (!rl.success) return rateLimited(res, rl, 'Too many library changes. Try again shortly.');
		if (req.method === 'DELETE') {
			return json(res, 200, { ok: true, ...(await deleteMaterial(user.id, url.searchParams.get('id'))) });
		}
		const body = await readJson(req, BODY_LIMIT);
		if (!body || typeof body !== 'object' || Array.isArray(body)) {
			return json(res, 400, { error: 'bad_request', message: 'Send a JSON object with the material.' });
		}
		if (req.method === 'POST') {
			return json(res, 201, { ok: true, material: await saveMaterial(user.id, body) });
		}
		return json(res, 200, { ok: true, material: await updateMaterial(user.id, body.id, body) });
	} catch (err) {
		if (err instanceof MaterialLibraryError) {
			return json(res, err.status, { error: err.code, message: err.message, ...(err.errors ? { errors: err.errors } : {}) });
		}
		throw err;
	}
});
