// Controller for the sealed wallet drops surface.
//
// Two entry points share this module:
//   • /vanity-wallet … (the #drop-create section): creating a drop is closed, so
//     it shows the closed notice. "My drops" there still lists drops to reclaim.
//   • /drop/:id (the claim page — mounted when #drop-claim exists): loads the
//     drop, renders the gift, and on claim opens the SEALED envelope ENTIRELY
//     CLIENT-SIDE (with the claim key from the URL fragment in bearer mode, or
//     the recipient's pasted X25519 private key in direct mode), then offers
//     import / download / sweep. three.ws never sees the plaintext.
//
// All crypto is real: ECIES sealed-envelope (openSealed), SHA-256 claim-token
// derivation (drop-protocol), X25519 keygen. All money rails are real: x402 for
// the create fee, on-chain funding + reclaim server-side.
//
// Mounted (2026-07-11): the create + mine sections live inside
// public/vanity-wallet.html (a "Send a sealed gift" section below the vanity
// grinder — the prefix/suffix/format fields reuse that page's own grinding
// UI), and the claim flow is its own page at pages/drop.html, routed by
// vercel.json's `/drop/:id` → `/drop.html` rewrite (id = 24 lowercase hex
// chars, matching api/vanity/drops.js's id format). Backend
// (api/vanity/drops.js, api/og/sealed-drop.js) predates this and is unchanged.

import bs58 from 'bs58';
import { closedNoticeFor } from '../shared/closed-product.js';
import {
	openSealedText,
	parseX25519Key,
} from '../solana/vanity/sealed-envelope.js';
import { deriveClaimToken, hashClaimToken } from '../solana/vanity/drop-protocol.js';
import { shortAddress } from '../shared/address.js';

const API = '/api/vanity/drops';
const $ = (id) => document.getElementById(id);

