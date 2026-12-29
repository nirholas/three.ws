// options.js: the settings page. Connects or disconnects the API key, stores
// the default quality and notification preference, and finishes a right-click
// that happened before a key was connected.

import { connectKey, disconnectKey, readAccount } from './account.js';

const $ = (id) => document.getElementById(id);

function setMsg(el, text, tone) {
	el.textContent = text || '';
	el.className = `field-msg${tone ? ` ${tone}` : ''}`;
}

async function renderAccount() {
	const acct = await readAccount();
	$('connected').hidden = !acct;
	$('disconnected').hidden = Boolean(acct);
	$('acct-pill').textContent = acct ? `Connected as ${acct.account?.name || 'your three.ws account'}` : '';
	$('pending-go').disabled = !acct;
	return acct;
}

$('key-form').addEventListener('submit', async (e) => {
	e.preventDefault();
	const btn = $('key-save');
	btn.disabled = true;
	setMsg($('key-msg'), 'Checking the key with three.ws...');
	try {
		const account = await connectKey($('key-input').value);
		$('key-input').value = '';
		setMsg($('key-msg'), `Connected as ${account.name}. Click the three.ws Forge button in your toolbar to make a model.`, 'ok');
		await renderAccount();
		if (!$('pending-card').hidden) $('pending-go').focus();
	} catch (err) {
		setMsg($('key-msg'), err.message, 'warn');
		$('key-input').focus();
	} finally {
		btn.disabled = false;
	}
});

$('disconnect').addEventListener('click', async () => {
	await disconnectKey();
	setMsg($('key-msg'), 'Disconnected. The key was removed from this browser. To revoke it everywhere, delete it on three.ws/dashboard/api-keys.');
	await renderAccount();
});

// ── preferences ────────────────────────────────────────────────────────────

async function savePrefs(patch) {
	const { settings = {} } = await chrome.storage.sync.get('settings');
	await chrome.storage.sync.set({ settings: { ...settings, ...patch } });
	setMsg($('prefs-msg'), 'Saved.', 'ok');
}

$('tier').addEventListener('change', (e) => savePrefs({ tier: e.target.value }));
$('notify').addEventListener('change', (e) => savePrefs({ notify: e.target.checked }));

// ── a right-click made before the key was connected ────────────────────────

const PENDING_TEXT = $('pending-text').textContent;

/** Draws the card from storage alone, so it can be called again for a newer image. */
async function renderPending() {
	const { pendingImage } = await chrome.storage.local.get('pendingImage');
	$('pending-card').hidden = !pendingImage;
	if (!pendingImage) return;
	const { imageUrl, problem, error } = pendingImage;
	$('pending-img').hidden = Boolean(problem);
	if (!problem) $('pending-img').src = imageUrl;
	$('pending-text').textContent = problem || PENDING_TEXT;
	$('pending-go').hidden = Boolean(problem);
	$('pending-go').disabled = !(await readAccount());
	$('pending-drop').hidden = false;
	setMsg($('pending-msg'), error, 'warn');
}

$('pending-go').addEventListener('click', async () => {
	const { pendingImage } = await chrome.storage.local.get('pendingImage');
	if (!pendingImage) return;
	const { imageUrl, pageUrl } = pendingImage;
	const btn = $('pending-go');
	btn.disabled = true;
	setMsg($('pending-msg'), 'Sending to three.ws...');
	// Remove it first: this tab may be closed before the answer comes, and an image
	// left behind would invite sending it again.
	await chrome.storage.local.remove('pendingImage');
	const res = await chrome.runtime
		.sendMessage({ type: 'forge-image', imageUrl, pageUrl })
		.catch(() => ({ error: 'Could not send the image. Try again.' }));
	const error = res?.error || (res?.job?.status === 'failed' && res.job.error);
	if (error) {
		await chrome.storage.local.set({ pendingImage: { imageUrl, pageUrl, error } });
		await renderPending();
		return;
	}
	setMsg($('pending-msg'), 'Started. Open the three.ws Forge button in your toolbar to watch it build.', 'ok');
	btn.hidden = true;
	$('pending-drop').hidden = true;
});

// This page is often still open from the install when the first right-click comes.
chrome.storage.onChanged.addListener((changes, area) => {
	if (area === 'local' && changes.pendingImage?.newValue) renderPending();
});

$('pending-drop').addEventListener('click', async () => {
	await chrome.storage.local.remove('pendingImage');
	$('pending-card').hidden = true;
});

// ── boot ───────────────────────────────────────────────────────────────────

(async () => {
	const { settings = {} } = await chrome.storage.sync.get('settings');
	$('tier').value = settings.tier || 'draft';
	$('notify').checked = settings.notify !== false;
	await renderPending();
	const acct = await renderAccount();
	if (!acct) $('key-input').focus();
})();
