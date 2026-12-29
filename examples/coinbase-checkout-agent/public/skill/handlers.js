// Runs in the agent's sandbox, which has no page URL of its own, so every request is
// resolved against the address this skill was loaded from.

async function call(ctx, path, body) {
	const res = await ctx.fetch(new URL(path, ctx.skillBaseURI).href, {
		method: body ? 'POST' : 'GET',
		headers: body ? { 'content-type': 'application/json' } : undefined,
		body: body ? JSON.stringify(body) : undefined,
	});
	const data = await res.json();
	return res.ok ? data : { error: data.error, message: data.message };
}

export async function list_products(_args, ctx) {
	const { products, currency, error, message } = await call(ctx, '/api/shop');
	return error ? { error, message } : { currency, products };
}

export const create_checkout = (args, ctx) =>
	call(ctx, '/api/checkouts', { sku: args.sku, quantity: args.quantity ?? 1 });

export const get_checkout = (args, ctx) => call(ctx, `/api/checkouts/${encodeURIComponent(args.id)}`);
