// Shared <model-viewer> shim, loaded as a classic script on every page that
// renders a model-viewer. Two concerns live here:
//   1. Registers the EXT_meshopt_compression decoder as early as possible
//      (the original purpose of this file, details below).
//   2. Orbit hold: once the user drags a camera-controls viewer to an angle,
//      auto-rotate is stopped for good so the turntable never carries the
//      model away from the angle they chose (second IIFE at the bottom).
//
// Registers the EXT_meshopt_compression decoder with <model-viewer> as early as
// possible — before any <model-viewer> begins loading, including an eager,
// above-the-fold one whose GLB ships meshopt-compressed.
//
// model-viewer auto-loads the Draco and KTX2 decoders but leaves Meshopt unset.
// Every server-baked avatar (the /api/avatars/<id>/glb lane and Forge output)
// emits EXT_meshopt_compression, so without this the viewer throws
//   "THREE.GLTFLoader: setMeshoptDecoder must be called before loading
//    compressed files"
// and the model never renders.
//
// Timing matters: model-viewer captures its loader's decoder config at the moment
// a load STARTS, not when the GLB finishes downloading. Setting the static
// `meshoptDecoderLocation` after a load has begun is too late — the in-flight
// loader was already built without it. A deferred module that runs *after*
// model-viewer's own module therefore loses the race for an eager element (the
// element upgrades and loads in the microtask between the two module scripts —
// exactly the cz.glb failure seen on /register).
//
// To always win that race this file:
//   1. sets the property synchronously if the element is already defined,
//   2. intercepts customElements.define() so the property is set the instant
//      'model-viewer' is defined — before the element upgrades and loads, and
//   3. keeps a whenDefined() fallback for older browsers.
//
// Load it as a CLASSIC script (no type="module"). Classic scripts execute during
// parsing, before deferred module scripts (model-viewer is one), so the define()
// interceptor is installed before model-viewer is ever defined. It has no imports
// or exports, so it also runs correctly if a page still loads it as a module.
(function () {
	if (!window.customElements) return;
	// Served from our own origin (public/vendor/, vendored from the meshoptimizer
	// npm package by scripts/vendor-meshopt-decoder.mjs). It used to hotlink
	// jsdelivr, which made every compressed model on the site unrenderable for
	// anyone the CDN is slow or blocked for, and added a second DNS + TLS
	// handshake to the critical path of the first 3D frame on a phone.
	var DECODER_URL = '/vendor/meshopt_decoder.js';
	// KTX2 textures need the Basis transcoder. model-viewer's default (a 2021
	// gstatic build) calls `new Function`, which the site CSP blocks, so a KTX2
	// model never finished loading. Same-origin, eval-free copy of the three.js
	// build, vendored by scripts/vendor-basis-transcoder.mjs.
	var TRANSCODER_URL = '/vendor/basis/';

	function applyTo(ctor) {
		if (ctor && ctor.ktx2TranscoderLocation !== TRANSCODER_URL) {
			try {
				ctor.ktx2TranscoderLocation = TRANSCODER_URL;
			} catch (e) {
				/* property not writable in this build: the default stands */
			}
		}
		// `meshoptDecoderLocation` is a writable static on model-viewer; guard the
		// assignment so a future read-only build degrades to a no-op rather than
		// throwing and taking the page's module graph down with it.
		if (ctor && !ctor.meshoptDecoderLocation) {
			try {
				ctor.meshoptDecoderLocation = DECODER_URL;
			} catch (e) {
				/* property not writable in this build — nothing more we can do */
			}
		}
	}

	// 1. Helper ran after model-viewer was defined → set it now, synchronously.
	applyTo(customElements.get('model-viewer'));

	// 2. Helper ran before model-viewer was defined (classic script during parse)
	//    → patch define() so the decoder is registered the moment the element is
	//    defined, before its first reactive update kicks off a load. Idempotent:
	//    a flag prevents double-wrapping if this file is included twice.
	if (!customElements.get('model-viewer') && !customElements.__meshoptDefinePatched) {
		customElements.__meshoptDefinePatched = true;
		var nativeDefine = customElements.define;
		customElements.define = function (name, ctor, options) {
			var result = nativeDefine.call(this, name, ctor, options);
			if (name === 'model-viewer') applyTo(ctor);
			return result;
		};
	}

	// 3. Belt-and-suspenders: covers any path where (1) and (2) both miss.
	customElements.whenDefined('model-viewer').then(function (resolved) {
		applyTo(resolved || customElements.get('model-viewer'));
	});
	// 4. Recover a decoder fetch that failed. model-viewer fetches the decoder
	//    the moment its location is set and keeps that one promise for the
	//    page's life, so one failed fetch (the connection dropped) logged an
	//    unhandled rejection and then failed every compressed model after it.
	//    Keep that rejection out of the console and set a fresh location once
	//    the network is back, which makes model-viewer fetch again. The same
	//    recovery lives in src/shared/model-viewer-loader.js under the same
	//    window flag, so a page that loads both installs it once.
	if (window.__twsMeshoptRecovery) return;
	window.__twsMeshoptRecovery = true;
	var RETRY_LIMIT = 5;
	var RETRY_BASE_MS = 2000;
	var attempt = 0;
	var waitingForOnline = false;
	function isDecoderScript(t) {
		if (!t || t.tagName !== 'SCRIPT' || !t.src) return false;
		try {
			return new URL(t.src, location.href).pathname === DECODER_URL;
		} catch (e) {
			return false;
		}
	}
	function refetch() {
		waitingForOnline = false;
		var ctor = customElements.get('model-viewer');
		if (!ctor || attempt >= RETRY_LIMIT) return;
		attempt += 1;
		try {
			ctor.meshoptDecoderLocation = DECODER_URL + '?retry=' + attempt;
		} catch (e) {
			/* read-only in some future build: nothing more to do */
		}
	}
	window.addEventListener(
		'error',
		function (e) {
			if (!isDecoderScript(e.target)) return;
			if (navigator.onLine === false) {
				if (waitingForOnline) return;
				waitingForOnline = true;
				window.addEventListener('online', refetch, { once: true });
				return;
			}
			setTimeout(refetch, RETRY_BASE_MS * Math.pow(2, attempt));
		},
		true,
	);
	window.addEventListener('unhandledrejection', function (e) {
		if (e.reason instanceof Event && isDecoderScript(e.reason.target)) e.preventDefault();
	});
})();

