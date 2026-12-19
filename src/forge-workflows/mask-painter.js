// Forge Workflows: the Inpaint node's mask painter, in the inspector.
//
// The person paints over the input image where it may change. Strokes show as
// a translucent violet layer over the picture; the stored value is a
// black-and-white PNG data URL (white = change here) at up to 512 px on the long
// edge, in the image's own proportions. The server scales it onto the image
// (api/_lib/forge-image-steps.js), so the mask's resolution never has to match.
//
// Pointer events cover mouse, pen and touch alike (touch-action: none on the
// canvas keeps a finger stroke from scrolling the panel). The brush size is a
// native range input, so it works from the keyboard, and [ and ] change it
// while the canvas has focus. Ctrl/Cmd+Z on the canvas undoes the last stroke
// rather than the graph edit behind it.

import { h, icon, ICONS, MOD } from './ui.js';

const MASK_LONG_EDGE = 512;
const UNDO_DEPTH = 20;
const PAINT = 'rgb(167, 139, 250)';
const SIZE_MIN = 4;
const SIZE_MAX = 160;
const SIZE_DEFAULT = 40;

let lastSize = SIZE_DEFAULT;

/** Fit the mask canvas to an image of this size: the long edge at most 512 px. */
export function maskCanvasSize(naturalWidth, naturalHeight) {
	const w = Math.max(1, naturalWidth | 0);
	const hgt = Math.max(1, naturalHeight | 0);
	const k = Math.min(1, MASK_LONG_EDGE / Math.max(w, hgt));
	return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(hgt * k)) };
}

/**
 * Paint layer pixels (RGBA) to the stored mask pixels: opaque white where any
 * paint is, opaque black elsewhere. Returns how many pixels are painted.
 */
export function paintToMask(paint, out) {
	let painted = 0;
	for (let i = 0; i < paint.length; i += 4) {
		const on = paint[i + 3] > 0;
		const v = on ? 255 : 0;
		out[i] = v;
		out[i + 1] = v;
		out[i + 2] = v;
		out[i + 3] = 255;
		if (on) painted++;
	}
	return painted;
}

/** Stored mask pixels back to the paint layer: violet where the mask is light. */
export function maskToPaint(mask, out) {
	for (let i = 0; i < mask.length; i += 4) {
		const on = mask[i] >= 128;
		out[i] = 167;
		out[i + 1] = 139;
		out[i + 2] = 250;
		out[i + 3] = on ? 255 : 0;
	}
}

/**
 * The inspector field.
 * @param {string} id               the field id the label points at
 * @param {object} p                the param definition
 * @param {string} value            the stored mask ('' or a PNG data URL)
 * @param {(id:string, value:string, opts:object) => void} onChange
 * @param {boolean} disabled
 * @param {string|null} imageUrl    the image arriving on the node's Image port, when known
 */
