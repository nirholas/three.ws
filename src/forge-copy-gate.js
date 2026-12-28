// Asks before a model that exists only on this computer is copied to three.ws.
//
// A model built by the "This browser" engine (src/forge-browser-engine.js) is a
// blob in this tab. Tools that run on a server, or open the model on another
// page or device, need a public address for it, which means an upload. This gate
// catches a press on one of those tools, asks once, and after a yes makes the
// copy and carries on with the press the visitor made. A no leaves the model
// where it is.
//
// It works on the shared result panel in the capture phase, so the tools
// themselves need no change and a press never reaches them without an address.

/**
 * Controls in the Forge result panel that hand the model's address to a server
 * job, another page or a phone. Tools that work on the file in this tab
 * (download, refine, materials, mesh tools, reel, browser exports) are not here.
 */
export const NEEDS_PUBLIC_COPY = [
	'#forge-rig-btn',
	'#forge-segment-btn',
	'#forge-gameready-btn',
	'#forge-heroclip-btn',
	'#forge-embed-btn',
	'#forge-ar-btn',
	'#forge-irl-btn',
	'#forge-region-btn',
	'#forge-iterate-btn',
	'#iterate-apply',
	'#materials-apply',
	'#open-in-composer',
	'#materialize-it',
	'#print-it',
	'.opt-run',
	'.stylize-card',
	'.export-item[data-needs-copy]',
].join(', ');

/**
 * @param {object} opts
 * @param {HTMLElement} opts.root      the result panel
 * @param {string} opts.selector       controls that need a public address
 * @param {() => boolean} opts.isLocalOnly  true while the model has no public copy
 * @param {(control: HTMLElement) => void} opts.ask  show the question for a control
 */
export function createCopyGate({ root, selector, isLocalOnly, ask }) {
	let waiting = null;

	function onClick(e) {
		const control = e.target.closest?.(selector);
		if (!control || !root.contains(control) || !isLocalOnly()) return;
		// Closing a panel that is already open sends nothing anywhere.
		if (control.getAttribute('aria-expanded') === 'true') return;
		e.preventDefault();
		e.stopImmediatePropagation();
		waiting = control;
		ask(control);
	}
	root.addEventListener('click', onClick, true);

	return {
		/** The control the visitor pressed, or null when the copy was asked for directly. */
		get waiting() {
			return waiting;
		},
		/** The model has a public copy now: finish the press that was held back. */
		resume() {
			const control = waiting;
			waiting = null;
			if (!control?.isConnected || control.disabled) return false;
			control.click();
			return true;
		},
		forget() {
			waiting = null;
		},
	};
}

const readTabFile = async (url) => (await fetch(url)).blob();

/**
 * The bytes to copy: the model on screen. A refine, a look or a mesh edit made in
 * this tab puts a file of its own in the viewer, and copying the untouched build
 * instead would drop that work without a word. Rejects when an edit cannot be read.
 */
export async function modelToCopy({ shownUrl, builtUrl, builtBlob, read = readTabFile }) {
	if (!shownUrl?.startsWith('blob:') || shownUrl === builtUrl) return builtBlob;
	return read(shownUrl);
}
