// Multi-format export layered onto the forge result viewer.
//
// The download button always offers the source GLB instantly. This module adds
// a format menu beside it. Most formats convert the model in the browser, with
// no queue and no upload, through the shared engine in src/forge-export-core.js
// (OBJ, STL and PLY in a worker so a dense mesh never freezes the page; see
// src/forge-export-client.js). Each file follows the convention of the tool it
// opens in:
//   • OBJ  : DCC tools (Y-up meters, normals + UVs); a textured model ships as a
//            zip of OBJ + MTL + maps so it opens textured
//   • STL  : 3D printing, Z-up millimetres standing on the build plate, sized
//            exactly like the server slicer handoff
//   • PLY  : vertex data for scanning/point-cloud tools (binary)
//   • USDZ : textured AR asset for iPhone / Vision Pro
//
// Forge and Forge Studio both load this one module, so the two pages offer the
// same rows and write the same bytes.
//
// Two formats have no browser exporter and are converted by the remesh worker
// (POST /api/forge-remesh with operation:"convert"), which authors them from
// the source GLB and hands back a storage URL:
//   • FBX  : rigged interchange for Unity / Unreal / Maya (keeps the skeleton)
//   • 3MF  : modern manufacturing package for slicers and print services
//
// The worker already backed both formats and the optimize panel already
// exposed all seven; this menu offered only the five it could do client-side,
// so the download button and the optimize panel disagreed about what the
// platform supports. A server format is a real job, so it reports queued
// progress and can fail with a message rather than resolving instantly.
//
// three.js and the exporters load lazily on first use, so the menu costs
// nothing until someone picks a format.
// Like the stylize/optimize panels, this module injects its own markup and
// styles and only needs the result panel's download anchor to exist.

import { copyReadme3d, describeResult } from './readme-3d-copy.js';
import { exportBaseName, exportFileName } from './forge-export-files.js';
import { clipBounds, menuPlacement } from './forge-export-menu-clamp.js';
import { createLogger } from './shared/log.js';
import { loadForgeTools, toolUnavailable } from './forge-tool-availability.js';
import { creationIdFromGlbUrl, mountSlicerMenuItems } from './slicer-handoff.js';
import { mountCraftcloudMenuItem } from './craftcloud-print.js';
import { mountMinecraftMenuItem } from './forge-minecraft.js';
import { mountPowerPointMenuItem } from './forge-powerpoint.js';
import { mountOpenUsdMenuItem } from './forge-openusd.js';
import { mountOneDriveMenuItem } from './forge-onedrive.js';

const log = createLogger('forge-export');

const download = document.getElementById('download');
const resultPanel = document.getElementById('state-result');

