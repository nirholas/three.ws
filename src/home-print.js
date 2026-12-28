// "Print without a slicer" on /print: makes the file for the chosen printer, then
// sends it to a printer at home or saves it for a USB stick or SD card.

import { bedMismatch, canReachPrinters, checkPrinter, PRINTER_KINDS, PrinterError, printerAddress, savedPrinter, savePrinter, sendToPrinter } from './home-printer.js';

function node(tag, props = {}, ...children) {
	const el = Object.assign(document.createElement(tag), props);
	el.append(...children.filter((c) => c !== null));
	return el;
}
const button = (textContent, onclick, main = false) => node('button', { type: 'button', className: `pp-btn${main ? ' pp-btn-main' : ''}`, textContent, onclick });
const select = (options, value) => {
	const el = node('select', {}, ...options.map(([v, textContent]) => node('option', { value: v, textContent })));
	if (value) el.value = value;
	return el;
};
const check = (text) => {
	const box = node('input', { type: 'checkbox' });
	return { box, label: node('label', { className: 'hp-check' }, box, node('span', { textContent: text })) };
};
const plain = (text) => node('p', { className: 'pp-note', textContent: text });

export function duration(seconds) {
	const minutes = Math.max(1, Math.round(seconds / 60));
	const h = Math.floor(minutes / 60);
	return [h ? `${h} h` : '', minutes % 60 ? `${minutes % 60} min` : ''].filter(Boolean).join(' ');
}

/** A name a printer's own screen can show: short, plain letters. */
export function gcodeName(title, plate, printer) {
	const base = String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');
	return `${base || 'model'}-plate-${plate}-${printer.replace(/\./g, '_')}.gcode`;
}

/** The lines a person has to add on their printer, once. */
function setupSteps(kind) {
	const steps = {
		klipper: [
			'In Mainsail or Fluidd, open the file moonraker.conf.',
			node('span', {}, 'Under ', node('code', { textContent: '[authorization]' }), ', find ', node('code', { textContent: 'cors_domains:' }), ' and add this on its own line below it, indented like the others: ', node('code', { textContent: location.origin })),
			'Save, and restart Moonraker.',
		],
		octoprint: [
			'In OctoPrint, open Settings, then API. Tick "Allow Cross Origin Resource Sharing (CORS)". Any website can then talk to OctoPrint, but only with your key.',
			'Save, and restart OctoPrint.',
			'Open Settings, then Application Keys. Make a key named three.ws and paste it here.',
		],
	}[kind];
	return node('ol', { className: 'hp-steps' }, ...steps.map((s) => node('li', {}, s)));
}

/**
 * @param {object} opts
 * @param {{ plate: number, stl_url: string }} opts.plate
 * @param {{ id: string, name: string, bed_mm: number[] }} opts.printer
 * @param {string} opts.title
 * @param {(file: Blob) => void} [opts.onFile]  called with a finished printer file, to preview its layers
 * @param {() => void} [opts.onShow]  brings that preview into view
 * @returns {HTMLElement}
 */