export function esc(s) {
	return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function shortAddr(a) { return shortAddress(a, 8, 6); }
function assetLabel(a) { return a === 'THREE' ? '$THREE' : String(a || ''); }
function timeLeft(ms) {
	const d = ms - Date.now();
	if (d <= 0) return 'expired';
	const s = Math.floor(d / 1000);
	if (s < 3600) return `${Math.floor(s / 60)}m`;
	if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
	return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
}

async function api(path, opts) {
	const r = await fetch(`${API}${path}`, opts);
	const ct = r.headers.get('content-type') || '';
	const data = ct.includes('json') ? await r.json().catch(() => ({})) : {};
	if (!r.ok) {
		const e = new Error(data.error_description || data.error || `HTTP ${r.status}`);
		e.status = r.status; e.data = data;
		throw e;
	}
	return data;
}

function toast(msg) {
	let t = $('drop-toast');
	// Both host pages style the toast as `#drop-toast.toast` (the .show class
	// slides it in), so the element has to carry `toast` or it lands unstyled in
	// normal flow at the bottom of the document instead of floating.
	if (!t) { t = document.createElement('div'); t.id = 'drop-toast'; t.className = 'toast'; document.body.appendChild(t); }
	t.textContent = msg; t.classList.add('show');
	clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
}

// ── shared: open a sealed envelope client-side and render the recovered key ────

function renderOpenedWallet(container, wallet, address) {
	const mnemonic = wallet.format === 'mnemonic' ? wallet.mnemonic : null;
	const cliJson = JSON.stringify(wallet.secretKey);
	container.innerHTML = `
		<div class="okbox show" role="status">🔓 Wallet opened in your browser. three.ws never saw this secret.</div>
		${mnemonic ? `<label class="fl">Seed phrase (import into Phantom / Solflare)</label><div class="keybox"><code id="op-mn">${esc(mnemonic)}</code><button class="ghost small" data-copy="op-mn">Copy phrase</button></div>` : ''}
		<label class="fl">Secret key (Base58)</label>
		<div class="keybox"><code id="op-sk">${esc(wallet.secretKeyBase58 || '')}</code><button class="ghost small" data-copy="op-sk">Copy key</button></div>
		<div class="row" style="margin-top:.8rem">
			<button class="ghost small" id="op-dl">Download Solana CLI JSON</button>
			<a class="ghost small" href="https://solscan.io/account/${esc(address)}" target="_blank" rel="noopener">View address on Solscan ↗</a>
		</div>
		<p class="note" style="margin-top:.8rem">Import the seed phrase or secret key into your wallet to take custody. Keep it private — it controls the funds.</p>`;
	container.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
		await navigator.clipboard?.writeText($(b.dataset.copy)?.textContent || '').catch(() => {});
		toast('Copied');
	}));
	$('op-dl')?.addEventListener('click', () => {
		const blob = new Blob([cliJson], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a'); a.href = url; a.download = `${address.slice(0, 8)}.json`; a.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	});
}

// ════════════════════════════════════════════════════════════════════════════
// CREATE flow  (#drop-create present)
// ════════════════════════════════════════════════════════════════════════════

// Creating a sealed drop is closed (api/_lib/closed-products.js, product
// sealed_drops): the composer is replaced by the closed notice. Claim, reveal and
// reclaim below stay fully working.
function mountCreate() {
	const root = $('drop-create');
	if (!root) return;
	root.replaceChildren();
	const h = document.createElement('h2');
	h.textContent = 'Sealed wallet drops';
	root.append(h, closedNoticeFor('sealed_drops'));
}

// ════════════════════════════════════════════════════════════════════════════
// CLAIM flow  (#drop-claim present)
// ════════════════════════════════════════════════════════════════════════════

function dropIdFromPath() {
	const m = location.pathname.match(/\/drop\/([0-9a-f]{24})/);
	if (m) return m[1];
	const q = new URLSearchParams(location.search).get('id');
	return /^[0-9a-f]{24}$/.test(q || '') ? q : null;
}
function claimSecretFromFragment() {
	const m = location.hash.match(/[#&]k=([1-9A-HJ-NP-Za-km-z]+)/);
	return m ? m[1] : null;
}

async function mountClaim() {
	const root = $('drop-claim');
	if (!root) return;
	const id = dropIdFromPath();
	const stage = $('dc-stage');
	if (!id) { renderClaimError(stage, 'No drop in the link', 'This claim link is missing its drop id. Ask the sender for the original link.'); return; }

	stage.innerHTML = skeletonCard();
	let info;
	try {
		info = await api(`?view=get&id=${id}`);
	} catch (e) {
		if (e.status === 404) return renderClaimError(stage, 'Drop not found', 'This drop doesn’t exist. Check the link, or it may have been a typo.');
		return renderClaimError(stage, 'Couldn’t load this drop', e.message);
	}
	const drop = info.drop;
	if (!drop) return renderClaimError(stage, 'Drop not found', 'This drop doesn’t exist.');

	renderGiftHeader(stage, drop);

	if (drop.status === 'claimed') return renderAlreadyClaimed(stage, drop);
	if (drop.status === 'reclaimed') return renderReclaimed(stage, drop);
	if (info.expired) return renderExpired(stage, drop);

	// Claimable. Branch on seal mode.
	if (info.sealMode === 'claim-time') return renderBearerClaim(stage, drop, id);
	return renderDirectClaim(stage, drop, id);
}

function renderGiftHeader(stage, drop) {
	const themeGlyph = { default: '🎁', birthday: '🎂', congrats: '🎉', thanks: '🙏', welcome: '👋', tip: '⚡' }[drop.theme] || '🎁';
	stage.innerHTML = `
		<div class="gift theme-${esc(drop.theme || 'default')}">
			<div class="gift-glyph" aria-hidden="true">${themeGlyph}</div>
			${drop.senderLabel ? `<div class="gift-from">From <strong>${esc(drop.senderLabel)}</strong></div>` : ''}
			<div class="gift-amount">${esc(drop.amount)} <span>${assetLabel(drop.asset)}</span></div>
			${drop.message ? `<div class="gift-msg">“${esc(drop.message)}”</div>` : ''}
			<div class="gift-addr mono">${esc(shortAddr(drop.address))}</div>
			<div class="gift-badge">🔒 End-to-end sealed · only you can open it</div>
		</div>
		<div id="dc-action"></div>`;
}

function renderBearerClaim(stage, drop, id) {
	const action = $('dc-action');
	const secret = claimSecretFromFragment();
	if (!secret) {
		action.innerHTML = `
			<div class="warnbox show">This is a bearer gift — the claim key lives in the link itself. Your link is missing the <code>#k=…</code> part. Ask the sender to re-send the FULL link (it’s long and ends in <code>#k=…</code>).</div>`;
		return;
	}
	action.innerHTML = `
		<button class="primary big" id="dc-claimbtn">Claim this gift</button>
		<p class="note" id="dc-claimnote">Claiming opens the sealed wallet right here in your browser. three.ws never sees the key.</p>
		<div id="dc-opened"></div>`;
	$('dc-claimbtn').addEventListener('click', () => claimBearer(id, secret));
}

async function claimBearer(id, secretB58) {
	const btn = $('dc-claimbtn'); const note = $('dc-claimnote'); const opened = $('dc-opened');
	btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Claiming…';
	try {
		// Derive the one-time claim token from the secret in the link (client-side).
		const secretBytes = bs58.decode(secretB58);
		const claimToken = deriveClaimToken(id, secretBytes);
		const res = await api('?action=claim', {
			method: 'POST', headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ id, claimToken }),
		});
		if (!res.claimed) throw new Error(res.reason || 'claim did not confirm');
		// Open the sealed envelope ENTIRELY client-side with the claim secret.
		const plaintext = await openSealedText(res.sealedSecret, secretB58);
		const wallet = JSON.parse(plaintext);
		note.textContent = 'Claimed. Your wallet is below — import it to take custody.';
		renderOpenedWallet(opened, wallet, res.address);
		btn.style.display = 'none';
	} catch (e) {
		btn.disabled = false; btn.innerHTML = 'Claim this gift';
		if (e.status === 409) { note.innerHTML = `<span style="color:#fca5a5">This gift was already claimed.</span>`; btn.style.display = 'none'; }
		else if (e.status === 403) { note.innerHTML = `<span style="color:#fca5a5">This claim link’s key is wrong — use the original full link.</span>`; }
		else { note.innerHTML = `<span style="color:#fca5a5">Couldn’t claim: ${esc(e.message)}</span>`; }
	}
}

function renderDirectClaim(stage, drop, id) {
	const action = $('dc-action');
	action.innerHTML = `
		<div class="okbox show">This gift was sealed to your encryption key. Paste your X25519 <strong>private key</strong> to open it — it stays in your browser.</div>
		<label class="fl">Your X25519 private key</label>
		<input class="t" id="dc-priv" type="password" autocomplete="off" placeholder="Base58 / Base64url / hex private key" />
		<button class="primary big" id="dc-openbtn" style="margin-top:.7rem">Open my gift</button>
		<p class="note" id="dc-opennote">three.ws never receives this key. The decrypt happens locally.</p>
		<div id="dc-opened"></div>`;
	$('dc-openbtn').addEventListener('click', () => claimDirect(id, drop));
}

async function claimDirect(id, drop) {
	const priv = $('dc-priv').value.trim();
	const note = $('dc-opennote'); const opened = $('dc-opened'); const btn = $('dc-openbtn');
	if (!priv) { note.innerHTML = '<span style="color:#fca5a5">Paste your private key first.</span>'; return; }
	btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Opening…';
	try {
		// Mark the gift claimed (atomic) + fetch the sealed envelope, then open it
		// locally. In direct mode the envelope is also fetchable via reveal, but
		// claim records the "opened" state and is exactly-once.
		const res = await api('?action=claim', {
			method: 'POST', headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ id }),
		}).catch(async (e) => {
			// If already claimed, fall back to reveal so the rightful key-holder can
			// still open it (the envelope is useless without their private key).
			if (e.status === 409) return api('?action=reveal', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) });
			throw e;
		});
		const env = res.sealedSecret;
		const plaintext = await openSealedText(env, priv);
		const wallet = JSON.parse(plaintext);
		if (wallet.secretKeyBase58 && res.address) {
			const kpAddr = bs58.encode(bs58.decode(wallet.secretKeyBase58).slice(32));
			if (kpAddr !== res.address) throw new Error('decrypted key does not match the gift address');
		}
		note.textContent = 'Opened. Import the wallet below to take custody.';
		renderOpenedWallet(opened, wallet, res.address || drop.address);
		btn.style.display = 'none';
	} catch (e) {
		btn.disabled = false; btn.innerHTML = 'Open my gift';
		note.innerHTML = `<span style="color:#fca5a5">${esc(e.message?.includes('decrypt') || e.name === 'OperationError' ? 'That key can’t open this gift — wrong private key.' : (e.message || 'Open failed.'))}</span>`;
	}
}

