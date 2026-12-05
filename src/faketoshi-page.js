/**
 * /faketoshi page controller. All math lives in ./faketoshi/core.js; this file
 * only reads the form controls and renders what the core returns.
 */
import {
	SATOSHI_KEYS,
	FORGERY_METHODS,
	parseSecpPublicKey,
	forgeEcdsa,
	verifyEcdsaHash,
	nobleVerifyHash,
	derHex,
	toLowS,
	toHex32,
	bitcoinMessageHash,
	sha256Int,
	parseSignature,
	replayExample,
	findReplay,
	sighashSingleDemo,
	SIGHASH_ONE,
	decodeSolanaAddress,
	attemptEd25519Forgery,
	THREE_MINT,
} from './faketoshi/core.js';

const $ = (id) => document.getElementById(id);
const hex = (n) => '0x' + toHex32(n);

/** Tiny DOM builder: text children become text nodes, so nothing is parsed as HTML. */
function el(tag, attrs = {}, ...children) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (k === 'class') node.className = v;
		else node.setAttribute(k, v);
	}
	for (const c of children.flat()) if (c != null && c !== false) node.append(c instanceof Node ? c : String(c));
	return node;
}
const code = (t) => el('code', {}, t);
const mono = (t) => el('span', { class: 'ft-mono' }, t);

// ── Bench ────────────────────────────────────────────────────────────────────

const state = { forgery: null, P: null, pubHex: '' };

function currentKey() {
	const sel = $('ft-key');
	if (sel.value !== 'custom') {
		const k = SATOSHI_KEYS.find((x) => x.id === sel.value);
		return { pubHex: k.pubkey, preset: k };
	}
	return { pubHex: $('ft-custom').value.trim().toLowerCase().replace(/^0x/, ''), preset: null };
}

function setKeyNote(preset, error) {
	const note = $('ft-keynote');
	note.replaceChildren();
	note.dataset.state = error ? 'error' : '';
	if (error) return note.append(error);
	if (!preset) return note.append('Your own key. The forgery works on any secp256k1 public key.');
	note.append(
		el('strong', {}, `${preset.label}, ${new Date(preset.time).toUTCString().replace(' GMT', ' UTC')}. `),
		preset.status + ' ',
		el('a', { href: `https://mempool.space/tx/${preset.coinbaseTxid}`, rel: 'noopener', target: '_blank' }, 'View the coinbase'),
	);
}

function forge() {
	const { pubHex, preset } = currentKey();
	let P;
	try {
		P = parseSecpPublicKey(pubHex);
	} catch (err) {
		setKeyNote(null, err.message);
		return;
	}
	setKeyNote(preset);
	const method = document.querySelector('input[name="ft-method"]:checked').value;
	state.P = P;
	state.pubHex = pubHex;
	state.forgery = forgeEcdsa(P, { method });
	renderBench();
}

function renderBench() {
	const f = state.forgery;
	const P = state.P;
	$('ft-method-tag').textContent = `${FORGERY_METHODS[f.method].label}, after ${FORGERY_METHODS[f.method].credit}`;
	$('ft-v-pub').replaceChildren(mono(state.pubHex));
	$('ft-v-r').replaceChildren(mono(hex(f.r)));
	$('ft-v-s').replaceChildren(
		mono(hex(f.s)),
		f.s !== toLowS(f.s) ? el('span', { class: 'ft-aside' }, 'High-S. The DER below uses n - s, which verifies too and is what Bitcoin relays.') : null,
	);
	$('ft-v-z').replaceChildren(mono(hex(f.z)));
	$('ft-v-der').replaceChildren(mono(derHex(f.r, f.s)));

	const a = verifyEcdsaHash({ z: f.z, r: f.r, s: f.s, P });
	$('ft-va-math').replaceChildren(
		el('li', {}, code('u1 = z / s'), ' = ', mono(hex(a.u1)), el('span', { class: 'ft-eq' }, a.u1 === f.a ? 'the forger\'s a' : '')),
		el('li', {}, code('u2 = r / s'), ' = ', mono(hex(a.u2)), el('span', { class: 'ft-eq' }, a.u2 === f.b ? (f.b === 1n ? 'exactly 1' : 'the forger\'s b') : '')),
		el('li', {}, code('x(u1·G + u2·P)'), ' = ', mono(hex(a.x)), el('span', { class: 'ft-eq' }, a.valid ? 'equals r' : 'does not equal r')),
	);
	renderClaim();
	steps();
}

