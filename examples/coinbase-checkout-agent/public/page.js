const $ = (id) => document.getElementById(id);
const POLL_MS = 4000;
const ENDED = {
	EXPIRED: 'This link expired. Pick an item to get a new one.',
	FAILED: 'The payment did not go through and you were not charged. Pick an item to try again.',
	DEACTIVATED: 'This link was cancelled. Pick an item to get a new one.',
	REFUNDED: 'This order was refunded.',
	PARTIALLY_REFUNDED: 'This order was partly refunded.',
};

let shop;
let agent;
let current = null;

async function api(path, body) {
	const res = await fetch(path, {
		method: body ? 'POST' : 'GET',
		headers: body ? { 'content-type': 'application/json' } : undefined,
		body: body ? JSON.stringify(body) : undefined,
	});
	const data = await res.json();
	if (!res.ok) throw new Error(data.message);
	return data;
}

const price = (amount, currency) => new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);

function say(text) {
	$('line').textContent = text;
	agent?.speak?.(text); // a talking gesture; the words are on the page
}

function showOrder(order) {
	current = order;
	$('order').hidden = false;
	$('order-item').textContent = order.item;
	$('order-total').textContent = price(order.amount, order.currency);
	$('order-pay').href = order.url;
	$('order-pay').hidden = order.status !== 'ACTIVE';
	$('order-status').textContent = order.paid
		? 'Paid. Thank you!'
		: ENDED[order.status] || (order.status === 'PROCESSING' ? 'Payment seen. Waiting for it to settle.' : 'Waiting for payment.');
}

async function poll() {
	const watching = current;
	if (watching && !watching.paid && !ENDED[watching.status] && !document.hidden) {
		try {
			const next = await api(`/api/checkouts/${watching.id}`);
			if (current?.id === next.id) {
				showOrder(next);
				if (next.paid) {
					agent?.playEmote?.('celebrate');
					say(`Paid, thank you. ${next.item} coming up.`);
				}
			}
		} catch (err) {
			$('order-status').textContent = `Could not check the payment: ${err.message} Trying again.`;
		}
	}
	setTimeout(poll, POLL_MS);
}

async function buy(product, button) {
	button.disabled = true;
	say(`One ${product.name.toLowerCase()}. Getting your payment link.`);
	try {
		const order = await api('/api/checkouts', { sku: product.sku, quantity: 1 });
		showOrder(order);
		$('order').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
		say(`That is ${price(order.amount, order.currency)}. Tap the button to pay.`);
	} catch (err) {
		say(err.message);
	} finally {
		button.disabled = false;
	}
}

function mountAgent() {
	agent = document.createElement('agent-3d');
	agent.setAttribute('eager', '');
	if (shop.agentId) {
		agent.setAttribute('agent-id', shop.agentId);
		agent.setAttribute('chat', '');
	} else {
		agent.setAttribute('body', 'https://three.ws/avatars/realistic-male.glb');
		agent.setAttribute('name', 'Shop assistant');
		agent.setAttribute('avatar-chat', 'off');
	}
	agent.addEventListener('agent:ready', async () => {
		agent.wave();
		if (!shop.agentId) return;
		try {
			await agent.installSkill(new URL('./skill/', location.href).href);
		} catch (err) {
			console.error(err);
			say('I cannot take spoken orders right now. Pick an item and I will ring it up.');
		}
	});
	// The link comes from the tool result, never from what the model typed.
	agent.addEventListener('skill:tool-called', ({ detail }) => {
		if (detail.tool === 'create_checkout' && detail.result?.url) {
			showOrder(detail.result);
			$('order').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
		}
	});
	$('stage').append(agent);
}

try {
	shop = await api('/api/shop');
	document.title = shop.name;
	$('shop').textContent = shop.name;
	$('mode').hidden = !shop.sandbox;
	$('products').replaceChildren(
		...shop.products.map((product) => {
			const li = document.createElement('li');
			const button = document.createElement('button');
			button.type = 'button';
			for (const text of [product.name, price(product.price, shop.currency)]) {
				button.append(Object.assign(document.createElement('span'), { textContent: text }));
			}
			button.addEventListener('click', () => buy(product, button));
			li.append(button);
			return li;
		}),
	);
	mountAgent();
	say(shop.agentId ? 'Welcome in. Tell me what you would like.' : 'Welcome in. What can I get you?');
	poll();
} catch (err) {
	say(`The shop could not open: ${err.message}`);
}
