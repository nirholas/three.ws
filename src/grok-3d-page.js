// /grok/3d: the Grok × three.ws release page. The Grok Imagine clip and the
// avatar dancing the motion captured from it play side by side, in step, with
// one control to pause both.

const $ = (id) => document.getElementById(id);
const video = $('g3-video');
const model = $('g3-model');
const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

let modelReady = false;
let playing = !reducedMotion;
let lastVideoTime = 0;

// The capture was cut from the clip frame for frame, so the clip's clock is
// the avatar's clock. Nudge the avatar only when it drifts, and restart it
// with the clip on every loop.
const DRIFT_S = 0.12;
function syncModel() {
	if (!modelReady || !playing) return;
	const t = video.currentTime;
	const wrapped = t < lastVideoTime;
	lastVideoTime = t;
	const duration = model.duration || 0;
	if (!(duration > 0)) return;
	const target = Math.min(t, duration);
	if (wrapped || Math.abs(model.currentTime - target) > DRIFT_S) model.currentTime = target;
}

function setPlaying(next) {
	playing = next;
	const btn = $('g3-pause');
	btn.textContent = next ? 'Pause' : 'Play';
	btn.setAttribute('aria-pressed', String(!next));
	if (next) {
		video.play().catch(() => {});
		if (modelReady) model.play();
	} else {
		video.pause();
		if (modelReady) model.pause();
	}
	$('g3-announce').textContent = next ? 'Playing' : 'Paused';
}

function onModelLoad() {
	modelReady = true;
	$('g3-model-loading').hidden = true;
	if (playing) {
		model.play();
		model.currentTime = Math.min(video.currentTime, model.duration || 0);
	} else model.pause();
}

function init() {
	video.addEventListener('timeupdate', syncModel);
	video.addEventListener('error', () => {
		$('g3-video-error').hidden = false;
	});
	if (!playing) {
		video.removeAttribute('autoplay');
		video.pause();
	}

	// A cached GLB can finish before this module runs, so the load event may
	// already have fired: <model-viewer> says so through `loaded`.
	if (model.loaded) onModelLoad();
	else model.addEventListener('load', onModelLoad, { once: true });
	model.addEventListener('error', () => {
		$('g3-model-loading').hidden = true;
		$('g3-model-error').hidden = false;
	});

	$('g3-pause').addEventListener('click', () => setPlaying(!playing));
	setPlaying(playing);
	$('g3-announce').textContent = '';
}

init();
