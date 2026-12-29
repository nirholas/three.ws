// The whole server, spoken to as a client would, against small stand-ins for the
// three kinds of printer software. The stand-ins answer in the shapes the real
// ones document. Runs offline: nothing here leaves 127.0.0.1.

import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { TOOLS, buildServer } from '../src/index.js';
import { printerAddress } from '../src/lib/printer.js';
import { problems, readPrintFile } from '../src/lib/print-file.js';

const KEY = 'test-key';
const gcode = ({ x = 100, nozzle = 215, extra = '' } = {}) =>
	`; printer_model = Test Printer\nM140 S60\nM104 S${nozzle}\nG28\nG90\nM83\n${extra}\nG1 X10 Y10 Z0.2 F3000\nG1 X${x} Y10 E2\nG1 X${x} Y90 E2\nG1 Z20\nG1 X10 Y90 E2\nG1 X400 Y400\n`;

/** One printer, three accents. `state` is idle, printing, paused or finished. */
async function fakePrinter(kind) {
	const seen = { state: 'idle', files: {}, calls: [] };
	const routes = {
		klipper: (m, p) => {
			if (p === '/server/info') return { result: { klippy_state: 'ready' } };
			if (p === '/api/version') return { text: 'OctoPrint (Moonraker v0.3.1)' };
			if (p.startsWith('/printer/objects/query')) {
				const state = { idle: 'standby', finished: 'complete' }[seen.state] || seen.state;
				return { result: { status: { webhooks: { state: 'ready' }, print_stats: { state, filename: 'part.gcode', print_duration: 600 }, virtual_sdcard: { progress: 0.5 }, extruder: { temperature: 24.6, target: 0 }, heater_bed: { temperature: 23, target: 0 }, toolhead: { axis_minimum: [0, 0, 0, 0], axis_maximum: [220, 220, 250, 0] } } } };
			}
			if (m === 'POST' && p === '/server/files/upload') return { result: 'ok' };
			const act = /^\/printer\/print\/(start|pause|resume|cancel)/.exec(p)?.[1];
			return act && m === 'POST' ? go(act) : null;
		},
		octoprint: (m, p, body) => {
			if (p === '/api/version') return { api: '0.1', server: '1.11.0', text: 'OctoPrint 1.11.0' };
			if (p.startsWith('/api/printer?')) return { state: { text: 'Operational', flags: { operational: true, ready: seen.state === 'idle', printing: seen.state === 'printing', paused: seen.state === 'paused' || seen.state === 'pausing', pausing: seen.state === 'pausing' } }, temperature: { tool0: { actual: 24.6, target: 0 }, bed: { actual: 23, target: 0 } } };
			if (p === '/api/printerprofiles') return { profiles: { _default: { current: true, volume: { width: 220, depth: 220, height: 250, origin: 'lowerleft' } } } };
			if (p === '/api/job' && m === 'GET') return { job: { file: { name: 'part.gcode' } }, progress: { completion: 50, printTimeLeft: 600 } };
			if (p === '/api/job') return go(body.command === 'cancel' ? 'cancel' : body.action);
			if (p === '/api/files/local') return { done: true };
			return p.startsWith('/api/files/local/') && body.print === true ? go('start') : null;
		},
		prusalink: (m, p) => {
			if (p === '/api/version') return { api: '2.0.0', text: 'PrusaLink', capabilities: { 'upload-by-put': true } };
			const job = { id: 7, progress: 50, time_remaining: 600 };
			if (p === '/api/v1/status') return { printer: { state: seen.state.toUpperCase(), temp_nozzle: 24.6, target_nozzle: 0, temp_bed: 23, target_bed: 0 }, ...(seen.state === 'idle' ? {} : { job }) };
			if (p === '/api/v1/job') return { ...job, file: { name: 'PART~1.GCO', display_name: 'part.gcode' } };
			if (p === '/api/v1/storage') return { storage_list: [{ path: '/usb/', available: true, read_only: false, type: 'USB' }] };
			if (p.startsWith('/api/v1/files/usb/')) return m === 'PUT' ? {} : go('start');
			if (p === '/api/v1/job/7' && m === 'DELETE') return go('cancel');
			const act = /^\/api\/v1\/job\/7\/(pause|resume)$/.exec(p)?.[1];
			return act && m === 'PUT' ? go(act) : null;
		},
	};
	const go = (act) => {
		seen.state = { start: 'printing', resume: 'printing', pause: 'paused', cancel: 'idle' }[act];
		return {};
	};
	const server = createServer(async (req, res) => {
		const parts = [];
		for await (const part of req) parts.push(part);
		const raw = Buffer.concat(parts);
		seen.calls.push({ method: req.method, path: req.url, headers: req.headers, raw });
		const reply = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
		if (req.headers['x-api-key'] !== KEY) return reply(req.url === '/server/info' && kind !== 'klipper' ? 404 : 401, {});
		const body = req.headers['content-type'] === 'application/json' ? JSON.parse(raw.toString()) : {};
		const answer = routes[kind](req.method, req.url, body);
		return answer ? reply(200, answer) : reply(404, {});
	});
	await new Promise((done) => server.listen(0, '127.0.0.1', done));
	return { seen, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((done) => server.close(done)) };
}