function renderClaim() {
	const f = state.forgery;
	if (!f) return;
	const msg = $('ft-claim').value;
	const zMsg = bitcoinMessageHash(msg);
	const zRaw = sha256Int(msg);
	const b = verifyEcdsaHash({ z: zMsg, r: f.r, s: f.s, P: state.P });
	const rawOk = verifyEcdsaHash({ z: zRaw, r: f.r, s: f.s, P: state.P }).valid;
	$('ft-vb-math').replaceChildren(
		el('li', {}, code('z = signed-message hash'), ' = ', mono(hex(zMsg))),
		el('li', {}, code('x(u1·G + u2·P)'), ' = ', mono(b.x != null ? hex(b.x) : 'infinity'), el('span', { class: 'ft-eq ft-eq-bad' }, b.valid ? 'equals r' : 'does not equal r')),
		el('li', {}, `Plain SHA-256 of the message: ${rawOk ? 'verifies' : 'also rejected'}.`),
	);
	const nobleHash = nobleVerifyHash({ z: f.z, r: f.r, s: f.s, P: state.P });
	const nobleMsg = nobleVerifyHash({ z: zMsg, r: f.r, s: f.s, P: state.P });
	$('ft-proof-line').replaceChildren(
		'Checked twice: by the math shown here, and by ',
		code('@noble/curves'),
		` secp256k1.verify, which returned ${nobleHash} for the hash and ${nobleMsg} for the message.`,
	);
}

function steps() {
	const f = state.forgery;
	const two = f.method === 'two-scalar';
	const items = two
		? [
				['Pick two random numbers', ['a = ', mono(hex(f.a)), el('br'), 'b = ', mono(hex(f.b))]],
				['Combine them with the public key', [code('R = a·G + b·P'), '. No private key needed: P is public.']],
				['Take r from R', [code('r = R.x mod n'), ' = ', mono(hex(f.r))]],
				['Choose s so the verifier gets b back', [code('s = r / b'), ' = ', mono(hex(f.s))]],
				['Choose z so the verifier gets a back', [code('z = r·a / b'), ' = ', mono(hex(f.z))]],
				['The verifier rebuilds R', [code('u1 = z/s = a'), ', ', code('u2 = r/s = b'), ', so ', code('u1·G + u2·P = R'), ' and its x is r. Valid.']],
			]
		: [
				['Pick one random number', ['a = ', mono(hex(f.a))]],
				['Add it to the public key', [code('R = a·G + P'), '. Again, P is public.']],
				['Take r from R', [code('r = R.x mod n'), ' = ', mono(hex(f.r))]],
				['Set s equal to r', [code('s = r'), ', so the verifier gets ', code('u2 = r/s = 1'), '.']],
				['Set z to r times a', [code('z = r·a'), ' = ', mono(hex(f.z))]],
				['The verifier rebuilds R', [code('u1 = z/s = a'), ', ', code('u2 = 1'), ', so ', code('u1·G + u2·P = a·G + P = R'), '. Valid.']],
			];
	$('ft-steps').replaceChildren(...items.map(([h, body]) => el('li', {}, el('h3', {}, h), el('p', {}, ...body))));
}

// ── Replay and SIGHASH_SINGLE ───────────────────────────────────────────────

const replay = replayExample();