// Orbit hold: a user who drags a model to an angle wants to KEEP that angle.
// model-viewer only pauses auto-rotate during interaction and resumes after
// auto-rotate-delay (default 3000 ms; several of our surfaces set 0), so the
// turntable would spin the model right back off the angle they chose. The
// moment a real drag happens (or an arrow-key orbit), auto-rotate is removed
// permanently on that element.
//
// Delegated on document so it covers every current and future <model-viewer>,
// including ones injected via innerHTML long after this script ran. Pointer
// events are composed, so they retarget out of model-viewer's shadow root and
// appear here with the host element on the composed path. Only elements with
// camera-controls are touched: display-only hero turntables (no user orbit)
// keep spinning by design. A tap without movement also leaves the turntable
// alone; only a deliberate drag claims the camera.
(function () {
	if (typeof document === 'undefined' || window.__mvOrbitHoldInstalled) return;
	window.__mvOrbitHoldInstalled = true;
	var DRAG_PX = 6;

	function findViewer(event) {
		var path = event.composedPath ? event.composedPath() : [event.target];
		for (var i = 0; i < path.length; i++) {
			if (path[i] && path[i].tagName === 'MODEL-VIEWER') return path[i];
		}
		return null;
	}

	function holdOrbit(mv) {
		if (mv.__orbitHeld) return;
		mv.__orbitHeld = true;
		mv.removeAttribute('auto-rotate');
		// Some surfaces re-add auto-rotate later (e.g. marketplace-detail toggles
		// it on viewport re-entry). The user's chosen angle wins: strip it again
		// whenever it reappears. Removing it inside the callback re-fires the
		// observer once for the removal, which no-ops on the hasAttribute check.
		if (window.MutationObserver) {
			new MutationObserver(function () {
				if (mv.hasAttribute('auto-rotate')) mv.removeAttribute('auto-rotate');
			}).observe(mv, { attributes: true, attributeFilter: ['auto-rotate'] });
		}
	}

	document.addEventListener(
		'pointerdown',
		function (e) {
			var mv = findViewer(e);
			if (!mv || mv.__orbitHeld) return;
			if (!mv.hasAttribute('camera-controls') || !mv.hasAttribute('auto-rotate')) return;
			var startX = e.clientX;
			var startY = e.clientY;
			var pointerId = e.pointerId;
			function onMove(ev) {
				if (ev.pointerId !== pointerId) return;
				if (Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY) < DRAG_PX) return;
				holdOrbit(mv);
				cleanup();
			}
			function cleanup() {
				mv.removeEventListener('pointermove', onMove);
				mv.removeEventListener('pointerup', cleanup);
				mv.removeEventListener('pointercancel', cleanup);
			}
			mv.addEventListener('pointermove', onMove);
			mv.addEventListener('pointerup', cleanup);
			mv.addEventListener('pointercancel', cleanup);
		},
		true
	);

	// Keyboard orbit (model-viewer moves the camera with the arrow keys when the
	// element is focused) deserves the same hold as a drag.
	document.addEventListener(
		'keydown',
		function (e) {
			if (
				e.key !== 'ArrowLeft' &&
				e.key !== 'ArrowRight' &&
				e.key !== 'ArrowUp' &&
				e.key !== 'ArrowDown'
			) {
				return;
			}
			var mv = findViewer(e);
			if (!mv || mv.__orbitHeld) return;
			if (!mv.hasAttribute('camera-controls') || !mv.hasAttribute('auto-rotate')) return;
			holdOrbit(mv);
		},
		true
	);
})();