export function homePrint({ plate, printer, title, onFile = null, onShow = null }) {
	const box = node('details', { className: 'hp' }, node('summary', { textContent: 'Print without a slicer' }));
	const body = node('div', { className: 'hp-body' });
	const note = node('p', { className: 'pp-note', hidden: true });
	note.setAttribute('role', 'status');
	box.append(body, note);
	let file = null; // { blob, name, report, material }

	const say = (text, bad = false) => {
		note.hidden = !text;
		note.className = bad ? 'pp-error' : 'pp-note';
		note.textContent = text;
	};
	const busy = async (btn, text, work) => {
		const idle = btn.textContent;
		btn.disabled = true;
		btn.textContent = text;
		say('');
		try {
			await work();
		} catch (err) {
			say(err.message, true);
			if (err instanceof PrinterError && ['cors', 'key', 'address', 'browser'].includes(err.code)) showConnect(err);
		} finally {
			btn.disabled = false;
			btn.textContent = idle;
		}
	};

	function showOptions() {
		const material = select([['pla', 'PLA'], ['petg', 'PETG']], file?.material);
		const supports = check('Add supports where the model hangs over');
		supports.box.checked = true;
		const make = button('Make the printer file', () => busy(make, 'Slicing...', async () => {
			const res = await fetch('/api/print/slice', {
				method: 'POST',
				credentials: 'include',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ plate_url: plate.stl_url, printer: printer.id, material: material.value, supports: supports.box.checked }),
			}).catch(() => null);
			if (!res) throw new Error('No connection. Check your internet and try again.');
			if (!res.ok) throw new Error((await res.json().catch(() => null))?.error_description || 'The printer file could not be made. Try again.');
			const report = JSON.parse(res.headers.get('x-slice-report'));
			file = { blob: await res.blob(), name: gcodeName(title, plate.plate, printer.id), report, material: material.value };
			showFile();
			onFile?.(file.blob);
		}), true);
		body.replaceChildren(
			plain(`For ${printer.name} with a standard 0.4 mm nozzle. Pick another printer above if yours is different: a file for the wrong printer can damage it.`),
			node('label', { className: 'hp-field' }, 'Filament in the printer', material),
			supports.label,
			make,
		);
	}

	function showFile() {
		const { report, material } = file;
		const url = URL.createObjectURL(file.blob);
		const save = node('a', { className: 'pp-btn', href: url, download: file.name, textContent: 'Save for USB or SD card' });
		const saved = savedPrinter();
		const send = button(saved ? 'Send to my printer' : 'Connect my printer', () => (saved ? showConfirm(saved) : showConnect()), true);
		body.replaceChildren(
			node('p', { className: 'pp-summary', textContent: `Ready: about ${duration(report.time_s)} and ${report.filament_g} g of ${material.toUpperCase()}. Nozzle ${report.nozzle_c} °C, bed ${report.bed_c} °C.` }),
			node('div', { className: 'pp-row' }, send, save, ...(onShow ? [button('See the layers', onShow)] : []), button('Change', () => (say(''), showOptions()))),
		);
	}

	function showConnect(err = null) {
		const saved = savedPrinter();
		const kind = select(Object.entries(PRINTER_KINDS).map(([k, v]) => [k, v.name]), saved?.kind);
		const address = node('input', { type: 'text', placeholder: '192.168.1.50', value: saved?.address || '', autocomplete: 'off', spellcheck: false, inputMode: 'url' });
		const key = node('input', { type: 'password', value: saved?.key || '', autocomplete: 'off' });
		const steps = node('div');
		const keyLabel = node('span');
		const draw = () => {
			keyLabel.textContent = PRINTER_KINDS[kind.value].needsKey ? 'API key' : 'API key (only if you set one)';
			const help = node('details', { open: err?.code === 'cors' }, node('summary', { textContent: 'Set up the printer once' }), setupSteps(kind.value));
			steps.replaceChildren(help);
		};
		kind.addEventListener('change', draw);
		draw();
		const connect = button('Connect', () => busy(connect, 'Looking for it...', async () => {
			const next = { kind: kind.value, address: printerAddress(address.value), key: key.value.trim() || null };
			if (PRINTER_KINDS[next.kind].needsKey && !next.key) throw new PrinterError('missing', 'Paste the API key first.');
			savePrinter(next);
			try {
				await checkPrinter(next);
			} catch (e) {
				// Found, only busy or asleep: that is a connection.
				if (e.code !== 'not_ready') throw e;
			}
			showConfirm(next);
		}), true);
		body.replaceChildren(
			node('label', { className: 'hp-field' }, 'What does your printer run?', kind),
			node('label', { className: 'hp-field' }, 'Its address', address),
			node('label', { className: 'hp-field' }, keyLabel, key),
			steps,
			plain('Your browser will ask to reach devices on your network. The address and key stay in this browser and are never sent to three.ws.'),
			node('div', { className: 'pp-row' }, connect, button('Back', () => (say(''), showFile()))),
		);
		canReachPrinters().then((ok) => {
			if (!ok) say('This browser cannot reach a printer at home. Use Chrome or Edge, or go back and save the file.', true);
		});
	}

	function showConfirm(saved) {
		const ready = check(`The bed is empty and ${file.material.toUpperCase()} is loaded`);
		const run = (btn, start) => busy(btn, 'Sending...', async () => {
			const { bed } = await checkPrinter(saved);
			if (bedMismatch(bed, printer.bed_mm)) {
				throw new Error(`Not sent: your printer says it is ${bed.map(Math.round).join(' x ')} mm, smaller than a ${printer.name}. Pick your own printer above and make the file again.${saved.kind === 'octoprint' ? ' If it is the right one, correct its size in OctoPrint under Settings, Printer Profiles.' : ''}`);
			}
			const { started } = await sendToPrinter(saved, { file: file.blob, name: file.name, start });
			showSent(saved, started, start);
		});
		const print = button('Print now', () => run(print, true), true);
		print.disabled = true;
		ready.box.addEventListener('change', () => (print.disabled = !ready.box.checked));
		const upload = button('Send without printing', () => run(upload, false));
		body.replaceChildren(
			plain(`${file.name} goes to ${new URL(saved.address).host}. Stay near the printer for the first layer.`),
			ready.label,
			node('div', { className: 'pp-row' }, print, upload, button('Use another printer', () => (say(''), showConnect()))),
		);
	}

	function showSent(saved, started, wanted) {
		const words = started ? 'Printing has started.' : wanted ? 'The file is on your printer, but it did not start. Start it there.' : 'The file is on your printer. Start it there when you are ready.';
		body.replaceChildren(
			node('p', { className: 'pp-summary', textContent: words }),
			node('div', { className: 'pp-row' }, node('a', { className: 'pp-btn pp-btn-main', href: saved.address, target: '_blank', rel: 'noopener', textContent: started ? 'Watch or stop it' : 'Open my printer' }), button('Send again', () => (say(''), showConfirm(saved)))),
		);
	}

	showOptions();
	return box;
}