function renderReplay() {
	const row = (k, ...v) => el('div', {}, el('dt', {}, k), el('dd', {}, ...v));
	$('ft-replay').replaceChildren(
		row('Transaction', el('a', { href: `https://mempool.space/tx/${replay.txid}`, rel: 'noopener', target: '_blank', class: 'ft-mono' }, replay.txid)),
		row('Spends', `${replay.spends.label} coinbase, 50 BTC`),
		row('Pays', `${replay.outputs[0].btc} BTC to Hal Finney, ${replay.outputs[1].btc} BTC back as change`),
		row('r', mono(hex(replay.r))),
		row('s', mono(hex(replay.s))),
		row('Signed hash', mono(hex(replay.z)), el('span', { class: 'ft-aside' }, 'Recomputed here from the raw transaction (legacy sighash, ALL).')),
		row('Verdict', el('span', { class: 'ft-pill', 'data-state': replay.valid && replay.nobleValid ? 'success' : 'danger' }, replay.valid && replay.nobleValid ? 'Genuine, for that transaction' : 'Failed')),
	);
}

const pill = (ok, validState, badText = 'Rejected', okText = 'Valid') =>
	el('span', { class: 'ft-pill', 'data-state': ok ? validState : 'danger' }, ok ? okText : badText);

function renderSingle() {
	const d = sighashSingleDemo();
	// A valid SIGHASH_SINGLE signature is the quirk (warn); a valid SIGHASH_ALL one is a normal, honest signature (success).
	const col = (title, sub, x, validState) =>
		el(
			'div',
			{ class: 'ft-single-col' },
			el('h4', {}, title),
			el('p', { class: 'ft-aside' }, sub),
			el('dl', { class: 'ft-vals ft-vals-compact' },
				el('div', {}, el('dt', {}, 'Victim digest'), el('dd', {}, mono(hex(x.victimDigest)))),
				el('div', {}, el('dt', {}, 'Attacker digest'), el('dd', {}, mono(hex(x.attackerDigest)))),
				el('div', {}, el('dt', {}, 'Victim tx'), el('dd', {}, pill(x.validOnVictim, validState))),
				el('div', {}, el('dt', {}, 'Attacker tx'), el('dd', {}, pill(x.validOnAttacker, validState, 'Rejected', 'Valid: same signature'))),
			),
		);
	$('ft-single').replaceChildren(
		el('p', { class: 'ft-aside' }, 'Throwaway key ', mono(d.pubkey.slice(0, 18) + '...'), ' signs input 1 of a victim transaction with one output. The attacker builds a different transaction that spends the same coin to themselves.'),
		el('div', { class: 'ft-single-grid' },
			col('SIGHASH_SINGLE', 'The quirk: no output 1, so the digest is the constant 1.', d.single, 'warn'),
			col('SIGHASH_ALL', 'The normal case: the digest covers the whole transaction.', d.all, 'success'),
		),
	);
}

// ── Inspector ───────────────────────────────────────────────────────────────

function setResult(box, stateName, title, ...body) {
	box.dataset.state = stateName;
	box.replaceChildren(el('p', { class: 'ft-result-title' }, title), ...body.filter(Boolean).map((b) => (b instanceof Node ? b : el('p', { class: 'ft-result-body' }, b))));
}

function inspectorMode() {
	return document.querySelector('input[name="ft-i-mode"]:checked').value;
}

function syncInspectorMode() {
	const hashMode = inspectorMode() === 'hash';
	$('ft-i-hash-wrap').hidden = !hashMode;
	$('ft-i-msg-wrap').hidden = hashMode;
}

function presetName(pubHex) {
	try {
		const P = parseSecpPublicKey(pubHex);
		return SATOSHI_KEYS.find((k) => parseSecpPublicKey(k.pubkey).equals(P))?.label ?? null;
	} catch {
		return null;
	}
}

