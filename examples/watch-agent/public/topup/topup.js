const $ = (id) => document.getElementById(id);
const COINBASE = 'https://pay.coinbase.com';
const id = location.hash.slice(1);

async function api(path, body) {
	const res = await fetch(`/api/topups/${encodeURIComponent(id)}${path}`, {
		method: body ? 'POST' : 'GET',
		headers: body ? { 'content-type': 'application/json' } : undefined,
		body: body ? JSON.stringify(body) : undefined,
	});
	const data = await res.json();
	if (!res.ok) throw new Error(data.message);
	return data;
}

function finish(topup) {
	$('pay').replaceChildren();
	$('title').textContent = topup.arrived ? 'Done' : 'That did not work';
	$('info').textContent = topup.arrived ? `$${topup.amount} was added. You can close this page.` : 'The top-up failed and you were not charged. Start again on your watch.';
}

async function follow() {
	try {
		const topup = await api('');
		if (topup.arrived || topup.status === 'FAILED') return finish(topup);
	} catch (err) {
		$('info').textContent = err.message;
	}
	setTimeout(follow, 4000);
}

function showApplePay(url) {
	const frame = document.createElement('iframe');
	// These attributes are Coinbase's requirements for embedding the Apple Pay button.
	frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
	frame.referrerPolicy = 'no-referrer';
	frame.allow = 'payment';
	frame.title = 'Apple Pay by Coinbase';
	addEventListener('message', (e) => {
		if (e.origin !== COINBASE || e.source !== frame.contentWindow) return;
		let event = e.data;
		try {
			if (typeof event === 'string') event = JSON.parse(event);
		} catch {
			return;
		}
		if (!/_error$/.test(event?.eventName || '')) return;
		// Coinbase falls back to a scannable code where Apple Pay is missing.
		if (event.data?.errorCode === 'ERROR_CODE_GUEST_APPLE_PAY_NOT_SUPPORTED') return;
		$('info').textContent = event.data?.errorMessage || 'Apple Pay could not continue. Start again on your watch.';
	});
	frame.src = url;
	$('pay').replaceChildren(frame);
}

$('terms').addEventListener('submit', async (e) => {
	e.preventDefault();
	$('go').disabled = true;
	try {
		const { applePayUrl } = await api('/start', { agreed: $('agree').checked });
		$('terms').hidden = true;
		showApplePay(applePayUrl);
		follow();
	} catch (err) {
		$('info').textContent = err.message;
		$('go').disabled = false;
	}
});

try {
	if (!/^[0-9a-f]{32}$/.test(id)) throw new Error('Open this page by scanning the code on your watch.');
	const topup = await api('');
	$('title').textContent = `Add $${topup.amount}`;
	$('test').hidden = !topup.sandbox;
	if (topup.status === 'NEW') {
		const to = document.createElement('code');
		to.textContent = topup.wallet;
		$('info').replaceChildren('You pay with Apple Pay. The money arrives as USDC in your wallet ', to, ', less fees.');
		$('terms').hidden = false;
	} else if (topup.arrived || topup.status === 'FAILED') finish(topup);
	else {
		$('info').textContent = 'This top-up is open on another page.';
		follow();
	}
} catch (err) {
	$('info').textContent = err.message;
}
