// Pay for a plan, a developer plan or a data pass from any page, with account
// credits or on Coinbase's payment page (api/purchases.js).

async function call(path, body) {
	const headers = { accept: 'application/json' };
	if (body) {
		headers['content-type'] = 'application/json';
		const csrf = await fetch('/api/csrf-token', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
		if (csrf?.data?.token) headers['x-csrf-token'] = csrf.data.token;
	}
	let res;
	try {
		res = await fetch(path, { method: body ? 'POST' : 'GET', headers, credentials: 'include', body: body && JSON.stringify(body) });
	} catch {
		throw new Error('We could not reach three.ws. Nothing was charged. Check your connection, then try again.');
	}
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw Object.assign(new Error(data.error_description || 'That did not go through, and nothing was charged. Try again in a moment.'), { code: data.error });
	return data;
}

/**
 * What a purchase costs this account and how it can be paid, or null when that
 * cannot be read (signed out, offline). Pages then offer only their other ways.
 * @param {{ kind: 'plan'|'dev_plan'|'pass', id: string }} what
 */
export function waysToPay({ kind, id }) {
	return call(`/api/purchases?kind=${kind}&id=${encodeURIComponent(id)}`).catch(() => null);
}

/** Buy from the balance. Resolves { active_until, balance_usd, api_key? }. */
export function buyWithCredits({ kind, id }) {
	return call('/api/purchases', { kind, id, pay: 'credits' });
}

/** Open a Coinbase checkout and leave for it. The buyer comes back to /credits. */
export async function buyWithCoinbase({ kind, id }) {
	const { topup } = await call('/api/purchases', { kind, id, pay: 'coinbase' });
	window.location.assign(topup.url);
}

/** The server's own words for a refused request, instead of a status code and raw JSON. */
export async function refusalText(res) {
	const data = await res.json().catch(() => null);
	return data?.error_description || data?.message || `The server answered ${res.status}. Try again in a moment.`;
}
