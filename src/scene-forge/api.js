// Scene Forge page: the client side of /api/scene-forge.

export class SceneApiError extends Error {
	constructor(status, body) {
		super(body?.message || `Request failed (${status})`);
		this.status = status;
		this.code = body?.error || 'request_failed';
		this.body = body || {};
	}
}

async function readJsonResponse(res) {
	const body = await res.json().catch(() => ({}));
	if (!res.ok) throw new SceneApiError(res.status, body);
	return body;
}

async function post(body, { signal } = {}) {
	const res = await fetch('/api/scene-forge', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
		signal,
	});
	return readJsonResponse(res);
}

/** → { scene, lineage: { parent, children } } */
export async function fetchScene(id) {
	return readJsonResponse(await fetch(`/api/scene-forge?id=${encodeURIComponent(id)}`));
}

/** → { scenes, available } */
export async function fetchGallery({ limit = 24, q = '', signal } = {}) {
	const qs = new URLSearchParams({ list: 'recent', limit: String(limit) });
	if (q) qs.set('q', q);
	return readJsonResponse(await fetch(`/api/scene-forge?${qs}`, { signal }));
}

/** Compile and save a hand-edited script. → { ok:true, scene } or { ok:false, stage, validation, error } */
export function compileScript({ code, parentId = null, prompt = undefined }) {
	return post({ action: 'compile', code, parentId, prompt });
}

/** Run one read-only compiler tool (three_live_validate, render, sim or link). */
export function runTool(name, args) {
	return post({ action: 'tool', name, arguments: args });
}

export function gymReset({ sceneId, code, includeFrame = true }) {
	return post({ action: 'gym_reset', sceneId, code, includeFrame });
}

export function gymStep({ sessionId, actions, ticks = 30, includeFrame = true }) {
	return post({ action: 'gym_step', sessionId, actions, ticks, includeFrame });
}

export function gymClose(sessionId) {
	return post({ action: 'gym_close', sessionId });
}

/**
 * Generate a scene (from a prompt, a refinement of parentId, or a photo),
 * streaming the server's real build stages. onStage receives each `stage`
 * event. Resolves with { scene, attempts }; rejects with SceneApiError.
 */
export async function streamScene(body, { onStage = () => {}, signal } = {}) {
	const res = await fetch('/api/scene-forge', {
		method: 'POST',
		headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
		body: JSON.stringify({ ...body, stream: true }),
		signal,
	});
	const type = res.headers.get('content-type') || '';
	if (!type.includes('text/event-stream')) return readJsonResponse(res);

	const reader = res.body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	for (;;) {
		const { value, done } = await reader.read();
		if (done) break;
		buffer += decoder.decode(value, { stream: true });
		let boundary;
		while ((boundary = buffer.indexOf('\n\n')) !== -1) {
			const frame = buffer.slice(0, boundary);
			buffer = buffer.slice(boundary + 2);
			const event = /^event: (.+)$/m.exec(frame)?.[1];
			const data = /^data: (.+)$/m.exec(frame)?.[1];
			if (!event || !data) continue;
			const payload = JSON.parse(data);
			if (event === 'stage') onStage(payload);
			else if (event === 'done') return payload;
			else if (event === 'error') throw new SceneApiError(payload.status || 502, payload);
		}
	}
	throw new SceneApiError(502, { error: 'stream_ended', message: 'The connection closed before the scene finished. Try again.' });
}
