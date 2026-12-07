/**
 * Phone ergonomics for /forge that the stylesheet cannot do on its own.
 *
 *   1. The on-screen keyboard. Mobile browsers open the keyboard over the
 *      layout viewport and shrink only the visual one, so a control pinned to
 *      the bottom of the screen (the sticky Generate button on phones) ends up
 *      underneath the keys. installKeyboardInset publishes how much of the
 *      layout viewport the keyboard covers as `--forge-kb-inset` on the root,
 *      and pages/forge.html lifts the sticky button by that much. On a desktop,
 *      or with the keyboard closed, it stays 0px.
 *
 *   2. The share sheet. On a touch phone the platform share sheet is the share
 *      UI people know: it reaches every messaging app installed, which a panel
 *      of web intents cannot. shareNatively opens it and says what happened, so
 *      the caller keeps the in-page share panel for desktops and for browsers
 *      without navigator.share, and does nothing more when the user simply
 *      dismissed the sheet.
 *
 *   3. Poster first. On a phone network a GLB takes seconds to arrive, and an
 *      empty dark viewer reads as broken. applyViewerPoster puts the
 *      creation's preview still in the viewer (model-viewer's own `poster`)
 *      until the model paints, and marks the shell so the loading skeleton
 *      becomes a veil over the still instead of covering it.
 *
 * Every function takes the window it works on, so tests/forge-mobile.test.js
 * drives them with a plain object instead of a browser.
 */

export const KB_INSET_VAR = '--forge-kb-inset';

/**
 * Pixels of the layout viewport hidden under the on-screen keyboard.
 *
 * The visual viewport ends where the keyboard begins; everything between
 * that edge and the bottom of the layout viewport is covered. Pinch zoom also
 * shrinks the visual viewport, but it shrinks it around its offset, so the
 * sum stays at innerHeight and the inset stays 0.
 *
 * @param {Window} win
 * @returns {number}
 */
export function keyboardInset(win) {
	const vv = win?.visualViewport;
	if (!vv) return 0;
	const covered = win.innerHeight - (vv.offsetTop + vv.height);
	// Below a few pixels this is rounding from fractional device pixel ratios,
	// not a keyboard; publishing it would make the button jitter.
	return covered > 4 ? Math.round(covered) : 0;
}

/**
 * Keep `--forge-kb-inset` on the root in step with the keyboard.
 *
 * @param {Window} [win]
 * @returns {() => void} stops listening and clears the variable
 */
export function installKeyboardInset(win = window) {
	const vv = win.visualViewport;
	const root = win.document.documentElement;
	if (!vv) return () => {};
	let last = -1;
	const update = () => {
		const inset = keyboardInset(win);
		if (inset === last) return;
		last = inset;
		root.style.setProperty(KB_INSET_VAR, `${inset}px`);
	};
	vv.addEventListener('resize', update);
	vv.addEventListener('scroll', update);
	update();
	return () => {
		vv.removeEventListener('resize', update);
		vv.removeEventListener('scroll', update);
		root.style.removeProperty(KB_INSET_VAR);
	};
}

/**
 * Whether the platform share sheet is the right share UI here: the browser
 * has one and the primary pointer is a finger. Desktop browsers that expose
 * navigator.share (Chrome on Windows, Safari on macOS) keep the richer panel.
 *
 * @param {Window} [win]
 */
export function prefersNativeShare(win = window) {
	if (typeof win?.navigator?.share !== 'function') return false;
	return Boolean(win.matchMedia?.('(pointer: coarse)').matches);
}

/**
 * Open the platform share sheet.
 *
 * Must be called synchronously inside the tap handler: navigator.share needs
 * the tap's user activation, which an await before it would spend.
 *
 * @param {{ title?: string, text?: string, url: string }} data
 * @param {Window} [win]
 * @returns {Promise<'shared' | 'cancelled' | 'unavailable'>}
 *   'unavailable' means show another share UI instead
 */
export async function shareNatively(data, win = window) {
	const nav = win?.navigator;
	if (typeof nav?.share !== 'function') return 'unavailable';
	if (typeof nav.canShare === 'function' && !nav.canShare(data)) return 'unavailable';
	try {
		await nav.share(data);
		return 'shared';
	} catch (err) {
		// AbortError is the user closing the sheet: their choice, nothing to do.
		// Anything else (NotAllowedError when activation was lost, a share
		// target that failed) means the sheet did not do its job.
		return err?.name === 'AbortError' ? 'cancelled' : 'unavailable';
	}
}

/**
 * Show a still of the model while the GLB downloads, or clear a previous one.
 *
 * @param {HTMLElement} viewer  the <model-viewer>
 * @param {HTMLElement | null | undefined} shell  its .viewer-shell
 * @param {string | null | undefined} url  the creation's preview image, already sized
 */
export function applyViewerPoster(viewer, shell, url) {
	if (url) {
		viewer.setAttribute('poster', url);
		shell?.classList.add('has-poster');
	} else {
		viewer.removeAttribute('poster');
		shell?.classList.remove('has-poster');
	}
}