export function maskField(id, p, value, onChange, disabled, imageUrl) {
	const wrap = h('div', { class: 'fw-mask' });
	const status = h('p', { class: 'fw-hint', 'aria-live': 'polite' });

	if (!imageUrl) {
		wrap.append(
			h(
				'div',
				{ class: 'fw-mask-empty' },
				h('p', {}, 'The picture to paint on appears here once this step has an image: connect one, then run the steps before it (Re-run from here on the step before, or Run).'),
				value ? h('p', { class: 'fw-hint' }, 'A mask is already painted. It is kept, and scaled onto the new picture.') : null,
			),
		);
		if (value) {
			wrap.append(h('button', { type: 'button', id, class: 'fw-btn is-sm is-ghost', disabled, on: { click: () => onChange(p.id, '', { rerender: true }) } }, icon(ICONS.trash, 13), 'Clear the mask'));
		}
		return wrap;
	}

	let mode = 'paint';
	let size = lastSize;
	const undo = [];
	const img = h('img', { class: 'fw-mask-img', src: imageUrl, alt: 'The image to paint the mask on', draggable: 'false' });
	const canvas = h('canvas', {
		id,
		class: 'fw-mask-canvas',
		tabindex: disabled ? '-1' : '0',
		role: 'img',
		'aria-label': `Mask: paint over the area of the image to change. [ and ] change the brush size, E switches between brush and erase, ${MOD}+Z undoes a stroke.`,
	});
	const cursor = h('div', { class: 'fw-mask-cursor', 'aria-hidden': 'true', hidden: true });
	const stage = h('div', { class: 'fw-mask-stage' }, img, canvas, cursor);
	const g = canvas.getContext('2d', { willReadFrequently: true });

	// Brush size in mask pixels, from the slider's on-screen pixels.
	const scale = () => canvas.width / Math.max(1, canvas.getBoundingClientRect().width);

	function snapshot() {
		undo.push(g.getImageData(0, 0, canvas.width, canvas.height));
		if (undo.length > UNDO_DEPTH) undo.shift();
		undoBtn.disabled = disabled || !undo.length;
	}

	function save() {
		const paint = g.getImageData(0, 0, canvas.width, canvas.height);
		const out = new ImageData(canvas.width, canvas.height);
		const painted = paintToMask(paint.data, out.data);
		describe(painted);
		if (!painted) return onChange(p.id, '', { rerender: false });
		const off = document.createElement('canvas');
		off.width = canvas.width;
		off.height = canvas.height;
		off.getContext('2d').putImageData(out, 0, 0);
		onChange(p.id, off.toDataURL('image/png'), { rerender: false });
	}

	function describe(painted) {
		const pct = Math.round((painted / (canvas.width * canvas.height)) * 100);
		status.textContent = painted ? `${pct || '<1'}% of the image will change.` : 'Nothing painted yet. Paint over the area to change.';
		clearBtn.disabled = disabled || !painted;
	}

	function loadStored() {
		if (!value) return describe(0);
		const stored = new Image();
		stored.onload = () => {
			const tmp = document.createElement('canvas');
			tmp.width = canvas.width;
			tmp.height = canvas.height;
			const tg = tmp.getContext('2d');
			tg.drawImage(stored, 0, 0, canvas.width, canvas.height);
			const px = tg.getImageData(0, 0, canvas.width, canvas.height);
			const layer = new ImageData(canvas.width, canvas.height);
			maskToPaint(px.data, layer.data);
			g.putImageData(layer, 0, 0);
			describe(layer.data.reduce((n, v, i) => (i % 4 === 3 && v ? n + 1 : n), 0));
		};
		stored.src = value;
	}

	function setup() {
		const { width, height } = maskCanvasSize(img.naturalWidth, img.naturalHeight);
		canvas.width = width;
		canvas.height = height;
		stage.style.aspectRatio = `${width} / ${height}`;
		// The stage is at most 320 px tall; a tall picture narrows instead of squashing.
		stage.style.maxWidth = `${Math.round((320 * width) / height)}px`;
		loadStored();
	}

	let last = null;
	const point = (e) => {
		const r = canvas.getBoundingClientRect();
		return { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height };
	};
	function stroke(a, b) {
		g.globalCompositeOperation = mode === 'erase' ? 'destination-out' : 'source-over';
		g.strokeStyle = PAINT;
		g.fillStyle = PAINT;
		g.lineCap = 'round';
		g.lineJoin = 'round';
		g.lineWidth = size * scale();
		g.beginPath();
		if (a.x === b.x && a.y === b.y) {
			g.arc(b.x, b.y, g.lineWidth / 2, 0, Math.PI * 2);
			g.fill();
		} else {
			g.moveTo(a.x, a.y);
			g.lineTo(b.x, b.y);
			g.stroke();
		}
	}
	function moveCursor(e) {
		const r = stage.getBoundingClientRect();
		cursor.hidden = false;
		cursor.style.width = cursor.style.height = `${size}px`;
		cursor.style.transform = `translate(${e.clientX - r.left - size / 2}px, ${e.clientY - r.top - size / 2}px)`;
		cursor.classList.toggle('is-erase', mode === 'erase');
	}

	canvas.addEventListener('pointerdown', (e) => {
		if (disabled || !canvas.width || (e.pointerType === 'mouse' && e.button !== 0)) return;
		e.preventDefault();
		canvas.focus({ preventScroll: true });
		canvas.setPointerCapture(e.pointerId);
		snapshot();
		last = point(e);
		stroke(last, last);
	});
	canvas.addEventListener('pointermove', (e) => {
		if (e.pointerType !== 'touch') moveCursor(e);
		if (!last) return;
		const next = point(e);
		stroke(last, next);
		last = next;
	});
	const end = () => {
		if (!last) return;
		last = null;
		save();
	};
	canvas.addEventListener('pointerup', end);
	canvas.addEventListener('pointercancel', end);
	canvas.addEventListener('pointerleave', () => {
		cursor.hidden = true;
	});

	const sizeId = `${id}-size`;
	const sizeOut = h('output', { class: 'fw-mask-size-out', for: sizeId }, `${size} px`);
	const sizeInput = h('input', {
		id: sizeId,
		type: 'range',
		class: 'fw-mask-size',
		min: SIZE_MIN,
		max: SIZE_MAX,
		step: 2,
		value: size,
		disabled,
		'aria-valuetext': `${size} pixels`,
		on: { input: (e) => setSize(Number(e.target.value)) },
	});
	function setSize(n) {
		size = Math.max(SIZE_MIN, Math.min(SIZE_MAX, Math.round(n)));
		lastSize = size;
		sizeInput.value = String(size);
		sizeInput.setAttribute('aria-valuetext', `${size} pixels`);
		sizeOut.textContent = `${size} px`;
	}

	const toolBtn = (which, label, glyph) =>
		h(
			'button',
			{
				type: 'button',
				class: `fw-btn is-sm is-ghost fw-mask-tool${mode === which ? ' is-on' : ''}`,
				'aria-pressed': String(mode === which),
				disabled,
				dataset: { tool: which },
				on: {
					click: () => {
						mode = which;
						for (const b of wrap.querySelectorAll('.fw-mask-tool')) {
							const on = b.dataset.tool === mode;
							b.classList.toggle('is-on', on);
							b.setAttribute('aria-pressed', String(on));
						}
					},
				},
			},
			glyph,
			label,
		);

	function doUndo() {
		const prev = undo.pop();
		if (!prev) return;
		g.putImageData(prev, 0, 0);
		undoBtn.disabled = disabled || !undo.length;
		save();
	}
	const undoBtn = h('button', { type: 'button', class: 'fw-btn is-sm is-ghost', disabled: true, title: 'Undo the last stroke', on: { click: doUndo } }, icon(ICONS.retry, 13), 'Undo');
	const clearBtn = h(
		'button',
		{
			type: 'button',
			class: 'fw-btn is-sm is-ghost',
			disabled: disabled || !value,
			on: {
				click: () => {
					snapshot();
					g.clearRect(0, 0, canvas.width, canvas.height);
					save();
				},
			},
		},
		icon(ICONS.trash, 13),
		'Clear',
	);

	canvas.addEventListener('keydown', (e) => {
		if (e.key === '[' || e.key === ']') {
			e.preventDefault();
			setSize(size + (e.key === ']' ? 8 : -8));
		} else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
			e.preventDefault();
			e.stopPropagation();
			doUndo();
		} else if (e.key.toLowerCase() === 'e') {
			wrap.querySelector(`.fw-mask-tool[data-tool="${mode === 'erase' ? 'paint' : 'erase'}"]`)?.click();
		}
	});

	wrap.append(
		stage,
		h(
			'div',
			{ class: 'fw-mask-tools', role: 'toolbar', 'aria-label': 'Mask tools' },
			h('div', { class: 'fw-mask-modes' }, toolBtn('paint', 'Brush', h('span', { class: 'fw-mask-swatch', 'aria-hidden': 'true' })), toolBtn('erase', 'Erase', h('span', { class: 'fw-mask-swatch is-erase', 'aria-hidden': 'true' }))),
			h('label', { class: 'fw-mask-size-row', for: sizeId }, h('span', {}, 'Size'), sizeInput, sizeOut),
			h('div', { class: 'fw-mask-actions' }, undoBtn, clearBtn),
		),
		status,
	);
	if (img.complete && img.naturalWidth) setup();
	else img.addEventListener('load', setup, { once: true });
	img.addEventListener('error', () => {
		status.textContent = 'The image could not be loaded here. Run the step before this one again.';
	});
	return wrap;
}
