// @vitest-environment jsdom
// Reaching a printer at home (src/home-printer.js) and the page section around it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bedMismatch, checkPrinter, printerAddress, savedPrinter, savePrinter, sendToPrinter } from '../src/home-printer.js';
import { duration, gcodeName, homePrint } from '../src/home-print.js';

const klipper = { kind: 'klipper', address: 'http://192.168.1.50', key: null };
const octo = { kind: 'octoprint', address: 'http://octopi.local', key: 'secret' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const klipperStatus = (over = {}) => ({ result: { status: { webhooks: { state: 'ready' }, print_stats: { state: 'standby' }, toolhead: { axis_maximum: [235, 235, 250, 0] }, ...over } } });

let answer;
let permission;
beforeEach(() => {
	localStorage.clear();
	answer = vi.fn();
	vi.stubGlobal('fetch', answer);
	permission = 'granted';
	Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: async () => { if (!permission) throw new TypeError('unknown'); return { state: permission }; } } });
	vi.stubGlobal('location', new URL('https://three.ws/print'));
	URL.createObjectURL = () => 'blob:x';
});
afterEach(() => {
	document.body.replaceChildren();
	vi.unstubAllGlobals();
});

describe('the address', () => {
	it('takes what a person types to open their printer', () => {
		expect(printerAddress(' 192.168.1.50 ')).toBe('http://192.168.1.50');
		expect(printerAddress('http://octopi.local/?#temp')).toBe('http://octopi.local');
		expect(printerAddress('voron:7125')).toBe('http://voron:7125');
		expect(printerAddress('https://printer.example.com/x')).toBe('https://printer.example.com');
	});
	it('refuses plain http off the home network, and anything that is not an address', () => {
		for (const bad of ['', 'http://8.8.8.8', 'printer.example.com', '172.32.0.1', 'ftp://192.168.1.5', 'http://me:pw@192.168.1.5', 'http://192.168.1.5.evil.com']) {
			expect(() => printerAddress(bad), bad).toThrow();
		}
	});
	it('remembers one printer and ignores a damaged entry', () => {
		savePrinter(octo);
		expect(savedPrinter()).toEqual(octo);
		localStorage.setItem('threews_home_printer', JSON.stringify({ ...octo, address: 'http://evil.example' }));
		expect(savedPrinter()).toBeNull();
	});
});

describe('checking the printer', () => {
	it('reads Klipper and OctoPrint', async () => {
		answer.mockResolvedValueOnce(json(klipperStatus()));
		expect(await checkPrinter(klipper)).toEqual({ bed: [235, 235, 250] });
		expect(answer.mock.calls[0][1]).toMatchObject({ credentials: 'omit', headers: {} });

		answer.mockResolvedValueOnce(json({ state: { flags: { operational: true, ready: true } } })).mockResolvedValueOnce(json({ profiles: { a: { current: true, volume: { width: 220, depth: 220, height: 250 } } } }));
		expect(await checkPrinter(octo)).toEqual({ bed: [220, 220, 250] });
		expect(answer.mock.calls[1][1].headers).toEqual({ 'X-Api-Key': 'secret' });
	});
	it('never sends to a printer that is busy or not ready', async () => {
		answer.mockResolvedValueOnce(json(klipperStatus({ print_stats: { state: 'printing' } })));
		await expect(checkPrinter(klipper)).rejects.toMatchObject({ code: 'not_ready' });
		answer.mockResolvedValueOnce(json({ error: { message: 'Klippy Host not connected' } }, 503));
		await expect(checkPrinter(klipper)).rejects.toMatchObject({ code: 'not_ready' });
		answer.mockResolvedValueOnce(json({ state: { flags: { operational: true, paused: true } } }));
		await expect(checkPrinter(octo)).rejects.toMatchObject({ code: 'not_ready' });
		answer.mockResolvedValueOnce(json({}, 409));
		await expect(checkPrinter(octo)).rejects.toMatchObject({ code: 'not_ready' });
	});
	it('tells apart a wrong key, a wrong address, missing permission, setup, and nothing there', async () => {
		answer.mockResolvedValueOnce(json({}, 403));
		await expect(checkPrinter(octo)).rejects.toMatchObject({ code: 'key' });
		answer.mockResolvedValueOnce(new Response('<html>', { status: 200 }));
		await expect(checkPrinter(klipper)).rejects.toMatchObject({ code: 'address' });

		answer.mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce({ type: 'opaque' });
		await expect(checkPrinter(klipper)).rejects.toMatchObject({ code: 'cors' });
		answer.mockRejectedValue(new TypeError());
		await expect(checkPrinter(klipper)).rejects.toMatchObject({ code: 'offline' });
		permission = 'denied';
		await expect(checkPrinter(klipper)).rejects.toMatchObject({ code: 'denied' });
		permission = 'prompt';
		await expect(checkPrinter(klipper)).rejects.toMatchObject({ code: 'denied', message: expect.stringContaining('choose Allow') });
		permission = null;
		await expect(checkPrinter(klipper)).rejects.toMatchObject({ code: 'browser' });
	});
	it('spots a printer smaller than the file was made for', () => {
		expect(bedMismatch([235, 235, 250], [220, 220, 250])).toBe(false);
		expect(bedMismatch([218, 220, 245], [220, 220, 250])).toBe(false);
		expect(bedMismatch([220, 220, 250], [300, 300, 300])).toBe(true);
		expect(bedMismatch([350, 350, 200], [350, 350, 325])).toBe(true);
		expect(bedMismatch(null, [220, 220, 250])).toBe(false);
		expect(bedMismatch([0, null, 'x'], [220, 220, 250])).toBe(true);
	});
});