let client;
let dir;
const tool = async (name, args = {}) => {
	const res = await client.callTool({ name, arguments: args });
	return { ...JSON.parse(res.content[0].text), isError: Boolean(res.isError) };
};
const save = async (name, text) => {
	await writeFile(join(dir, name), text);
	return join(dir, name);
};

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), 'printer-mcp-'));
	const [a, b] = InMemoryTransport.createLinkedPair();
	client = new Client({ name: 'test', version: '1' });
	await Promise.all([buildServer().connect(a), client.connect(b)]);
});
afterAll(async () => {
	await client.close();
	await rm(dir, { recursive: true });
});
beforeEach(() => {
	for (const k of ['PRINTER_URL', 'PRINTER_API_KEY', 'PRINTER_ALLOW_START']) delete process.env[k];
});
afterEach(() => {
	for (const k of ['PRINTER_URL', 'PRINTER_API_KEY', 'PRINTER_ALLOW_START']) delete process.env[k];
});

describe.each(['klipper', 'octoprint', 'prusalink'])('%s', (kind) => {
	let printer;
	beforeEach(async () => {
		printer = await fakePrinter(kind);
		process.env.PRINTER_URL = printer.url;
		process.env.PRINTER_API_KEY = KEY;
	});
	afterEach(() => printer.close());

	it('recognises the printer and says how it is', async () => {
		const idle = await tool('printer_status');
		expect(idle).toMatchObject({ ok: true, state: 'idle', nozzle: { now_c: 25, target_c: 0 }, bed: { now_c: 23, target_c: 0 }, file: null, progress_percent: null, may_start_prints: false });
		expect(idle.software.toLowerCase()).toBe(kind);
		expect(idle.build_area_mm).toEqual(kind === 'prusalink' ? null : [220, 220, 250]);
		printer.seen.state = 'printing';
		expect(await tool('printer_status')).toMatchObject({ state: 'printing', file: 'part.gcode', progress_percent: 50, minutes_left: 10 });
	});

	it('sends a file without starting it, and leaves the start to a person', async () => {
		const out = await tool('send_print_file', { file: await save('My part (1).gcode', gcode()) });
		expect(out).toMatchObject({ ok: true, sent: true, started: false, made_for: 'Test Printer', nozzle_c: 215, bed_c: 60, prints_up_to_mm: [100, 90, 20] });
		expect(out.name).toMatch(/^My-part-1-[0-9a-f]{8}\.gcode$/);
		const sent = printer.seen.calls.find((c) => c.raw.includes('printer_model'));
		expect(sent.raw.includes('name="print"')).toBe(false);
		if (kind === 'prusalink') expect(sent.headers).toMatchObject({ 'print-after-upload': '?0', 'content-length': String(gcode().length) });

		expect(await tool('start_print', { name: out.name, plate_is_empty: true })).toMatchObject({ ok: false, refused: true, isError: true });
		expect(printer.seen.state).toBe('idle');
	});

	it('starts, pauses, carries on and stops once the owner allows it', async () => {
		process.env.PRINTER_ALLOW_START = '1';
		const { name } = await tool('send_print_file', { file: await save('part.gcode', gcode()) });
		expect(await tool('start_print', { name, plate_is_empty: false })).toMatchObject({ ok: false, error: 'plate' });
		expect(await tool('start_print', { name, plate_is_empty: true })).toMatchObject({ ok: true, started: true });
		expect(printer.seen.calls.some((c) => c.path.includes(name) || c.raw.includes(name))).toBe(true);
		expect(await tool('start_print', { name, plate_is_empty: true })).toMatchObject({ ok: false, error: 'not_ready' });
		expect(await tool('pause_print')).toMatchObject({ ok: true, asked_to: 'pause' });
		expect(printer.seen.state).toBe('paused');
		expect(await tool('resume_print')).toMatchObject({ ok: true, asked_to: 'resume' });
		expect(await tool('cancel_print')).toMatchObject({ ok: true, asked_to: 'cancel' });
		expect(printer.seen.state).toBe('idle');
		expect(await tool('cancel_print')).toMatchObject({ ok: false, error: 'nothing_to_do' });
	});

	it('pauses and stops without the owner allowing starts, but does not carry on', async () => {
		printer.seen.state = 'printing';
		expect(await tool('pause_print')).toMatchObject({ ok: true });
		expect(await tool('resume_print')).toMatchObject({ refused: true });
		expect(printer.seen.state).toBe('paused');
		expect(await tool('cancel_print')).toMatchObject({ ok: true });
	});

	it('starts only a file that was checked here', async () => {
		process.env.PRINTER_ALLOW_START = '1';
		expect(await tool('start_print', { name: 'other.gcode', plate_is_empty: true })).toMatchObject({ ok: false, error: 'not_sent' });
	});

	it('says when the key is wrong or missing', async () => {
		process.env.PRINTER_API_KEY = 'wrong';
		expect(await tool('printer_status')).toMatchObject({ ok: false, error: 'key', message: expect.stringContaining('did not accept') });
		delete process.env.PRINTER_API_KEY;
		expect(await tool('printer_status')).toMatchObject({ ok: false, error: 'key', message: expect.stringContaining('Set PRINTER_API_KEY') });
	});

	it('sends nothing that does not suit the printer', async () => {
		const hot = await tool('send_print_file', { file: await save('hot.gcode', gcode({ nozzle: 500 })) });
		expect(hot).toMatchObject({ ok: false, error: 'does_not_suit', problems: [expect.stringContaining('500 C')] });
		const wide = await tool('check_print_file', { file: await save('wide.gcode', gcode({ x: 300 })) });
		// PrusaLink does not say how big the bed is, so the answer says that instead.
		expect(wide).toMatchObject(kind === 'prusalink' ? { suits_this_printer: true, bed_size_checked: false, note: expect.any(String) } : { suits_this_printer: false, problems: [expect.stringContaining('outside this printer')] });
		expect(printer.seen.calls.some((c) => c.raw.includes('printer_model'))).toBe(false);
	});
});