function inspect(e) {
	e?.preventDefault();
	const box = $('ft-result');
	let P, sig;
	try {
		P = parseSecpPublicKey($('ft-i-pub').value);
	} catch (err) {
		return setResult(box, 'error', 'Check the public key', err.message);
	}
	try {
		sig = parseSignature($('ft-i-sig').value);
	} catch (err) {
		return setResult(box, 'error', 'Check the signature', err.message);
	}
	const { r, s } = sig;
	const keyName = presetName($('ft-i-pub').value);
	const keyLine = keyName ? `The key is Satoshi's ${keyName} key. ` : '';
	const seen = findReplay(r, s);
	const replayNote = seen
		? el('p', { class: 'ft-result-body' }, `This exact signature is already public: it is in transaction `, el('a', { href: `https://mempool.space/tx/${seen.txid}`, rel: 'noopener', target: '_blank', class: 'ft-mono' }, seen.txid.slice(0, 16) + '...'), `, block ${seen.height}, signed in January 2009. Copying it proves nothing about the person posting it.`)
		: null;

	if (inspectorMode() === 'hash') {
		const t = $('ft-i-hash').value.trim().replace(/^0x/i, '');
		if (!/^[0-9a-f]{1,64}$/i.test(t)) return setResult(box, 'error', 'Check the hash', 'Enter z as up to 64 hex characters.');
		const z = BigInt('0x' + t);
		const ok = nobleVerifyHash({ z, r, s, P });
		if (seen && ok) return setResult(box, 'warn', 'Replayed: a real signature, over an old transaction', replayNote, keyLine + 'It verifies because it signs that 2009 payment. A hash is not a statement.');
		if (ok && z === SIGHASH_ONE) return setResult(box, 'warn', 'The SIGHASH_SINGLE constant', `${keyLine}The hash is 0x01 followed by 31 zero bytes, the value the legacy SIGHASH_SINGLE bug signs. It covers no message at all.`);
		if (ok)
			return setResult(
				box,
				'warn',
				'Valid, and it proves nothing',
				`${keyLine}The signature verifies against this hash, but without the message behind the hash, anyone can produce this for any public key. Exhibit A at the top of the page is one. Ask for the message itself.`,
			);
		return setResult(box, 'danger', 'Does not verify', `${keyLine}The signature does not match this hash under this key, even with the hash handed over directly.`, replayNote);
	}

	const msg = $('ft-i-msg').value;
	if (!msg) return setResult(box, 'error', 'Add the message', 'Paste the exact message, or switch to "Only a hash" if that is all you were given.');
	const viaPrefix = nobleVerifyHash({ z: bitcoinMessageHash(msg), r, s, P });
	const viaRaw = !viaPrefix && nobleVerifyHash({ z: sha256Int(msg), r, s, P });
	if (viaPrefix || viaRaw)
		return setResult(
			box,
			'success',
			'Genuine signature over this message',
			`${keyLine}Verified ${viaPrefix ? 'in the Bitcoin signed-message format, the same check as verifymessage' : 'over the plain SHA-256 of the message'}. The holder of this private key signed exactly this text.`,
			'That proves control of the key, not identity, and only if the message was chosen fresh by someone else. An old signed message can be reposted forever.',
		);
	if (seen) return setResult(box, 'warn', 'Replayed: a real signature, over a different statement', replayNote, `${keyLine}It does not verify against this message, because what it signs is that old transaction.`);
	return setResult(box, 'danger', 'Does not verify', `${keyLine}The signature does not match this message under this key, in the signed-message format or as plain SHA-256. Check for whitespace or line-ending differences.`);
}

function loadInspector({ pubHex, sigHex, mode, hash = '', message = '' }) {
	$('ft-i-pub').value = pubHex;
	$('ft-i-sig').value = sigHex;
	document.querySelector(`input[name="ft-i-mode"][value="${mode}"]`).checked = true;
	$('ft-i-hash').value = hash;
	$('ft-i-msg').value = message;
	syncInspectorMode();
	inspect();
	$('inspector').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
}

// ── Solana ──────────────────────────────────────────────────────────────────