describe('sending', () => {
	const file = new Blob(['G28']);
	it('uses each kind of printer\'s own upload', async () => {
		answer.mockResolvedValueOnce(json({ print_started: true }, 201));
		expect(await sendToPrinter(klipper, { file, name: 'a.gcode', start: true })).toEqual({ started: true });
		let [url, init] = answer.mock.calls[0];
		expect([url, init.body.get('root'), init.body.get('print'), init.body.get('file').name]).toEqual(['http://192.168.1.50/server/files/upload', 'gcodes', 'true', 'a.gcode']);

		answer.mockResolvedValueOnce(json({ done: true }, 201));
		expect(await sendToPrinter(octo, { file, name: 'a.gcode', start: false })).toEqual({ started: false });
		[url, init] = answer.mock.calls[1];
		expect([url, init.body.get('print')]).toEqual(['http://octopi.local/api/files/local', null]);
	});
	it('does not claim a print that did not start', async () => {
		answer.mockResolvedValueOnce(json({ print_started: false }, 201));
		expect(await sendToPrinter(klipper, { file, name: 'a.gcode', start: true })).toEqual({ started: false });
		answer.mockResolvedValueOnce(json({}, 500));
		await expect(sendToPrinter(klipper, { file, name: 'a.gcode', start: true })).rejects.toMatchObject({ code: 'refused' });
	});
});

describe('the section on the page', () => {
	const tick = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); await new Promise((r) => setTimeout(r)); };
	const find = (text) => [...document.querySelectorAll('.hp button, .hp a')].find((b) => b.textContent === text);
	const press = async (text) => { find(text).click(); await tick(); };
	const REPORT = { time_s: 4380, filament_g: 12.4, nozzle_c: 220, bed_c: 60 };
	const open = async (bed = [220, 220, 250]) => {
		document.body.append(homePrint({ plate: { plate: 1, stl_url: 'https://three.ws/p.stl' }, printer: { id: 'ender-3', name: 'Creality Ender-3', bed_mm: bed }, title: 'Dragon Vase!' }));
		answer.mockResolvedValueOnce(new Response('G28', { headers: { 'x-slice-report': JSON.stringify(REPORT) } }));
		await press('Make the printer file');
	};

	it('makes the file, offers it for a stick, and prints only after the bed is confirmed', async () => {
		savePrinter(klipper);
		await open();
		expect(document.body.textContent).toContain('about 1 h 13 min and 12.4 g of PLA');
		expect(find('Save for USB or SD card').download).toBe('dragon-vase-plate-1-ender-3.gcode');
		await press('Send to my printer');
		expect(find('Print now').disabled).toBe(true);
		const box = document.querySelector('.hp input[type=checkbox]');
		box.checked = true;
		box.dispatchEvent(new Event('change'));
		answer.mockResolvedValueOnce(json(klipperStatus())).mockResolvedValueOnce(json({ print_started: true }, 201));
		await press('Print now');
		expect(document.body.textContent).toContain('Printing has started.');
		expect(find('Watch or stop it').href).toContain('192.168.1.50');
	});

	it('sends nothing to a smaller printer', async () => {
		savePrinter(klipper);
		await open([300, 300, 300]);
		await press('Send to my printer');
		answer.mockResolvedValueOnce(json(klipperStatus()));
		await press('Send without printing');
		expect(document.body.textContent).toContain('Not sent: your printer says it is 235 x 235 x 250 mm');
		expect(answer).toHaveBeenCalledTimes(2);
	});

	it('shows the setup steps when the printer does not know three.ws yet', async () => {
		await open();
		await press('Connect my printer');
		document.querySelector('.hp input[type=text]').value = '192.168.1.50';
		answer.mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce({ type: 'opaque' });
		await press('Connect');
		expect(document.body.textContent).toContain('not set up to accept files from three.ws yet');
		expect(document.querySelector('.hp-steps').closest('details').open).toBe(true);
		expect(document.querySelector('.hp-steps').textContent).toContain('https://three.ws');
		expect(document.querySelector('.hp input[type=text]').value).toBe('http://192.168.1.50');
	});

	it('writes times and names a person can read', () => {
		expect([duration(20), duration(3600), duration(5400)]).toEqual(['1 min', '1 h', '1 h 30 min']);
		expect(gcodeName('Ein sehr langer Name über einen Drachen auf Fels', 2, 'voron-2.4-300')).toBe('ein-sehr-langer-name-ber-einen-d-plate-2-voron-2_4-300.gcode');
		expect(gcodeName('龍', 1, 'ender-3')).toBe('model-plate-1-ender-3.gcode');
	});
});
