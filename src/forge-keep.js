// Forge cost preview line and pay-to-keep gate for the result Download button.
//
// The preview reads GET /api/forge-quote (public, spend-free): what the current
// quality, engine and input would cost, from the same tables the server enforces.
// Pay-to-keep is OFF unless the owner enables FORGE_PAY_TO_KEEP; with it off the
// keep check answers kept:true and Download behaves exactly as before.
//
// When it is on, a preview is free and the original file is released once per
// generation to a $THREE holder, or against one settled $THREE payment (the same
// quote, sign, settle rail High and Game-Ready use). Nothing here signs or spends
// without the wallet prompt in forge-pay.js, which asks first.

// The pay modal (src/forge-pay.js) loads only when a keep has a price: ensureKept.
import { forgetPaidProof } from './shared/forge-paid-proofs.js';
import { attachTierPass, getTierPass } from './three-access.js';
import { describeForgeError } from './forge-errors.js';

const usd = (n) => `$${Number(n).toFixed(2)}`;

/** One human line for a quote. Pure: unit-tested. */
export function describeQuote(q) {
	if (!q || !q.generation) return '';
	const g = q.generation;
	const bits = [];
	if (g.model === 'byok') {
		bits.push('Billed to your own vendor key, free on three.ws');
	} else if (g.model === 'hold_or_pay') {
		bits.push(`${usd(g.usd)} in $THREE per generation, free for ${g.gate?.holder_tier_label || 'holders'}`);
	} else {
		bits.push('Free to generate');
	}
	if (q.keep?.applies && q.keep.usd > 0) {
		bits.push(`keep the original file for ${usd(q.keep.usd)} in $THREE, free for holders`);
	}
	if (q.gameready?.usd > 0) {
		bits.push(`Game-Ready export ${usd(q.gameready.usd)}`);
	}
	return bits.join(' · ');
}

let seq = 0;

// The page redraws the estimate, and with it this line, several times while it
// loads (catalog, lane timings, access, locale), and those draws overlap, so the
// browser cache could not answer them: production sent the same quote request
// four times per visit. An answer holds for as long as the endpoint says it may
// be cached (private, max-age=30), so overlapping and repeat draws share one
// request. A failed request is forgotten at once, so the next draw asks again.
const QUOTE_TTL_MS = 30_000;
const quoteCache = new Map();

function fetchQuote(query, headers) {
	const hit = quoteCache.get(query);
	if (hit && Date.now() - hit.at < QUOTE_TTL_MS) return hit.promise;
	const promise = fetch(`/api/forge-quote?${query}`, { headers }).then((res) => {
		if (!res.ok) throw new Error(String(res.status));
		return res.json();
	});
	quoteCache.set(query, { at: Date.now(), promise });
	promise.catch(() => {
		if (quoteCache.get(query)?.promise === promise) quoteCache.delete(query);
	});
	return promise;
}

/**
 * Fetch and render the quote for the current composer state into `el`.
 * Stale responses (a faster, later request) are dropped. A failed preview clears
 * the line: the catalog estimate above it stays the fallback.
 */
export async function renderQuote(el, { tier, path, backend, images = false, headers = {} } = {}) {
	if (!el) return null;
	const mine = ++seq;
	const sp = new URLSearchParams();
	if (tier) sp.set('tier', tier);
	if (path) sp.set('path', path);
	if (backend) sp.set('backend', backend);
	if (images) sp.set('images', '1');
	try {
		const q = await fetchQuote(sp.toString(), headers);
		if (mine !== seq) return null;
		el.textContent = describeQuote(q);
		el.hidden = !el.textContent;
		return q;
	} catch {
		if (mine === seq) {
			el.textContent = '';
			el.hidden = true;
		}
		return null;
	}
}

const TIER_PASS_WAIT_MS = 4_000;

