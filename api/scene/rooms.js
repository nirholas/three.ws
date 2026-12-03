// Scene Studio co-editing rooms (src/scene-studio/collab/, docs/scene-studio-co-editing.md).
//
//   POST /api/scene/rooms                      sign-in required. Body {title}.
//                                              Creates a room and its editor + viewer links.
//   GET  /api/scene/rooms?id=<room>[&k=<tok>]  What the caller's role is in a room.
//   POST /api/scene/rooms?id=<room>&action=link    owner only. Body {role}. Mints one more invite.
//   POST /api/scene/rooms?id=<room>&action=revoke  owner only. Kills every invite link of the room.
//
// The live document itself moves over the websocket in
// api/_lib/scene-collab-server.js; this route only issues rooms and invites.
import { z } from 'zod';
import { cors, json, method, readJson, wrap, error } from '../_lib/http.js';
import { parse } from '../_lib/validate.js';
import { getSessionUser } from '../_lib/auth.js';
import * as store from '../_lib/scene-collab-store.js';
import { recheckSceneRoom } from '../_lib/scene-collab-server.js';

const createSchema = z.object({ title: z.string().max(200).optional() });
const linkSchema = z.object({ role: z.enum(['viewer', 'editor']) });

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	const url = new URL(req.url, 'http://x');
	const id = url.searchParams.get('id');
	const user = await getSessionUser(req, res);

	if (req.method === 'GET') {
		if (!id) return error(res, 400, 'validation_error', 'id is required');
		const access = await store.resolveAccess({ roomId: id, userId: user?.id, token: url.searchParams.get('k') });
		if (!access) return error(res, 404, 'not_found', 'This scene room does not exist, or the invite link was revoked.');
		return json(res, 200, { room: { id: access.room.id, title: access.room.title }, role: access.role, owner: access.owner });
	}

	if (!user) return error(res, 401, 'unauthorized', 'Sign in to share a scene.');

	if (!id) {
		const body = parse(createSchema, await readJson(req));
		const room = await store.createRoom({ ownerId: user.id, title: body.title });
		return json(res, 201, { room: { id: room.id, title: room.title }, links: room.links });
	}

	const room = await store.getRoom(id);
	if (!room || room.owner_id !== user.id) return error(res, 404, 'not_found', 'No such scene room on your account.');
	const action = url.searchParams.get('action');
	if (action === 'link') {
		const body = parse(linkSchema, await readJson(req));
		const token = await store.createLink({ roomId: id, role: body.role, createdBy: user.id });
		return json(res, 201, { role: body.role, token });
	}
	if (action === 'revoke') {
		await store.revokeLinks({ roomId: id });
		// Close the revoked links' live connections on this instance now.
		await recheckSceneRoom(id);
		return json(res, 200, { revoked: true });
	}
	return error(res, 400, 'validation_error', 'action must be link or revoke');
});