function renderAlreadyClaimed(stage, drop) {
	$('dc-action').innerHTML = `<div class="statebox claimed"><div class="se-glyph">✅</div><h3>Already claimed</h3><p>This gift has already been opened${drop.claimedAt ? ` on ${new Date(drop.claimedAt).toLocaleDateString()}` : ''}. There’s nothing left to claim.</p><a class="ghost" href="https://solscan.io/account/${esc(drop.address)}" target="_blank" rel="noopener">View the wallet ↗</a></div>`;
}
function renderReclaimed(stage, drop) {
	$('dc-action').innerHTML = `<div class="statebox reclaimed"><div class="se-glyph">↩️</div><h3>Returned to sender</h3><p>This gift expired unclaimed, so the funds were reclaimed by the sender. Reach out to them if you were expecting it.</p></div>`;
}
function renderExpired(stage, drop) {
	$('dc-action').innerHTML = `<div class="statebox expired"><div class="se-glyph">⌛</div><h3>This gift expired</h3><p>It wasn’t claimed in time, so it can no longer be opened. The sender can reclaim the funds. Ask them to send a fresh drop.</p></div>`;
}
function renderClaimError(stage, title, msg) {
	stage.innerHTML = `<div class="statebox error"><div class="se-glyph">⚠️</div><h3>${esc(title)}</h3><p>${esc(msg)}</p><a class="ghost" href="/legal/closed-products">About sealed drops</a></div>`;
}
function skeletonCard() {
	return `<div class="gift skel-gift" aria-hidden="true"><div class="skel-line w40"></div><div class="skel-line w70 big"></div><div class="skel-line w50"></div></div><p class="note" style="text-align:center">Loading your gift…</p>`;
}

