// Live tests run only against a Home Assistant you point them at:
//   HOME_ASSISTANT_URL=http://127.0.0.1:8123 HOME_ASSISTANT_TOKEN=... npm test
// Without both, they are skipped.

const url = process.env.HOME_ASSISTANT_URL;
const token = process.env.HOME_ASSISTANT_TOKEN;

export function liveHomeAvailable() {
	return Boolean(url && token);
}

export async function acquireHomeInstance() {
	return { baseUrl: url.replace(/\/+$/, ''), token };
}

async function call(instance, path, init = {}) {
	const res = await fetch(`${instance.baseUrl}/api/${path}`, {
		...init,
		headers: { authorization: `Bearer ${instance.token}`, 'content-type': 'application/json' },
		signal: AbortSignal.timeout(15_000),
	});
	if (!res.ok) throw new Error(`/api/${path} returned ${res.status}`);
	return res.json();
}

export const readStates = (instance) => call(instance, 'states');

export async function readState(instance, entityId) {
	return (await call(instance, `states/${encodeURIComponent(entityId)}`)).state;
}

export async function pickEntity(instance, domain, predicate = () => true) {
	const found = (await readStates(instance)).find((s) => s.entity_id.startsWith(`${domain}.`) && predicate(s));
	return found ? found.entity_id : null;
}

export async function setState(instance, domain, service, entityId) {
	await call(instance, `services/${domain}/${service}`, { method: 'POST', body: JSON.stringify({ entity_id: entityId }) });
}

export async function waitForState(instance, entityId, expected, { timeout = 20_000, interval = 250 } = {}) {
	const wanted = new Set([expected].flat());
	const deadline = Date.now() + timeout;
	let last = null;
	while (Date.now() < deadline) {
		last = await readState(instance, entityId).catch(() => null);
		if (wanted.has(last)) return last;
		await new Promise((r) => setTimeout(r, interval));
	}
	throw new Error(`${entityId} was "${last}", expected ${[...wanted].join(' or ')}`);
}
