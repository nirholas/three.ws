// The picture beside the print options: the model, then the plate on the bed,
// then the layers. The 3D code loads when the first plate is ready.

import { COLORS } from './print-colors.js';

const LEGEND = { outer: 'Outer wall', inner: 'Inner wall', infill: 'Infill', solid: 'Solid layers', bridge: 'Bridges and overhangs', support: 'Supports', other: 'Brim' };
const VIEWS = [['model', 'Model'], ['plate', 'On the printer'], ['layers', 'Layers']];

const make = (tag, props = {}, ...children) => {
	const el = Object.assign(document.createElement(tag), props);
	el.append(...children);
	return el;
};
const swatch = (color, text) => {
	const dot = make('i');
	dot.style.background = color;
	return make('span', { className: 'ps-key' }, dot, text);
};

/**
 * @param {HTMLElement} host
 * @returns {{ setModel(el: HTMLElement): void, showPlate(plate: object, printer: { name: string, bed_mm: number[] }): Promise<void>, showLayers(file: Blob): Promise<void>, clear(): void }}
 */
export function createPrintStage(host) {
	const view = make('div', { className: 'ps-view' });
	const model = make('div', { className: 'ps-model' });
	const canvas = make('div', { className: 'ps-canvas', hidden: true });
	const note = make('p', { className: 'ps-note' });
	note.setAttribute('role', 'status');
	const slider = make('input', { type: 'range', min: 1, max: 1, value: 1 });
	const count = make('output');
	const play = make('button', { type: 'button', className: 'pp-btn', textContent: 'Play' });
	const scrub = make('div', { className: 'ps-scrub', hidden: true }, play, make('label', {}, count, slider));
	const keys = make('div', { className: 'ps-keys' });
	const tabs = make('div', { className: 'ps-tabs', hidden: true });
	tabs.setAttribute('role', 'group');
	tabs.setAttribute('aria-label', 'Preview');
	const buttons = Object.fromEntries(VIEWS.map(([id, text]) => [id, make('button', { type: 'button', textContent: text, onclick: () => open(id) })]));
	tabs.append(...Object.values(buttons));
	view.append(model, canvas);
	host.replaceChildren(tabs, view, scrub, keys, note);

	let preview = null;
	let turn = 0;
	let timer = 0;
	let layers = null; // { list, kinds, plate }
	let plate = null; // { url, text, hangs }

	const stop = () => {
		clearInterval(timer);
		timer = 0;
		play.textContent = 'Play';
	};
	const layer = () => {
		const n = slider.valueAsNumber;
		preview.showLayer(n);
		count.textContent = `Layer ${n} of ${layers.list.length}, ${layers.list[n - 1].z.toFixed(1)} mm up`;
	};
	slider.addEventListener('input', () => (stop(), layer()));
	play.addEventListener('click', () => {
		if (timer) return stop();
		if (slider.value === slider.max) slider.value = 1;
		play.textContent = 'Pause';
		// The whole print in about eight seconds, however tall it is.
		const step = Math.max(1, Math.round(layers.list.length / 160));
		timer = setInterval(() => {
			slider.valueAsNumber = Math.min(slider.valueAsNumber + step, Number(slider.max));
			layer();
			if (slider.value === slider.max) stop();
		}, 50);
	});

	function open(which) {
		stop();
		for (const [id, b] of Object.entries(buttons)) {
			b.setAttribute('aria-pressed', String(id === which));
			b.hidden = (id === 'layers' && !layers) || (id === 'model' && !model.childElementCount);
		}
		model.hidden = which !== 'model';
		canvas.hidden = which === 'model';
		scrub.hidden = which !== 'layers';
		preview?.show(which);
		if (which === 'plate') {
			keys.replaceChildren(...(plate.hangs ? [swatch(COLORS.model, 'Prints on its own'), swatch(COLORS.overhang, 'Needs support')] : []));
			note.textContent = plate.text;
		} else if (which === 'layers') {
			keys.replaceChildren(...layers.kinds.map((k) => swatch(COLORS[k], LEGEND[k])));
			note.textContent = '';
			layer();
		} else {
			keys.replaceChildren();
			note.textContent = '';
		}
	}

	return {
		setModel(el) {
			this.clear();
			model.replaceChildren(el);
		},
		clear() {
			turn += 1;
			stop();
			layers = plate = null;
			tabs.hidden = true;
			preview?.dispose();
			preview = null;
			open('model');
			model.replaceChildren();
		},
		async showPlate(p, printer) {
			const mine = ++turn;
			stop();
			canvas.hidden = false;
			model.hidden = true;
			note.textContent = 'Loading the preview...';
			try {
				const { createPrintPreview } = await import('./print-preview.js');
				if (mine !== turn) return;
				preview ||= createPrintPreview(canvas);
				const { size, overhang } = await preview.showPlate(p.stl_url, printer.bed_mm);
				if (mine !== turn) return;
				layers = null;
				const hangs = overhang > 1;
				plate = {
					hangs,
					text: `${size.map((n) => Math.round(n)).join(' x ')} mm on a ${printer.bed_mm[0]} x ${printer.bed_mm[1]} mm bed.${hangs ? ' Orange parts need support: turn the model to look underneath, and keep supports on.' : ' No supports needed.'}`,
				};
				tabs.hidden = false;
				open('plate');
			} catch (err) {
				if (mine !== turn) return;
				console.warn('[print] no preview:', err);
				open('model');
				note.textContent = 'The preview could not load. Your print files are ready below.';
			}
		},
		async showLayers(file) {
			const mine = turn;
			if (!preview) return;
			note.textContent = 'Reading the layers...';
			try {
				const read = await preview.showGcode(file);
				if (mine !== turn) return;
				layers = { list: read.layers, kinds: read.kinds };
				slider.max = String(read.layers.length);
				slider.value = slider.max;
				open('layers');
			} catch (err) {
				if (mine !== turn) return;
				console.warn('[print] no layers:', err);
				note.textContent = 'The layers could not be shown. The file itself is fine to print.';
			}
		},
	};
}