// ── local "my drops" memory (so a sender can find drops to reclaim) ───────────

const TAG_KEY = 'twx_drop_sender_tag';
const MINE_KEY = 'twx_my_drops';
function localSenderTag() {
	let t = localStorage.getItem(TAG_KEY);
	if (!t) { t = 'st_' + bs58.encode(crypto.getRandomValues(new Uint8Array(12))); localStorage.setItem(TAG_KEY, t); }
	return t;
}

async function mountMine() {
	const root = $('drop-mine');
	if (!root) return;
	const list = $('dm-list');
	const tag = localStorage.getItem(TAG_KEY);
	if (!tag) { list.innerHTML = `<div class="empty"><div class="glyph">🎁</div><h3>No drops yet</h3><p>Drops you created earlier appear here so you can reclaim any that expire unclaimed.</p></div>`; return; }
	list.innerHTML = `<div class="skel" style="height:90px"></div>`;
	let drops = [];
	try { ({ drops } = await api(`?view=mine&senderTag=${encodeURIComponent(tag)}`)); }
	catch (e) { list.innerHTML = `<div class="errbox show">Couldn’t load your drops: ${esc(e.message)}</div>`; return; }
	if (!drops.length) { list.innerHTML = `<div class="empty"><div class="glyph">🎁</div><h3>No drops yet</h3><p>Drops you created earlier appear here.</p></div>`; return; }
	list.innerHTML = drops.map(mineRow).join('');
	list.querySelectorAll('[data-reclaim]').forEach((b) => b.addEventListener('click', () => reclaim(b.dataset.reclaim, b)));
	list.querySelectorAll('[data-copy-link]').forEach((b) => b.addEventListener('click', async () => { await navigator.clipboard?.writeText(`${location.origin}/drop/${b.dataset.copyLink}`).catch(() => {}); toast('Share link copied'); }));
}

function mineRow(d) {
	const expired = d.status === 'funded' && d.expiresAt && Date.now() > d.expiresAt;
	const statusLabel = d.status === 'claimed' ? 'Claimed' : d.status === 'reclaimed' ? 'Reclaimed' : expired ? 'Expired' : 'Unclaimed';
	const statusClass = d.status === 'claimed' ? 'claimed' : d.status === 'reclaimed' ? 'reclaimed' : expired ? 'expired' : 'open';
	return `<div class="minerow">
		<div>
			<div class="mr-amt">${esc(d.amount)} ${assetLabel(d.asset)}</div>
			<div class="mr-meta mono">${esc(shortAddr(d.address))} · <span class="dot ${statusClass}"></span>${statusLabel}${d.status === 'funded' && !expired ? ` · ${timeLeft(d.expiresAt)} left` : ''}</div>
		</div>
		<div class="mr-actions">
			${d.status === 'funded' && !expired ? `<button class="ghost small" data-copy-link="${esc(d.id)}">Copy link</button>` : ''}
			${expired ? `<button class="primary small" data-reclaim="${esc(d.id)}">Reclaim funds</button>` : ''}
		</div>
	</div>`;
}

async function reclaim(id, btn) {
	const reclaimAddr = prompt('Reclaim the funds to which Solana address?');
	if (!reclaimAddr) return;
	btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Reclaiming…';
	try {
		const res = await api('?action=reclaim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, reclaimAddress: reclaimAddr.trim() }) });
		if (!res.reclaimed) throw new Error(res.reason || 'reclaim did not confirm');
		toast('Funds reclaimed');
		btn.outerHTML = res.reclaimTx && res.reclaimTx !== 'empty' ? `<a class="ghost small" href="${esc(res.explorerUrl)}" target="_blank" rel="noopener">Reclaimed ↗</a>` : `<span class="note">Reclaimed (was empty)</span>`;
	} catch (e) {
		btn.disabled = false; btn.innerHTML = 'Reclaim funds';
		toast(e.message || 'Reclaim failed');
	}
}



// ── boot ──────────────────────────────────────────────────────────────────────

function boot() {
	mountCreate();
	mountClaim();
	mountMine();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

export { deriveClaimToken, hashClaimToken };