function solana(e) {
	e?.preventDefault();
	const box = $('ft-s-result');
	let bytes;
	try {
		bytes = decodeSolanaAddress($('ft-s-addr').value);
	} catch (err) {
		return setResult(box, 'error', 'Check the address', err.message);
	}
	const msg = $('ft-s-msg').value;
	const res = attemptEd25519Forgery(bytes, msg);
	if (res.offCurve)
		return setResult(
			box,
			'warn',
			'Off the curve: no private key exists',
			'This address is not an Ed25519 point. It is a program-derived address, which Solana programs sign for through the runtime. No signature over it can exist, forged or genuine.',
		);
	if (res.smallOrder)
		return setResult(
			box,
			'warn',
			'A degenerate point: not a wallet',
			'These bytes decode to a point of tiny order, like the all-zero System Program id. No keypair produces such an address, and a strict verifier refuses it as a public key. It is a program id, not something anyone signs for.',
		);
	const list = el(
		'ul',
		{ class: 'ft-math' },
		el('li', {}, 'Forger picks ', code('s'), ' = ', mono(hex(res.s))),
		el('li', {}, 'Forger picks ', code('k'), ' = ', mono(hex(res.k))),
		el('li', {}, 'Forger sets ', code('R = s·B - k·A'), ' = ', mono('0x' + res.R)),
		el('li', {}, 'Verifier computes ', code('k = SHA-512(R || A || M) mod L'), ' = ', mono(hex(res.kVerifier)), el('span', { class: 'ft-eq ft-eq-bad' }, res.kVerifier === res.k ? 'matches' : 'does not match')),
	);
	return setResult(
		box,
		res.valid ? 'success' : 'danger',
		res.valid ? 'Accepted (this should never happen)' : 'Rejected by ed25519.verify',
		list,
		'The verifier, not the forger, decides k. The verdict comes from @noble/curves ed25519.verify in strict RFC 8032 mode.',
	);
}

// ── Wiring ──────────────────────────────────────────────────────────────────

async function copy(btn, text) {
	const label = btn.textContent;
	try {
		await navigator.clipboard.writeText(text);
		btn.textContent = 'Copied';
	} catch {
		btn.textContent = 'Copy blocked by the browser';
	}
	setTimeout(() => (btn.textContent = label), 1400);
}

function init() {
	const sel = $('ft-key');
	sel.replaceChildren(
		...SATOSHI_KEYS.map((k) => el('option', { value: k.id }, `${k.label} (${k.time.slice(0, 10)})`)),
		el('option', { value: 'custom' }, 'Any other key...'),
	);
	sel.addEventListener('change', () => {
		$('ft-custom-wrap').hidden = sel.value !== 'custom';
		if (sel.value === 'custom') $('ft-custom').focus();
		else forge();
	});
	$('ft-custom').addEventListener('change', forge);
	$('ft-custom').addEventListener('keydown', (e) => e.key === 'Enter' && forge());
	document.querySelectorAll('input[name="ft-method"]').forEach((r) => r.addEventListener('change', forge));
	$('ft-forge').addEventListener('click', forge);
	$('ft-claim').addEventListener('input', renderClaim);

	document.querySelectorAll('[data-copy]').forEach((btn) =>
		btn.addEventListener('click', () => {
			const f = state.forgery;
			const text = { sig: toHex32(f.r) + toHex32(f.s), der: derHex(f.r, f.s), z: toHex32(f.z) }[btn.dataset.copy];
			copy(btn, text);
		}),
	);

	$('ft-to-inspector').addEventListener('click', () =>
		loadInspector({ pubHex: state.pubHex, sigHex: toHex32(state.forgery.r) + toHex32(state.forgery.s), mode: 'hash', hash: toHex32(state.forgery.z) }),
	);
	$('ft-replay-load').addEventListener('click', () =>
		loadInspector({ pubHex: replay.spends.pubkey, sigHex: toHex32(replay.r) + toHex32(replay.s), mode: 'message', message: 'I am Satoshi Nakamoto' }),
	);

	$('ft-single-run').addEventListener('click', renderSingle);
	document.querySelectorAll('input[name="ft-i-mode"]').forEach((r) => r.addEventListener('change', syncInspectorMode));
	$('ft-inspector').addEventListener('submit', inspect);
	$('ft-i-clear').addEventListener('click', () => {
		$('ft-inspector').reset();
		syncInspectorMode();
		setResult($('ft-result'), 'idle', 'Nothing checked yet', 'Paste a claim above, or load Exhibit A or the block 170 signature with the buttons in the sections above.');
	});

	$('ft-s-addr').value = THREE_MINT;
	$('ft-sol').addEventListener('submit', solana);

	document.addEventListener('keydown', (e) => {
		if (e.key.toLowerCase() !== 'f' || e.metaKey || e.ctrlKey || e.altKey) return;
		if (e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
		e.preventDefault();
		forge();
	});

	forge();
	renderReplay();
	renderSingle();
	solana();
}

init();
