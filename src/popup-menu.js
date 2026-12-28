// A small menu that floats over the page and stays next to the button that
// opened it. Used by "Send to printer" and by the "..." button on model cards.
// It rides the browser's own popover, so it closes on Escape or a click outside
// and is never cut off by the card or panel it belongs to.

const WIDTH = 260;

export function injectMenuStyles() {
	if (document.getElementById('popup-menu-styles')) return;
	const style = document.createElement('style');
	style.id = 'popup-menu-styles';
	style.textContent = `
		.sp-menu {
			position: fixed; inset: auto; width: ${WIDTH}px; max-width: calc(100vw - 16px); margin: 0; padding: 0.35rem; box-sizing: border-box; overflow-y: auto;
			background: var(--surface-1, #16161d); background-color: color-mix(in srgb, var(--ink, #eee) 7%, var(--bg-0, #0a0a0a)); color: var(--ink, #eee);
			border: 1px solid var(--stroke-strong, rgba(255,255,255,0.24)); border-radius: var(--radius-md, 8px); box-shadow: 0 12px 32px rgba(0,0,0,0.35);
			font-size: 0.9rem; line-height: 1.4;
		}
		.sp-item {
			display: flex; align-items: center; gap: 0.65rem; width: 100%; min-height: 40px; box-sizing: border-box; padding: 0 0.7rem;
			border: 0; border-radius: 6px; background: none; color: inherit; font: inherit; text-align: start; text-decoration: none; cursor: pointer;
		}
		.sp-item:hover, .sp-item:focus-visible { background: color-mix(in srgb, currentColor 12%, transparent); outline: none; }
		.sp-item:focus-visible { box-shadow: inset 0 0 0 2px var(--accent, #7c6cff); }
		.sp-item:disabled { opacity: 0.5; cursor: not-allowed; }
		.sp-item small { margin-inline-start: auto; font-size: 0.75rem; opacity: 0.7; }
		.sp-icon {
			display: inline-flex; flex: none; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 6px;
			background: color-mix(in srgb, currentColor 14%, transparent); font-size: 0.75rem; font-weight: 700;
		}
		.sp-icon svg { width: 16px; height: 16px; fill: currentColor; }
		.sp-menu hr { margin: 0.35rem 0; border: 0; border-top: 1px solid var(--stroke, rgba(255,255,255,0.12)); }
		.sp-note { margin: 0; padding: 0.5rem 0.7rem; font-size: 0.8125rem; line-height: 1.5; overflow-wrap: anywhere; }
		.sp-note a { color: inherit; text-decoration: underline; }
	`;
	document.head.appendChild(style);
}

/**
 * Give a popover element its behavior.
 *
 * @param {HTMLElement} menu  an element with popover="auto" and role="menu"
 * @param {object} opts
 * @param {() => HTMLElement} opts.anchor  the button it belongs to right now
 * @param {() => void} opts.fill  write the items; runs each time it opens
 * @param {(item: HTMLElement) => void} opts.onPick
 * @returns {{ close: () => void, isOpen: () => boolean, refresh: () => void }}
 *   `refresh` re-places the menu and moves focus after its items were replaced
 */
export function wirePopup(menu, { anchor, fill, onPick }) {
	injectMenuStyles();
	const isOpen = () => menu.matches(':popover-open');
	const items = () => [...menu.querySelectorAll('[role="menuitem"]:not(:disabled)')];
	const focusFirst = () => items()[0]?.focus({ preventScroll: true });
	// Under the button, or above it when there is more room there.
	const place = () => {
		const r = anchor().getBoundingClientRect();
		const [below, above] = [innerHeight - r.bottom - 12, r.top - 12];
		const down = below >= 360 || below >= above;
		menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - WIDTH - 8))}px`;
		menu.style.top = down ? `${r.bottom + 4}px` : 'auto';
		menu.style.bottom = down ? 'auto' : `${innerHeight - r.top + 4}px`;
		menu.style.maxHeight = `${down ? below : above}px`;
	};

	menu.addEventListener('beforetoggle', (e) => {
		const on = e.newState === 'open';
		for (const type of ['scroll', 'resize']) window[on ? 'addEventListener' : 'removeEventListener'](type, place);
		if (!on) return;
		fill();
		place();
	});
	menu.addEventListener('toggle', (e) => {
		anchor().setAttribute('aria-expanded', String(e.newState === 'open'));
		if (e.newState === 'open') focusFirst();
	});
	menu.addEventListener('keydown', (e) => {
		e.stopPropagation(); // the menu this one may sit in has arrow keys too
		const list = items();
		const at = list.indexOf(document.activeElement);
		const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 }[e.key];
		if (to === undefined || !list.length) return;
		e.preventDefault();
		list[(to + list.length) % list.length].focus();
	});
	menu.addEventListener('click', (e) => {
		e.stopPropagation();
		const picked = e.target.closest('[role="menuitem"]');
		if (picked) onPick(picked);
	});
	return {
		isOpen,
		close: () => isOpen() && menu.hidePopover(),
		refresh() {
			place();
			focusFirst();
		},
	};
}