// Reduced motion (WCAG 2.3.3, 2.2.2): when the visitor asks the OS for less
// motion, no <model-viewer> turntable spins. Covers every current and future
// element, including ones a page re-arms with auto-rotate later. Stripped
// elements are marked so the turntable comes back if the preference flips to
// no-preference while the page is open (an element the user has already
// orbited keeps the angle they chose).
(function () {
	if (typeof document === 'undefined' || !window.matchMedia || window.__mvReducedMotionInstalled) return;
	window.__mvReducedMotionInstalled = true;
	var query = window.matchMedia('(prefers-reduced-motion: reduce)');
	var MARK = 'data-mv-rotate-held';

	function still(mv) {
		if (!mv.hasAttribute('auto-rotate')) return;
		mv.setAttribute(MARK, '');
		mv.removeAttribute('auto-rotate');
	}

	function stillAll(root) {
		if (root.tagName === 'MODEL-VIEWER') still(root);
		if (root.querySelectorAll) {
			var list = root.querySelectorAll('model-viewer[auto-rotate]');
			for (var i = 0; i < list.length; i++) still(list[i]);
		}
	}

	var observer = window.MutationObserver
		? new MutationObserver(function (records) {
				for (var i = 0; i < records.length; i++) {
					var r = records[i];
					if (r.type === 'attributes') {
						if (r.target.tagName === 'MODEL-VIEWER') still(r.target);
					} else {
						for (var j = 0; j < r.addedNodes.length; j++) {
							if (r.addedNodes[j].nodeType === 1) stillAll(r.addedNodes[j]);
						}
					}
				}
			})
		: null;

	function engage() {
		stillAll(document);
		if (observer) {
			observer.observe(document.documentElement, {
				childList: true,
				subtree: true,
				attributes: true,
				attributeFilter: ['auto-rotate'],
			});
		}
	}

	function release() {
		if (observer) observer.disconnect();
		var held = document.querySelectorAll('model-viewer[' + MARK + ']');
		for (var i = 0; i < held.length; i++) {
			held[i].removeAttribute(MARK);
			if (!held[i].__orbitHeld) held[i].setAttribute('auto-rotate', '');
		}
	}

	if (query.matches) {
		if (document.documentElement) engage();
		else document.addEventListener('DOMContentLoaded', engage);
	}
	var onChange = function (e) {
		if (e.matches) engage();
		else release();
	};
	if (query.addEventListener) query.addEventListener('change', onChange);
	else if (query.addListener) query.addListener(onChange);
})();
