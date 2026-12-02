// Scene Forge player (/scene-forge/play). Opens a scene from the link itself
// (#s=z:..., the same encoding three-live's own play links use) or from a saved
// scene (?scene=<uuid>), runs it in <three-live>, and offers VR and remix.
// AR is the element's own button (WebXR, Scene Viewer, Quick Look via ios-src).

import { createLiveElement, decodeScene, loadThreeLive, loadXrLive, nextLoad, runScript } from './live.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REMIX_KEY = 'scene-forge:remix';

const $ = (id) => document.getElementById(id);

function showError(title, text) {
	$('sfPlayLoading').hidden = true;
	$('sfPlayErrorTitle').textContent = title;
	$('sfPlayErrorText').textContent = text;
	$('sfPlayError').hidden = false;
}

function toast(message) {
	const node = $('sfToast');
	node.textContent = message;
	node.hidden = false;
	node.classList.add('is-on');
	clearTimeout(toast.timer);
	toast.timer = setTimeout(() => {
		node.classList.remove('is-on');
		node.hidden = true;
	}, 2800);
}

/** Resolve what to play: { code, scene } where scene is the saved record when there is one. */
async function resolveSource() {
	const fromHash = await decodeScene(location.hash).catch(() => {
		throw new Error('broken_link');
	});
	if (fromHash) return { code: fromHash, scene: null };

	const id = new URLSearchParams(location.search).get('scene');
	if (!id) return null;
	if (!UUID_RE.test(id)) throw new Error('broken_link');
	const res = await fetch(`/api/scene-forge?id=${encodeURIComponent(id)}`);
	if (res.status === 404) throw new Error('not_found');
	if (!res.ok) throw new Error('load_failed');
	const { scene } = await res.json();
	return { code: scene.code, scene };
}

function mountElement(scene) {
	const el = createLiveElement();
	el.setAttribute('ar', '');
	el.setAttribute('ar-modes', 'webxr scene-viewer quick-look');
	if (scene?.files?.usdz) el.setAttribute('ios-src', scene.files.usdz);
	el.className = 'sf-play__live';
	$('sfPlayStage').appendChild(el);
	return el;
}

async function wireXr(scene) {
	if (!scene?.files?.glb || !navigator.xr?.isSessionSupported) return;
	const vr = await navigator.xr.isSessionSupported('immersive-vr').catch(() => false);
	const ar = await navigator.xr.isSessionSupported('immersive-ar').catch(() => false);
	if (!vr && !ar) return;
	const btn = $('sfPlayXr');
	btn.textContent = vr ? 'Enter VR' : 'Enter AR';
	btn.hidden = false;
	btn.addEventListener('click', () => {
		// xr-live carries its own copy of the engine, so it runs the compiled GLB in a fresh page.
		const target = new URL('/scene-forge/play', location.origin);
		target.searchParams.set('scene', scene.id);
		target.searchParams.set('xr', '1');
		location.assign(target);
	});
}

async function playXr(scene) {
	await loadXrLive();
	const el = document.createElement('xr-live');
	el.setAttribute('src', scene.files.glb);
	el.setAttribute('camera-controls', '');
	el.setAttribute('xr-hands', '');
	el.setAttribute('locomotion', '');
	el.className = 'sf-play__live';
	$('sfPlayStage').appendChild(el);
	$('sfPlayLoading').hidden = true;
	$('sfPlayHint').textContent = 'Put on your headset, then use the button in the corner to enter the scene';
	$('sfPlayHint').hidden = false;
}

function wireRemix(code, scene) {
	const btn = $('sfPlayRemix');
	btn.hidden = false;
	btn.addEventListener('click', () => {
		try {
			sessionStorage.setItem(REMIX_KEY, JSON.stringify({ code, title: scene?.title || null, parentId: scene?.id || null }));
		} catch {
			toast('This browser blocked local storage, so the remix could not carry the script.');
			return;
		}
		location.assign('/scene-forge#remix');
	});
}

const MESSAGES = {
	broken_link: ['This link is damaged', 'The scene after the # could not be decoded. Links get cut when they are pasted into some apps; copy the whole link again.'],
	not_found: ['This scene no longer exists', 'Nothing is saved under that scene id. Make a scene of your own in Scene Forge.'],
	load_failed: ['The scene could not load', 'The server did not answer. Check your connection and reload the page.'],
};

async function main() {
	let source;
	try {
		source = await resolveSource();
	} catch (err) {
		const [title, text] = MESSAGES[err.message] || MESSAGES.load_failed;
		showError(title, text);
		return;
	}
	if (!source) {
		$('sfPlayLoading').hidden = true;
		$('sfPlayError').hidden = false;
		return;
	}

	const { code, scene } = source;
	if (scene?.title) document.title = `${scene.title} · Scene Forge · three.ws`;

	if (new URLSearchParams(location.search).get('xr') === '1' && scene?.files?.glb) {
		try {
			await playXr(scene);
		} catch {
			showError('VR could not start', 'This browser could not load the WebXR player. Open the link in a headset browser such as Meta Quest Browser.');
		}
		return;
	}

	try {
		await loadThreeLive();
	} catch {
		showError('The 3D engine could not load', 'Your connection dropped while loading the player. Reload the page to try again.');
		return;
	}

	const el = mountElement(scene);
	const loaded = nextLoad(el, 45_000);
	runScript(el, code);
	try {
		await loaded;
	} catch (err) {
		el.remove();
		showError('This scene failed to run', err?.message || 'The scene script raised an error in the sandbox.');
		wireRemix(code, scene);
		return;
	}

	$('sfPlayLoading').hidden = true;
	$('sfPlayHint').hidden = false;
	setTimeout(() => $('sfPlayHint').classList.add('is-faded'), 6000);
	wireRemix(code, scene);
	wireXr(scene);
	el.addEventListener('meshclick', (e) => {
		const name = e.detail?.name || e.detail?.mesh?.name;
		if (name) toast(name.replace(/[_-]+/g, ' '));
	});
}

window.addEventListener('hashchange', () => location.reload());
main();
