// Forge: "Improve this model" (browser client).
//
// The tools that fix a model which came out close but not right already sit
// around the result: some as buttons in a long action row, some as panels below
// the fold. This section names the most useful ones in one place, right under a
// finished model, so a mediocre first mesh gets improved instead of abandoned.
//
// It adds no tool and sends no request of its own. Each card opens the existing
// tool by pressing that tool's own button, so everything already attached to the
// button still applies: the question asked before a model that is only in this
// tab is copied to three.ws (src/forge-copy-gate.js), the tool's setup work, its
// focus handling.
//
// The order is value for effort: what runs at once on this device comes first,
// then a one-click server job, then the jobs that take minutes, then the export
// that needs $THREE. Rig follows Edit a part because it only suits a person, a
// character or an animal.
//
// A card is offered only when its tool is: the entry point is on the page and
// the catalog does not report its worker missing (src/forge-tool-availability.js,
// the same answer the tools themselves use). It listens for `forge:model-ready`,
// which fires alike for text, photo, sketch, gallery and this-computer results.

import { t as ft } from './forge-i18n.js';
import { loadForgeTools, toolUnavailable } from './forge-tool-availability.js';

const byId = (id) => document.getElementById(id);

/**
 * `button` is the tool's own opener, which carries aria-expanded for its panel.
 * Stylize has none: its panel is always open under the result. `runs` marks a
 * button that starts the job itself, with a panel that only reports on it.
 * `needs` is the catalog id of the worker the whole tool depends on, when there
 * is one.
 */
const TOOLS = [
	{
		id: 'materials',
		icon: '<path d="M12 19l7-7 3 3-7 7-3-3z" /><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" /><path d="M2 2l7.586 7.586" /><circle cx="11" cy="11" r="2" />',
		name: () => ft('forge.improve.materials', 'Restyle materials'),
		tag: () => ft('forge.improve.materials_tag', 'Instant'),
		blurb: () => ft('forge.improve.materials_blurb', 'A new surface on the same shape: gold, wood, glass and more.'),
		button: () => byId('forge-materials-btn'),
		panel: () => byId('materials-panel'),
		focus: '.materials-look:not(:disabled)',
	},
	{
		id: 'mesh',
		icon: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />',
		name: () => ft('forge.improve.mesh', 'Repair, smooth, decimate'),
		tag: () => ft('forge.improve.mesh_tag', 'On your device'),
		blurb: () => ft('forge.improve.mesh_blurb', 'Fix broken, lumpy or heavy geometry, with undo.'),
		button: () => document.querySelector('.optimize-toggle'),
		panel: () => document.querySelector('.optimize'),
		focus: '.mt-tab[aria-selected="true"]',
	},
	{
		id: 'stylize',
		icon: '<path d="M12 2l9 5v10l-9 5-9-5V7z" /><path d="M3 7l9 5 9-5" /><path d="M12 12v10" />',
		name: () => ft('forge.stylize', 'Stylize'),
		tag: () => ft('forge.improve.stylize_tag', 'One click'),
		blurb: () => ft('forge.improve.stylize_blurb', 'Turn it into voxels, bricks, a lattice or low-poly.'),
		needs: 'stylize',
		button: () => null,
		panel: () => byId('stylize-panel'),
		focus: '.stylize-card:not(:disabled)',
	},
	{
		id: 'region',
		icon: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" /><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" stroke-dasharray="2 2" />',
		name: () => ft('forge.region_edit.button', 'Edit a part'),
		tag: () => ft('forge.improve.region_tag', '2 to 4 min'),
		blurb: () => ft('forge.improve.region_blurb', 'Rebuild one part from your words. The rest stays as it is.'),
		button: () => byId('forge-region-btn'),
		panel: () => byId('region-panel'),
		focus: '[data-mode]:not([hidden])',
	},
	{
		id: 'rig',
		icon: '<circle cx="12" cy="5" r="2" /><path d="M12 7v6" /><path d="M12 13l-4 7" /><path d="M12 13l4 7" /><path d="M7 10h10" />',
		name: () => ft('forge.improve.rig', 'Rig for animation'),
		tag: () => ft('forge.improve.rig_tag', 'One click, 1 to 4 min'),
		blurb: () => ft('forge.improve.rig_blurb', 'Add a skeleton so a person, character or animal can move.'),
		needs: 'rig',
		runs: true,
		button: () => byId('forge-rig-btn'),
		panel: () => byId('rig-panel'),
		focus: '#rig-retry, .rig-actions a',
	},
	{
		id: 'gameready',
		icon: '<polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 17 12 22 22 17" /><polyline points="2 12 12 17 22 12" />',
		name: () => ft('forge.ui.game_ready', 'Game-Ready'),
		tag: () => ft('forge.improve.gameready_tag', 'Free for $THREE holders'),
		blurb: () => ft('forge.improve.gameready_blurb', 'Clean topology in one zip for Unity, Unreal, Godot or the web.'),
		needs: 'remesh',
		button: () => byId('forge-gameready-btn'),
		panel: () => document.querySelector('.gameready'),
		focus: '.gr-head h3',
	},
];

const isOffered = (tool, catalog) =>
	Boolean(tool.panel()) && !tool.button()?.hidden && !(tool.needs && toolUnavailable(catalog, tool.needs));

const isOpen = (button) => button.getAttribute('aria-expanded') === 'true';