if (download && resultPanel) {
	const FORMATS = [
		{
			id: 'glb',
			label: 'GLB',
			blurb: 'Source format with textures embedded. Opens in any glTF importer, no extra decoders needed.',
			ext: 'glb',
		},
		{
			id: 'obj',
			label: 'OBJ',
			blurb: 'Opens textured in Blender, Maya and C4D: OBJ, MTL and texture maps in one zip.',
			ext: 'obj',
		},
		{
			id: 'stl',
			label: 'STL',
			blurb: 'Solid geometry for 3D printing. Millimetres, Z-up, standing on the build plate.',
			ext: 'stl',
		},
		{
			id: 'ply',
			label: 'PLY',
			blurb: 'Vertex-level data for scanning and point-cloud tools. Binary.',
			ext: 'ply',
		},
		{
			id: 'usdz',
			label: 'USDZ',
			blurb: 'Textured AR asset. Opens directly on iPhone and Vision Pro.',
			ext: 'usdz',
		},
		{
			id: 'readme',
			label: 'GitHub README 3D',
			tag: 'README',
			blurb: 'Copy as GitHub README 3D: paste into any README or issue and GitHub renders it as an interactive 3D model.',
			ext: 'md',
			readme: true,
		},
		{
			id: 'fbx',
			label: 'FBX',
			blurb: 'Rigged interchange for Unity, Unreal and Maya. Keeps the skeleton. Converted on the server.',
			ext: 'fbx',
			server: true,
		},
		{
			id: '3mf',
			label: '3MF',
			blurb: 'Manufacturing package for slicers and print services. Converted on the server.',
			ext: '3mf',
			server: true,
		},
	];

	// ---- markup ------------------------------------------------------------

	const style = document.createElement('style');
	style.textContent = `
		.export-split { position: relative; display: inline-flex; align-items: stretch; }
		.export-caret {
			display: inline-flex; align-items: center; justify-content: center;
			margin-left: 1px; padding: 0 0.55rem;
			border: 1px solid var(--border, rgba(255,255,255,0.14));
			border-radius: 0 8px 8px 0; background: var(--surface-2, rgba(255,255,255,0.05));
			color: inherit; cursor: pointer;
			transition: background 0.15s ease, border-color 0.15s ease;
		}
		.export-caret:hover, .export-caret:focus-visible { background: var(--surface-3, rgba(255,255,255,0.1)); }
		.export-caret:focus-visible { outline: 2px solid var(--accent, #7c6cff); outline-offset: 2px; }
		.export-caret svg { width: 12px; height: 12px; transition: transform 0.18s ease; }
		.export-caret[aria-expanded="true"] svg { transform: rotate(180deg); }
		.export-split > a { border-top-right-radius: 0 !important; border-bottom-right-radius: 0 !important; }
		.export-menu {
			position: absolute; right: 0; bottom: calc(100% + 8px); z-index: 40;
			/* Width is capped to the viewport as a first line of defence; the menu
			   is anchored to the button's right edge, which is itself inset, so
			   clampIntoView() below does the rest once the real geometry is known. */
			width: min(290px, calc(100vw - 1.5rem)); padding: 0.35rem;
			/* Set by clampIntoView() when right-anchoring would put the left edge
			   off-screen. Zero is the ordinary desktop case. */
			transform: translateX(var(--export-menu-shift, 0px));
			border: 1px solid var(--border, rgba(255,255,255,0.14));
			border-radius: 12px;
			background: var(--bg-1, #16161d); /* solid: --surface-1 is a 3% tint, so the page showed through */
			box-shadow: 0 16px 40px rgba(0,0,0,0.45);
			/* visibility, not just opacity: a closed menu must also leave the tab
			   order and the accessibility tree. It flips after the fade-out. */
			opacity: 0; pointer-events: none; visibility: hidden;
			transition: opacity 0.16s ease, transform 0.16s ease, visibility 0s linear 0.16s;
			/* Opens upward; clampIntoView() caps the height to the room above
			   the button so every row stays reachable by scrolling. */
			max-height: var(--export-menu-max-h, 70vh);
			overflow-y: auto; overscroll-behavior: contain;
		}
		.export-menu { transform: translate(var(--export-menu-shift, 0px), 6px); }
		.export-menu.opens-down { bottom: auto; top: calc(100% + 8px); }
		.export-menu.is-open {
			opacity: 1; pointer-events: auto; visibility: visible;
			transition: opacity 0.16s ease, transform 0.16s ease, visibility 0s;
			transform: translate(var(--export-menu-shift, 0px), 0);
		}
		.export-item {
			display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.25rem 0.65rem; width: 100%;
			padding: 0.55rem 0.7rem; border: 0; border-radius: 8px;
			background: transparent; color: inherit; text-align: left; cursor: pointer;
			transition: background 0.12s ease;
		}
		.export-item:hover, .export-item:focus-visible { background: var(--surface-3, rgba(255,255,255,0.08)); }
		.export-item:focus-visible { outline: 2px solid var(--accent, #7c6cff); outline-offset: -2px; }
		.export-item[aria-disabled="true"] { opacity: 0.55; cursor: progress; }
		.export-item .fmt { font-weight: 600; font-size: 0.86rem; min-width: 3.2em; letter-spacing: 0.02em; }
		.export-item .blurb { flex: 1; font-size: 0.78rem; opacity: 0.72; line-height: 1.35; }
		.export-item .status { font-size: 0.74rem; min-width: 5.5em; text-align: right; opacity: 0.85; }
		.export-item .status.is-error { color: var(--danger, #ff6b6b); }
		/* A server format's status can carry a whole sentence (a converter error,
		   or the download-again link). The five client-side formats still resolve
		   in a word, so the column only grows when it has something to say. */
		.export-item .status:has(.export-again), .export-item .status.is-error { min-width: 9em; }
		/* A sentence that tells the person what to do (a model too large for the
		   tab) gets its own line under the row instead of a squeezed column. */
		.export-item .status.is-long { flex-basis: 100%; min-width: 0; text-align: left; line-height: 1.4; }
		.export-item .export-again { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
		.export-item .export-again:hover, .export-item .export-again:focus-visible { opacity: 1; text-decoration-thickness: 2px; }
		.export-menu-footer {
			margin-top: 0.3rem; padding: 0.5rem 0.6rem 0.3rem;
			border-top: 1px solid var(--border, rgba(255,255,255,0.1));
			font-size: 0.72rem; line-height: 1.4; opacity: 0.7;
		}
		.export-menu-footer a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
		.export-menu-footer a:hover, .export-menu-footer a:focus-visible { opacity: 1; }
		.export-menu-footer a:focus-visible { outline: 2px solid var(--accent, #7c6cff); outline-offset: 1px; }
		.export-spinner {
			display: inline-block; width: 0.85em; height: 0.85em; vertical-align: -0.1em;
			border: 2px solid currentColor; border-right-color: transparent;
			border-radius: 50%; animation: export-spin 0.7s linear infinite;
		}
		@keyframes export-spin { to { transform: rotate(360deg); } }
		@media (prefers-reduced-motion: reduce) {
			.export-menu { transition: none; }
			.export-caret svg { transition: none; }
			.export-spinner { animation-duration: 1.5s; }
		}
	`;
	document.head.appendChild(style);

	const split = document.createElement('div');
	split.className = 'export-split';
	download.parentNode.insertBefore(split, download);
	split.appendChild(download);

	const caret = document.createElement('button');
	caret.type = 'button';
	caret.className = 'export-caret';
	caret.setAttribute('aria-haspopup', 'menu');
	caret.setAttribute('aria-expanded', 'false');
	caret.setAttribute('aria-label', 'More download formats');
	caret.title = 'More formats, or open in a 3D-printing slicer';
	caret.innerHTML =
		'<svg viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2 4.5 6 8.5 10 4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
	split.appendChild(caret);

	const menu = document.createElement('div');
	menu.className = 'export-menu';
	menu.setAttribute('role', 'menu');
	menu.setAttribute('aria-label', 'Download format');
	split.appendChild(menu);

	const itemStatus = new Map();
	for (const f of FORMATS) {
		const item = document.createElement('button');
		item.type = 'button';
		item.className = 'export-item';
		item.setAttribute('role', 'menuitem');
		item.dataset.format = f.id;
		// Made on the server from the model's address, so src/forge-copy-gate.js asks
		// first when the model is only in this tab.
		if (f.server || f.readme) item.dataset.needsCopy = '';
		item.innerHTML = `
			<span class="fmt">${f.tag || `.${f.ext}`}</span>
			<span class="blurb">${f.blurb}</span>
			<span class="status" aria-live="polite"></span>
		`;
		item.addEventListener('click', () => onPick(f, item));
		menu.appendChild(item);
		itemStatus.set(f.id, item.querySelector('.status'));
	}

	// FBX and 3MF are converted by the remesh worker (POST /api/forge-remesh
	// convert). When the catalog's `remesh` flag says that worker is not
	// deployed, those rows are not offered; every other row converts in the
	// browser and stays. An unreadable catalog leaves them all offered.
	loadForgeTools().then((tools) => {
		if (!toolUnavailable(tools, 'remesh')) return;
		for (const f of FORMATS) {
			if (!f.server) continue;
			const row = menu.querySelector(`.export-item[data-format="${f.id}"]`);
			if (row) row.hidden = true;
		}
	});

	// Slicer handoff rows (OrcaSlicer, Bambu Studio). They download the stored
	// creation from /api/slicer/<id>/model.stl, so they appear only for a model
	// that has a creation id, and say so when the viewer shows an unsaved edit.
	const slicerItems = mountSlicerMenuItems(menu, {
		isLocalEdit: () => (download.getAttribute('href') || '').startsWith('blob:'),
	});

	// "Get it printed": live Craftcloud prices for this model, buyer pays
	// Craftcloud directly. Shown once a model is ready, same gating as the
	// slicer rows above.
	const craftcloudItem = mountCraftcloudMenuItem(menu);

	// Minecraft: Bedrock structure pack with a live block preview. Same gating
	// as the print rows: needs a stored model the server can voxelize.
	const minecraftItem = mountMinecraftMenuItem(menu, {
		isLocalEdit: () => (download.getAttribute('href') || '').startsWith('blob:'),
	});

	// PowerPoint: the stored model as an interactive 3D slide, built on the
	// server from the creation (api/forge/export-pptx.js).
	const powerPointItem = mountPowerPointMenuItem(menu, {
		isLocalEdit: () => (download.getAttribute('href') || '').startsWith('blob:'),
	});

	// OpenUSD (simulation-ready): collision hulls, mass, semantics and
	// skeletons for Omniverse and Isaac Sim, validated on the server
	// (api/forge/export-usd.js, workers/usd-export).
	const openUsdItem = mountOpenUsdMenuItem(menu, {
		isLocalEdit: () => (download.getAttribute('href') || '').startsWith('blob:'),
	});

	// OneDrive: GLB, poster and slide into a OneDrive or SharePoint folder the
	// person picks (src/forge-onedrive.js). Hidden unless the server has the
	// Entra client id configured.
	const oneDriveItem = mountOneDriveMenuItem(menu, {
		getGlbUrl: () => download.getAttribute('href') || '',
		isLocalEdit: () => (download.getAttribute('href') || '').startsWith('blob:'),
	});

	// How this file was made: the mesh pipeline behind every export, credited
	// right where a technical visitor would look for it.
	const footer = document.createElement('div');
	footer.className = 'export-menu-footer';
	footer.innerHTML =
		'How this file was made: meshes are decoded and optimized with ' +
		'<a href="/open-source#area-formats" rel="noopener">meshoptimizer and glTF-Transform</a>.';
	menu.appendChild(footer);

	// ---- menu behavior -------------------------------------------------------

	// The menu is right-anchored to the split button, which sits inset from the
	// page edge. On a narrow viewport that puts its LEFT edge off-screen (at
	// 320px the format names sat at x=-46 and were simply unreadable) without
	// ever overflowing the document, so no scrollbar appeared to hint at it.
	// Measure once per open and slide it back inside the gutter.
	const VIEWPORT_GUTTER_PX = 12;
	// It opens upward and has outgrown a laptop screen (at 1440x900 the GLB and
	// OBJ rows sat 530px above the viewport, unreachable), so the height is
	// capped to the room between the top of the screen and the button.
	const MENU_GAP_PX = 8;
	function clampIntoView() {
		const anchor = split.getBoundingClientRect();
		// From layout, not getBoundingClientRect(): a scroll can re-run this
		// mid-transition, when the rect still carries the animating transform.
		// The bound is the result card, not only the screen: the card clips its
		// overflow, and at 1280px it cut the format names off the menu's left.
		// At 320px the card is narrower than the menu, so it is narrowed too.
		menu.style.removeProperty('width');
		const { shift, width } = menuPlacement({
			anchorRight: anchor.right,
			menuWidth: menu.offsetWidth,
			bound: clipBounds(menu),
			gutter: VIEWPORT_GUTTER_PX,
		});
		if (width !== null) menu.style.width = `${width}px`;
		if (shift) menu.style.setProperty('--export-menu-shift', `${shift}px`);
		else menu.style.removeProperty('--export-menu-shift');
		// Vertical room after the width is settled: a narrowed menu is taller.
		const above = anchor.top - MENU_GAP_PX - VIEWPORT_GUTTER_PX;
		const below = innerHeight - anchor.bottom - MENU_GAP_PX - VIEWPORT_GUTTER_PX;
		// Scrolled so the button is near the top: open downward instead.
		const down = above < menu.scrollHeight && below > above;
		menu.classList.toggle('opens-down', down);
		menu.style.setProperty('--export-menu-max-h', `${Math.max(200, Math.floor(down ? below : above))}px`);
	}

	function setOpen(open) {
		// Clamp BEFORE the class flips so the menu animates in already in place,
		// rather than sliding sideways after the user can see it.
		if (open) clampIntoView();
		menu.classList.toggle('is-open', open);
		caret.setAttribute('aria-expanded', String(open));
		if (open) menu.querySelector('.export-item')?.focus();
	}

	// A resize or an orientation change invalidates the measurement.
	addEventListener('resize', () => {
		if (menu.classList.contains('is-open')) clampIntoView();
	});
	// So does a page scroll: the room above the button changes with it.
	addEventListener(
		'scroll',
		() => {
			if (menu.classList.contains('is-open')) clampIntoView();
		},
		{ passive: true },
	);
	const isOpen = () => menu.classList.contains('is-open');

	caret.addEventListener('click', () => setOpen(!isOpen()));
	document.addEventListener('click', (e) => {
		if (isOpen() && !split.contains(e.target)) setOpen(false);
	});
	split.addEventListener('keydown', (e) => {
		if (!isOpen()) return;
		const items = [...menu.querySelectorAll('.export-item:not([hidden])')];
		const idx = items.indexOf(document.activeElement);
		if (e.key === 'Escape') {
			setOpen(false);
			caret.focus();
		} else if (e.key === 'ArrowDown') {
			e.preventDefault();
			items[(idx + 1) % items.length]?.focus();
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			items[(idx - 1 + items.length) % items.length]?.focus();
		} else if (e.key === 'Home') {
			e.preventDefault();
			items[0]?.focus();
		} else if (e.key === 'End') {
			e.preventDefault();
			items[items.length - 1]?.focus();
		}
	});
	// Tabbing away from an open menu closes it, so it never sits open behind the
	// keyboard user's focus. The menu belongs to the caret: Download GLB shares
	// the split wrapper but is a different control, so moving to it closes too.
	split.addEventListener('focusout', (e) => {
		const to = e.relatedTarget;
		if (isOpen() && to && to !== caret && !menu.contains(to)) setOpen(false);
	});

	// ---- conversion ----------------------------------------------------------

	function baseName() {
		return exportBaseName(download.getAttribute('download'));
	}

	function saveBlob(data, mime, filename) {
		const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = filename;
		document.body.appendChild(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
	}

	// The conversion engine loads on first use, not with the page.
	let client = null;
	function loadClient() {
		client ??= import('./forge-export-client.js');
		return client;
	}

	// ---- server conversion (FBX, 3MF) ----------------------------------------

	// Poll cadence and ceiling for a worker conversion. A convert job does no
	// geometry work, so it lands in seconds on a warm worker; the ceiling exists
	// for a cold start, which is the slow case worth waiting through rather than
	// failing the user out of.
	const CONVERT_POLL_MS = 2_500;
	const CONVERT_TIMEOUT_MS = 180_000;

	// Aborts an in-flight poll when a new generation replaces the model, so a
	// stale conversion can never write its result over the new one's status.
	let convertEpoch = 0;

	async function convertOnServer(format, sourceUrl, onProgress) {
		const epoch = convertEpoch;
		const res = await fetch('/api/forge-remesh', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				mesh_url: sourceUrl,
				operation: 'convert',
				output_format: format.id,
			}),
		});
		const started = await res.json().catch(() => ({}));
		if (!res.ok || !started.job_id) {
			throw new Error(started.message || started.error || `the converter returned ${res.status}`);
		}
		const deadline = Date.now() + CONVERT_TIMEOUT_MS;
		while (Date.now() < deadline) {
			if (epoch !== convertEpoch) return null; // a new model replaced this one
			await new Promise((r) => setTimeout(r, CONVERT_POLL_MS));
			if (epoch !== convertEpoch) return null;
			const pollRes = await fetch(`/api/forge-remesh?job=${encodeURIComponent(started.job_id)}`, {
				headers: { accept: 'application/json' },
			});
			const data = await pollRes.json().catch(() => ({}));
			if (!pollRes.ok) throw new Error(data.message || `the converter returned ${pollRes.status}`);
			if (data.status === 'done' && data.result_url) return data.result_url;
			if (data.status === 'failed') throw new Error(data.error || 'the conversion failed');
			onProgress(data.status === 'running' ? 'converting' : 'queued');
		}
		throw new Error('the conversion timed out');
	}

	const busy = new Set();
	async function onPick(format, item) {
		if (format.id === 'glb') {
			// The source GLB needs no conversion: hand off to the primary anchor.
			setOpen(false);
			download.click();
			return;
		}
		if (busy.has(format.id)) return;
		// The copy gate carries on with a held pick after the menu has closed: open
		// it again, since the progress and any failure are written on the row.
		if (!isOpen()) {
			setOpen(true);
			item.focus();
		}
		const url = download.getAttribute('href');
		if (!url) return;
		const status = itemStatus.get(format.id);
		// A server conversion fetches its source over the network, and an
		// in-browser mesh edit only exists as a blob in this tab. Say so rather
		// than silently converting the unedited model.
		if (format.server && url.startsWith('blob:')) {
			status.textContent = 'converts the saved model only: reset your mesh edits, or pick OBJ, STL or PLY';
			status.classList.add('is-error');
			return;
		}
		busy.add(format.id);
		item.setAttribute('aria-disabled', 'true');
		status.classList.remove('is-error', 'is-long');
		const spin = (label) => {
			status.innerHTML = `<span class="export-spinner" aria-hidden="true"></span> ${label}`;
		};
		spin('converting');
		try {
			if (format.readme) {
				// A conversion runs on the server against the saved model URL, so an
				// unsaved in-browser edit (a blob:) cannot be converted.
				const result = await copyReadme3d(url, { name: baseName() });
				status.textContent = describeResult(result);
				setTimeout(() => {
					if (status.textContent.endsWith('KB')) status.textContent = '';
				}, 6000);
				return;
			}
			if (format.server) {
				const resultUrl = await convertOnServer(format, url, spin);
				// Null means a new generation superseded this model mid-conversion;
				// the status was already cleared for the new one, so say nothing.
				if (resultUrl === null) return;
				// The artifact lives in Cloud Storage, a different origin, so the
				// anchor's `download` attribute is ignored and the browser decides
				// from the response instead. It is served as an octet-stream, which
				// downloads rather than navigates. The link stays on screen after
				// the click so a blocked or missed download is still recoverable
				// without re-running the whole conversion.
				triggerDownload(resultUrl);
				status.innerHTML =
					`<a class="export-again" href="${resultUrl}" download="${baseName()}.${format.ext}">saved ✓ (download again)</a>`;
				setTimeout(() => {
					if (status.querySelector('.export-again')) status.textContent = '';
				}, 60_000);
				return;
			}
			const { exportInBrowser } = await loadClient();
			const file = await exportInBrowser(format.id, url, { onPhase: spin, baseName: baseName() });
			spin('saving');
			// The suffix goes on after the name is capped, so a long prompt never
			// cuts "-obj" off a packaged OBJ's zip.
			const name = exportFileName(baseName(), file.ext).replace(/\.[^.]+$/, `${file.suffix}.${file.ext}`);
			saveBlob(file.bytes, file.mime, name);
			status.textContent = 'saved ✓';
			setTimeout(() => {
				if (status.textContent === 'saved ✓') status.textContent = '';
			}, 4000);
		} catch (err) {
			log.error(format.id, err);
			// Say what went wrong. "failed" alone sent people re-clicking a button
			// that was never going to work; a converter that is down and a mesh it
			// cannot read need different responses from the user.
			// An in-browser conversion error is already a sentence written for the
			// person (src/forge-export-client.js), so it is shown whole.
			if (err?.name === 'ExportError') {
				status.textContent = err.message;
				status.classList.add('is-error', 'is-long');
				return;
			}
			const why = err?.message ? `failed: ${err.message}` : 'failed, retry';
			status.textContent = why.length > 90 ? `${why.slice(0, 87)}…` : why;
			status.classList.add('is-error');
		} finally {
			busy.delete(format.id);
			item.removeAttribute('aria-disabled');
		}
	}

	// Same-tab anchor click. Kept separate from saveBlob because there is no blob
	// here: the bytes never enter the page, so nothing needs revoking.
	function triggerDownload(url) {
		const a = document.createElement('a');
		a.href = url;
		a.download = '';
		a.rel = 'noopener';
		document.body.appendChild(a);
		a.click();
		a.remove();
	}

	// A new generation invalidates the parsed-scene cache (the href changes, but
	// clearing eagerly also frees the old scene graph for GC).
	document.addEventListener('forge:model-ready', (e) => {
		client?.then((c) => c.resetExportCache());
		slicerItems.setCreation(e.detail?.creationId || creationIdFromGlbUrl(e.detail?.glbUrl));
		craftcloudItem.setCreation(e.detail?.creationId || creationIdFromGlbUrl(e.detail?.glbUrl), e.detail?.glbUrl || null);
		minecraftItem.setCreation(e.detail?.creationId || creationIdFromGlbUrl(e.detail?.glbUrl), e.detail?.glbUrl || null);
		powerPointItem.setCreation(e.detail?.creationId || creationIdFromGlbUrl(e.detail?.glbUrl));
		openUsdItem.setCreation(e.detail?.creationId || creationIdFromGlbUrl(e.detail?.glbUrl));
		oneDriveItem.setModel({
			glbUrl: e.detail?.glbUrl || null,
			label: e.detail?.label || '',
			creationId: e.detail?.creationId || creationIdFromGlbUrl(e.detail?.glbUrl),
		});
		// Retire any conversion still polling for the previous model.
		convertEpoch += 1;
		for (const status of itemStatus.values()) {
			status.textContent = '';
			status.classList.remove('is-error', 'is-long');
		}
	});
}
