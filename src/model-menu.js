// The "..." menu on a model card: open it, send it to a printer, have it printed
// and posted, download it, copy its link. The same menu on every page that shows
// model cards; one menu element serves the whole page.

import { t as ft } from './forge-i18n.js';
import { wirePopup } from './popup-menu.js';
import { missedHandoffHtml, openInSlicer, rememberSlicer, SLICERS, slicerItemsHtml, slicerModelUrl } from './slicer-handoff.js';
import { toast, toastError } from './shared/toast.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * @typedef {object} CardModel
 * @property {string} [href]        the model's page: adds Open and Copy link
 * @property {string} [creationId]  a finished model made on three.ws: adds Send to printer,
 *                                  Print and ship, Download STL
 * @property {boolean} [isPrivate]  only its owner can open it, so no printing app can fetch it
 * @property {string} [printHref]   for models without a creationId: the page that prints it
 */

/** The button, for pages that build their cards as HTML. Open it with `openModelMenu`. */
export function modelMenuButtonHtml({ name, className, attrs = '' }) {
	const label = ft('forge.ui.model_menu_label', 'More actions for {{name}}', { name });
	return `<button type="button" class="${esc(className)}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(label)}" ${attrs}><span aria-hidden="true">•••</span></button>`;
}

/** The button, for pages that build their cards from elements. */
export function modelMenuButton({ name, className }, model) {
	const holder = document.createElement('div');
	holder.innerHTML = modelMenuButtonHtml({ name, className });
	const button = holder.firstElementChild;
	button.addEventListener('click', (e) => {
		e.stopPropagation(); // the card behind it opens the model
		openModelMenu(button, model);
	});
	return button;
}

/** @type {{ menu: HTMLElement, popup: ReturnType<typeof wirePopup>, button: HTMLElement, model: CardModel }|null} */
let shared = null;

/**
 * Call this from the button's click. The browser itself opens and closes the
 * menu right after, because the button is made the menu's popover target.
 *
 * @param {HTMLButtonElement} button
 * @param {CardModel} model
 */
export function openModelMenu(button, model) {
	if (!shared) {
		const menu = document.createElement('div');
		menu.className = 'sp-menu';
		menu.setAttribute('role', 'menu');
		menu.setAttribute('popover', 'auto');
		document.body.append(menu);
		shared = { menu, button, model, popup: null };
		shared.popup = wirePopup(menu, { anchor: () => shared.button, fill: showActions, onPick: pick });
	}
	if (shared.button !== button) shared.popup.close(); // it was open for another card
	shared.button = button;
	shared.model = model;
	shared.menu.setAttribute('aria-label', button.getAttribute('aria-label'));
	button.popoverTargetElement = shared.menu;
}

const action = (id, label, more = '') => `<button class="sp-item" type="button" role="menuitem" data-do="${id}">${esc(label)}${more}</button>`;
const link = (href, label, more = '') => `<a class="sp-item" role="menuitem" href="${esc(href)}"${more}>${esc(label)}</a>`;
const stlUrl = (id) => slicerModelUrl(location.origin, id);

function showActions() {
	const { href, creationId, isPrivate, printHref } = shared.model;
	const parts = [];
	if (href) parts.push(link(href, ft('forge.ui.model_menu_open', 'Open')));
	if (creationId && isPrivate) {
		parts.push(`<p class="sp-note">${esc(ft('forge.ui.model_menu_private', 'Printing apps cannot open a private model. Set it to Link only to print it.'))}</p>`);
	} else if (creationId) {
		parts.push(
			action('apps', ft('forge.ui.model_menu_send', 'Send to printer'), '<small aria-hidden="true">›</small>'),
			link(`/print?creation=${creationId}`, ft('forge.ui.model_menu_ship', 'Print and ship to me')),
			link(stlUrl(creationId), ft('forge.ui.model_menu_stl', 'Download STL'), ' download'),
		);
	} else if (printHref) {
		parts.push(link(printHref, ft('forge.ui.model_menu_print', 'Print this model')));
	}
	if (href) parts.push(action('copy', ft('forge.ui.model_menu_copy', 'Copy link')));
	shared.menu.innerHTML = parts.join('');
}

const backItem = () => action('back', ft('forge.ui.model_menu_back', '‹ Back'));

function pick(item) {
	const { popup, menu, model } = shared;
	const slicer = SLICERS[item.dataset.slicer];
	if (slicer) return send(slicer, model);
	switch (item.dataset.do) {
		case 'apps':
			menu.innerHTML = `${backItem()}<hr role="separator">${slicerItemsHtml()}`;
			return popup.refresh();
		case 'back':
			showActions();
			return popup.refresh();
		case 'copy':
			popup.close();
			return copy(new URL(model.href, location.href).href);
		default:
			return popup.close(); // a link: the browser follows it
	}
}

async function send(slicer, model) {
	const { menu, popup } = shared;
	rememberSlicer(slicer);
	const url = slicerModelUrl(location.origin, model.creationId, { format: slicer.format });
	menu.innerHTML = `<p class="sp-note" role="status">${esc(ft('forge.ui.model_menu_opening', 'Opening {{app}}...', { app: slicer.name }))}</p>`;
	const note = menu.firstElementChild;
	const opened = await openInSlicer(slicer, url);
	const watching = note.isConnected && popup.isOpen();
	if (opened) {
		if (watching) popup.close();
		toast(ft('forge.ui.model_menu_sent', 'Sent to {{app}}. Large models take a moment to arrive.', { app: slicer.name }));
		return;
	}
	const help = document.createElement('p');
	help.className = 'sp-note';
	help.innerHTML = missedHandoffHtml(slicer, url);
	if (!watching) {
		toastError(help.textContent);
		return;
	}
	note.replaceWith(help);
	help.insertAdjacentHTML('afterend', backItem());
	popup.refresh();
}

async function copy(url) {
	try {
		await navigator.clipboard.writeText(url);
		toast(ft('forge.ui.model_menu_copied', 'Link copied'));
	} catch {
		toastError(ft('forge.ui.model_menu_copy_failed', 'The link could not be copied: {{url}}', { url }));
	}
}
