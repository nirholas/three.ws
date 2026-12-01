// options.js: the settings page. Connects or disconnects the API key, stores
// the default quality and notification preference, and finishes a right-click
// that happened before a key was connected.

import { imageUrlProblem } from './forge-api.js';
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

async function renderPending() {
	const { pendingImage } = await chrome.storage.local.get('pendingImage');
	$('pending-card').hidden = !pendingImage;
	if (!pendingImage) return;
	const problem = imageUrlProblem(pendingImage.imageUrl);
	if (problem) {
		$('pending-img').hidden = true;
		$('pending-text').textContent = problem;
		$('pending-go').hidden = true;
		return;
	}
	$('pending-img').src = pendingImage.imageUrl;
}

$('pending-go').addEventListener('click', async () => {
	const { pendingImage } = await chrome.storage.local.get('pendingImage');
	if (!pendingImage) return;
	const btn = $('pending-go');
	btn.disabled = true;
	setMsg($('pending-msg'), 'Sending to three.ws...');
	const res = await chrome.runtime.sendMessage({ type: 'forge-image', imageUrl: pendingImage.imageUrl, pageUrl: pendingImage.pageUrl });
	if (res?.job?.status === 'failed' || res?.error) {
		setMsg($('pending-msg'), res?.job?.error || res.error, 'warn');
		btn.disabled = false;
		return;
	}
	await chrome.storage.local.remove('pendingImage');
	setMsg($('pending-msg'), 'Started. Open the three.ws Forge button in your toolbar to watch it build.', 'ok');
	btn.hidden = true;
	$('pending-drop').hidden = true;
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