// Seen on a real OctoPrint 2.0.3: while it waits for heat it says both.
it('does not call an OctoPrint print paused before it is, and can still stop it', async () => {
	const printer = await fakePrinter('octoprint');
	Object.assign(process.env, { PRINTER_URL: printer.url, PRINTER_API_KEY: KEY, PRINTER_ALLOW_START: '1' });
	printer.seen.state = 'pausing';
	expect(await tool('printer_status')).toMatchObject({ state: 'busy' });
	expect(await tool('resume_print')).toMatchObject({ ok: false, error: 'nothing_to_do' });
	expect(await tool('cancel_print')).toMatchObject({ ok: true });
	await printer.close();
});

describe('reading a print file', () => {
	const read = (text) => readPrintFile(Buffer.from(text));
	const area = { min: [0, 0], max: [220, 220, 250] };

	it('counts printing moves only, in absolute and relative files', () => {
		expect(read(gcode())).toMatchObject({ prints: true, min: [10, 10], max: [100, 90, 20], nozzle: 215, bed: 60 });
		expect(read('G28\nG90\nM82\nG1 X50 Y50\nG92 E0\nG1 X60 E1\nG1 X70 E0.5\nG91\nG1 X-20 E1')).toMatchObject({ min: [50, 50], max: [70, 50, 0] });
	});

	it('reads temperatures from Klipper macros', () => {
		expect(read('PRINT_START EXTRUDER_TEMP=220 BED_TEMP=65\nSET_HEATER_TEMPERATURE HEATER=heater_bed TARGET=70')).toMatchObject({ nozzle: 220, bed: 70 });
	});

	it('refuses files that change the printer itself', () => {
		for (const line of ['M997', 'M500', 'M502 ; reset', 'SAVE_CONFIG', 'm303 E0 S200']) expect(problems(read(gcode({ extra: line })), area)).toEqual([expect.stringContaining('own settings')]);
		expect(problems(read(gcode({ extra: '; M997 in a comment' })), area)).toEqual([]);
	});

	it('refuses a file that prints nothing', () => {
		expect(problems(read('hello'), area)).toEqual([expect.stringContaining('does not print anything')]);
	});

	it('allows a purge line just off the edge, and beds with the origin in the middle', () => {
		expect(problems(read('G90\nM83\nG1 X0 Y-3\nG1 X60 Y-3 E5'), area)).toEqual([]);
		expect(problems(read('G90\nM83\nG1 X-80 Y-80\nG1 X80 Y80 E5'), { min: [-100, -100], max: [100, 100, 200] })).toEqual([]);
		expect(problems(read('G90\nM83\nG1 X-80 Y-80\nG1 X80 Y80 E5'), area)).toHaveLength(1);
	});
});