function reveal(panel) {
	const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	// Centering a panel taller than the screen would hide its heading.
	const tall = panel.getBoundingClientRect().height > window.innerHeight * 0.8;
	panel.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: tall ? 'start' : 'center' });
}

// False when the copy gate held the press back to ask its question first.
const press = (button) => button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

function openTool(tool) {
	const button = tool.button();
	if (tool.runs) {
		// Its panel may still report on the previous model, so an open panel says
		// nothing here. The tool itself ignores a press while its job is running.
		if (!press(button)) return;
	} else if (button && !isOpen(button)) {
		button.click();
		// Still closed: the copy gate is asking about this model first and has
		// taken the visitor to its question. It presses the button again on a yes.
		if (!isOpen(button)) return;
	}
	const panel = tool.panel();
	reveal(panel);
	panel.querySelector(tool.focus)?.focus({ preventScroll: true });
}

function cardFor(tool) {
	const card = document.createElement('button');
	card.type = 'button';
	card.className = 'improve-card';
	card.dataset.tool = tool.id;
	card.innerHTML = `
		<svg class="improve-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${tool.icon}</svg>
		<span class="improve-name"></span>
		<span class="improve-tag"></span>
		<span class="improve-blurb"></span>`;
	card.querySelector('.improve-name').textContent = tool.name();
	card.querySelector('.improve-tag').textContent = tool.tag();
	card.querySelector('.improve-blurb').textContent = tool.blurb();
	card.addEventListener('click', () => openTool(tool));
	return card;
}

const result = byId('state-result');
if (result) {
	injectStyles();

	const section = document.createElement('section');
	section.className = 'improve';
	section.id = 'forge-improve';
	section.hidden = true;
	section.setAttribute('aria-labelledby', 'forge-improve-title');
	section.innerHTML = `
		<div class="improve-head">
			<h3 id="forge-improve-title"></h3>
			<p class="improve-sub"></p>
		</div>
		<div class="improve-grid"></div>`;
	const title = section.querySelector('h3');
	const sub = section.querySelector('.improve-sub');
	const grid = section.querySelector('.improve-grid');

	// Under the action bar and the "save this model" row of a model made on this
	// computer: keeping the model comes before changing it.
	const anchor = byId('modly-save') || result.querySelector('.result-bar');
	if (anchor?.parentNode === result) anchor.after(section);
	else result.appendChild(section);

	// Written for each model rather than once, so the copy follows a language
	// catalog that finished loading after this module did.
	function render(catalog) {
		const offered = TOOLS.filter((tool) => isOffered(tool, catalog));
		title.textContent = ft('forge.improve.title', 'Improve this model');
		sub.textContent = ft(
			'forge.improve.sub',
			'Close, but not quite? Fix this one instead of starting over. You can always go back to the original.',
		);
		grid.replaceChildren(...offered.map(cardFor));
		section.hidden = offered.length === 0;
	}

	document.addEventListener('forge:model-ready', async (e) => {
		if (!e.detail?.glbUrl) return;
		render(await loadForgeTools());
	});
}

function injectStyles() {
	if (byId('forge-improve-styles')) return;
	const style = document.createElement('style');
	style.id = 'forge-improve-styles';
	style.textContent = `
		.improve { border-top: 1px solid var(--stroke); padding: var(--space-md); }
		.improve-head h3 { margin: 0 0 0.15rem; font-family: var(--font-display); font-size: var(--text-base); }
		.improve-sub { margin: 0 0 var(--space-sm); max-width: 60ch; color: var(--ink-dim); font-size: var(--text-sm); line-height: var(--leading-normal); }
		.improve-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: var(--space-sm); }
		.improve-card {
			display: grid;
			grid-template-columns: auto minmax(0, 1fr);
			grid-template-rows: auto auto 1fr;
			align-items: center;
			gap: 0.2rem 0.55rem;
			padding: var(--space-sm);
			border: 1px solid var(--stroke);
			border-radius: var(--radius-md);
			background: var(--surface-1);
			color: var(--ink);
			font: inherit;
			text-align: start;
			cursor: pointer;
			transition: border-color var(--duration-fast), background var(--duration-fast), transform var(--duration-fast);
		}
		.improve-card:hover { border-color: var(--stroke-strong); background: var(--surface-2); transform: translateY(-2px); }
		.improve-card:active { transform: translateY(0); }
		.improve-card:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
		.improve-icon { color: var(--ink-dim); transition: color var(--duration-fast); }
		.improve-card:hover .improve-icon { color: var(--accent); }
		.improve-name { font-family: var(--font-display); font-size: var(--text-sm); font-weight: 600; line-height: var(--leading-tight); }
		.improve-tag { grid-column: 1 / -1; color: var(--accent); font-family: var(--font-mono); font-size: var(--text-2xs); }
		.improve-blurb { grid-column: 1 / -1; align-self: start; color: var(--ink-dim); font-size: var(--text-xs); line-height: var(--leading-tight); }
		/* The panels it scrolls to stop below the sticky nav. */
		#materials-panel, #region-panel, #rig-panel, #stylize-panel, .optimize, .gameready { scroll-margin-top: calc(var(--nav-h, 72px) + var(--space-sm)); }
		@media (max-width: 560px) {
			.improve-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
			.improve-blurb { display: none; }
		}
		@media (prefers-reduced-motion: reduce) {
			.improve-card, .improve-icon { transition: none; }
			.improve-card:hover { transform: none; }
		}
	`;
	document.head.appendChild(style);
}