function passWithin(ms) {
	let timer;
	return Promise.race([
		getTierPass({ interactive: false }).catch(() => null),
		new Promise((resolve) => {
			timer = setTimeout(() => resolve(null), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

const PAYMENT_REFUSALS = new Set(['payment_invalid', 'payment_expired', 'payment_already_used']);
const isPaymentRefusal = (res, data) => (res.status === 402 || res.status === 409) && PAYMENT_REFUSALS.has(data?.error);

async function keepRequest(creationId, headers, payment) {
	const res = await fetch('/api/forge-keep', {
		method: 'POST',
		headers: attachTierPass({ 'content-type': 'application/json', ...headers }),
		body: JSON.stringify({
			creation_id: creationId,
			...(payment ? { payment_id: payment.paymentId, ref_id: payment.refId } : {}),
		}),
	});
	const data = await res.json().catch(() => ({}));
	return { res, data };
}

/**
 * Gate a download on pay-to-keep. Resolves { ok:true } when the file may be
 * released (feature off, included, holder, or paid) and { ok:false, message } when
 * the user cancelled or the payment could not be verified. Never throws. A network
 * or server fault fails open (see below), so the default experience cannot regress.
 */
export async function ensureKept(creationId, { headers = {} } = {}) {
	if (!creationId) return { ok: true };
	try {
		// The holder pass is a bonus: a mint that stalls on a slow network must not
		// freeze the Download button, so it gets a bounded wait and the keep check
		// proceeds without it (the server then prices the caller as a non-holder).
		await passWithin(TIER_PASS_WAIT_MS);
		let { res, data } = await keepRequest(creationId, headers);
		if (res.ok && data.kept) return { ok: true };
		// The keep check is a bonus gate, never a reason a download that worked before
		// stops working: a missing route or a server fault releases the file, since the
		// stored file URL is already public and the gate only adds the payment step.
		if (res.status === 404 || res.status >= 500) return { ok: true };
		const price = Number(data.pay_per_use?.usd) || 0;
		if (res.status === 402 && price > 0) {
			let payForConsumption;
			try {
				({ payForConsumption } = await import('./forge-pay.js'));
			} catch {
				return { ok: false, message: "Couldn't load the payment step. Check your connection and press Download again." };
			}
			const pay = () =>
				payForConsumption({
					usd: price,
					unit: 'keeping this model',
					confirm: 'Keep the original file of this generation. Previewing stays free.',
					footnote: '$THREE is the only coin on three.ws. Holders keep every model free.',
					successText: 'Payment confirmed. Preparing your file…',
					refPrefix: 'forge-keep',
				});
			let paid = await pay();
			if (!paid?.ok) return { ok: false, message: 'Download cancelled. No $THREE was spent.' };
			({ res, data } = await keepRequest(creationId, headers, paid));
			// A proof this browser saved from an earlier try can already be spent or
			// stale: drop it and pay fresh, once. A fresh proof that is refused is
			// reported below, never paid for again in a loop.
			if (paid.reused && isPaymentRefusal(res, data)) {
				forgetPaidProof(paid.paymentId);
				paid = await pay();
				if (!paid?.ok) return { ok: false, message: 'Download cancelled. No $THREE was spent.' };
				({ res, data } = await keepRequest(creationId, headers, paid));
			}
			// The server took the proof (kept) or refused it for good: either way it
			// must not be offered again. A fault leaves it saved, so the next
			// Download presents the same payment instead of charging twice.
			if ((res.ok && data.kept) || isPaymentRefusal(res, data)) forgetPaidProof(paid.paymentId);
			if (res.ok && data.kept) return { ok: true };
		}
		// Copy comes from the map (src/forge-errors.js), never the server's text.
		return { ok: false, message: describeForgeError({ status: res.status, body: data }).message };
	} catch {
		return { ok: true };
	}
}

/**
 * Save a file under `filename`. Fetching to a blob is what makes the filename
 * stick for a cross-origin storage URL; a storage host that refuses CORS falls
 * back to opening the URL, which the browser saves as a binary download.
 */
export async function saveUrl(url, filename) {
	const a = document.createElement('a');
	a.rel = 'noopener';
	try {
		const res = await fetch(url);
		if (!res.ok) throw new Error(String(res.status));
		const blobUrl = URL.createObjectURL(await res.blob());
		a.href = blobUrl;
		a.download = filename || 'model.glb';
		a.click();
		setTimeout(() => URL.revokeObjectURL(blobUrl), 30_000);
	} catch {
		a.href = url;
		a.download = filename || 'model.glb';
		a.click();
	}
}

/**
 * The one download path for a stored creation outside the Forge result panel
 * (the /m/:id page): pay-to-keep first, then the file. Resolves { ok:true } once
 * the file was handed to the browser and { ok:false, message } when there is no
 * file or the keep payment was cancelled or refused. Never throws.
 */
export async function releaseDownload({ creationId, url, filename, headers = {}, save = saveUrl } = {}) {
	if (!url) return { ok: false, message: 'This model has no file to download yet.' };
	const keep = await ensureKept(creationId, { headers });
	if (!keep.ok) return keep;
	await save(url, filename);
	return { ok: true };
}
