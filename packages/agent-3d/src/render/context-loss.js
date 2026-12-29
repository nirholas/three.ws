// WebGL context loss, handled the way a production viewer has to.
//
// Browsers drop a WebGL context when the GPU driver resets, the GPU process
// crashes, or a page opens more contexts than the browser allows (Chrome keeps
// 16). Without a handler the canvas freezes or goes black for good. Calling
// preventDefault() on `webglcontextlost` is what tells the browser the page can
// restore; three.js then re-initialises its GL state on `webglcontextrestored`
// and re-uploads geometry and textures lazily. Anything rendered INTO a GPU
// target (PMREM environments, baked render targets) is gone and must be rebuilt
// by the caller in `onRestored`.

const NOTICE_TEXT = 'The graphics driver reset. The 3D view will come back on its own in a moment.';

function createNotice(canvas) {
	const host = canvas.parentElement;
	if (!host) return null;
	const el = document.createElement('div');
	el.setAttribute('role', 'status');
	el.textContent = NOTICE_TEXT;
	// Chrome resting on media, so scrim and on-scrim tokens (they do not flip
	// with the theme). Literal fallbacks cover embeds on pages without tokens.css.
	Object.assign(el.style, {
		position: 'absolute',
		left: '50%',
		top: '50%',
		transform: 'translate(-50%, -50%)',
		maxWidth: '22rem',
		padding: 'var(--space-sm, 0.618rem) var(--space-md, 1rem)',
		borderRadius: 'var(--radius-md, 10px)',
		border: '1px solid var(--on-scrim-stroke, rgba(255, 255, 255, 0.16))',
		background: 'var(--scrim-strong, rgba(0, 0, 0, 0.78))',
		color: 'var(--on-scrim-bright, #ffffff)',
		fontFamily: "var(--font-body, 'Inter', system-ui, sans-serif)",
		fontSize: 'var(--text-md, 13px)',
		fontWeight: 'var(--weight-medium, 500)',
		lineHeight: 'var(--leading-tight, 1.382)',
		textAlign: 'center',
		zIndex: '5',
		pointerEvents: 'none',
	});
	if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
	host.appendChild(el);
	return el;
}

/**
 * Keep a canvas recoverable across WebGL context loss.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {object} [opts]
 * @param {() => void} [opts.onLost] stop drawing here
 * @param {() => void} [opts.onRestored] rebuild GPU-rendered resources, then resume
 * @param {boolean} [opts.notice=true] show a status overlay while the context is lost
 * @returns {{ readonly lost: boolean, detach: () => void }}
 */
export function handleContextLoss(canvas, opts = {}) {
	const { onLost, onRestored, notice = true } = opts;
	let lost = false;
	let noticeEl = null;

	const hide = () => {
		noticeEl?.remove();
		noticeEl = null;
	};
	const lostHandler = (e) => {
		e.preventDefault();
		lost = true;
		if (notice && !noticeEl) noticeEl = createNotice(canvas);
		onLost?.();
	};
	const restoredHandler = () => {
		lost = false;
		hide();
		onRestored?.();
	};

	canvas.addEventListener('webglcontextlost', lostHandler);
	canvas.addEventListener('webglcontextrestored', restoredHandler);

	return {
		get lost() {
			return lost;
		},
		detach() {
			hide();
			canvas.removeEventListener('webglcontextlost', lostHandler);
			canvas.removeEventListener('webglcontextrestored', restoredHandler);
		},
	};
}