describe('what it will read and where it will connect', () => {
	it('takes only G-code files and https links', async () => {
		process.env.PRINTER_URL = 'http://127.0.0.1:9';
		for (const file of ['/etc/passwd', 'http://example.com/a.gcode', 'https://192.168.1.1/a.gcode', 'https://example.com/a.stl', 'file:///tmp/a.gcode', '/nope/a.gcode']) {
			expect((await tool('check_print_file', { file })).ok, file).toBe(false);
		}
	});

	it('sends a key in the clear at home only', () => {
		expect(printerAddress('192.168.1.50')).toBe('http://192.168.1.50');
		expect(printerAddress('mainsail.local/')).toBe('http://mainsail.local');
		expect(printerAddress('https://printer.example.com')).toBe('https://printer.example.com');
		for (const bad of ['', 'http://example.com', 'ftp://192.168.1.5', 'http://user:pw@192.168.1.5']) expect(() => printerAddress(bad), bad).toThrow();
	});

	it('says what to set when no printer is set up, and when it is off', async () => {
		expect(await tool('printer_status')).toMatchObject({ ok: false, error: 'no_printer', message: expect.stringContaining('PRINTER_URL') });
		process.env.PRINTER_URL = 'http://127.0.0.1:9';
		expect(await tool('printer_status')).toMatchObject({ ok: false, error: 'offline' });
	});
});

describe('the tools', () => {
	it('tell clients which ones only look', () => {
		const looks = TOOLS.filter((t) => t.annotations.readOnlyHint).map((t) => t.name);
		expect(looks).toEqual(['printer_status', 'check_print_file']);
		expect(TOOLS.filter((t) => t.annotations.destructiveHint).map((t) => t.name)).toEqual(['start_print', 'resume_print', 'cancel_print']);
	});
});
