import { z } from 'zod';

import { SOFTWARE, PrinterError, config, connect, control, readStatus, start, upload } from './lib/printer.js';
import { loadPrintFile, problems } from './lib/print-file.js';

// Files this process checked and sent. Only these can be started, so nothing
// reaches the heaters without having been read first.
const sent = new Map();

const say = (printer, { area, job, ...status }) => ({
	software: SOFTWARE[printer.kind],
	...status,
	build_area_mm: area ? area.max.map((v, i) => Math.round(v - (area.min[i] || 0))) : null,
});

const NEEDS_OWNER = {
	ok: false,
	refused: true,
	error: 'needs_owner',
	message:
		'This server may not start prints. A print heats and moves a machine, so a person has to start it: tell them the file is on the printer, and that they can press print on its screen or its own page.',
	how_the_owner_allows_it: 'The person who runs this server can set PRINTER_ALLOW_START=1 and restart it.',
	retry: 'Do not retry. No argument changes this answer.',
};

const file = z
	.string()
	.min(1)
	.max(2000)
	.describe('An https link to a .gcode file made for this printer (slice_print_plate on the three.ws 3D server gives one), or the path of one on this computer.');

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const act = (idempotentHint, destructiveHint) => ({ readOnlyHint: false, destructiveHint, idempotentHint, openWorldHint: true });

async function check(source) {
	const [printer, loaded] = await Promise.all([connect(), loadPrintFile(source)]);
	const status = await readStatus(printer);
	const { report } = loaded;
	const found = problems(report, status.area);
	return {
		printer,
		loaded,
		found,
		summary: {
			name: loaded.name,
			made_for: report.madeFor,
			prints_up_to_mm: report.prints ? report.max.map((v) => Math.round(v)) : null,
			nozzle_c: report.nozzle || null,
			bed_c: report.bed || null,
			bed_size_checked: Boolean(status.area),
			...(status.area ? {} : { note: 'This printer does not say how big its bed is. Compare made_for with the real printer.' }),
		},
	};
}

/** Pause, resume and stop share one shape: look first, then act on the running print. */
async function change(action, from) {
	const printer = await connect();
	const status = await readStatus(printer);
	if (!from.includes(status.state)) throw new PrinterError('nothing_to_do', `The printer is ${status.state}, so it cannot ${action} now.`);
	if (printer.kind === 'prusalink' && status.job == null) throw new PrinterError('nothing_to_do', `Nothing is printing, so there is nothing to ${action}.`);
	await control(printer, action, status.job);
	return { ok: true, asked_to: action, file: status.file, next: 'The printer may finish its current move or heating first. Call printer_status to see that it did.' };
}

export const TOOLS = [
	{
		name: 'printer_status',
		title: 'Look at the printer',
		description: 'What the 3D printer is doing now: idle, printing, paused, finished or in trouble, with temperatures, progress, minutes left and the size of its bed. Call it first.',
		inputSchema: {},
		annotations: READ,
		handler: async () => {
			const printer = await connect();
			return { ok: true, ...say(printer, await readStatus(printer)), may_start_prints: config().allowStart };
		},
	},
	{
		name: 'check_print_file',
		title: 'Check a print file',
		description: 'Use this when you want to know whether a G-code file is right for this printer before sending it. It reads the file and says whether it stays on the bed, keeps to sane temperatures and leaves the printer\'s settings alone. Sends nothing.',
		inputSchema: { file },
		annotations: READ,
		handler: async (args) => {
			const { found, summary } = await check(args.file);
			return { ok: true, suits_this_printer: found.length === 0, problems: found, ...summary };
		},
	},
	{
		name: 'send_print_file',
		title: 'Send a file to the printer',
		description: 'Use this when the person wants a G-code file on their printer. It checks the file and puts it there, without starting the print. A file that does not suit the printer is refused. Returns the name to use with start_print.',
		inputSchema: { file },
		annotations: act(true, false),
		handler: async (args) => {
			const { printer, loaded, found, summary } = await check(args.file);
			if (found.length) return { ok: false, error: 'does_not_suit', problems: found, ...summary };
			await upload(printer, loaded);
			sent.set(loaded.name, printer.address);
			return { ok: true, sent: true, started: false, ...summary, next: config().allowStart ? 'Ask the person whether the plate is empty, then call start_print.' : 'Tell the person the file is on the printer and that they can press print there.' };
		},
	},
	{
		name: 'start_print',
		title: 'Start a print',
		description:
			'Use this when the person says to start printing. It starts a file that send_print_file put on the printer. Refused unless the owner of this server allowed it. Ask the person first, every time: is the plate empty, is the right material loaded, and may it start?',
		inputSchema: {
			name: z.string().min(1).max(120).describe('The name send_print_file returned.'),
			plate_is_empty: z.boolean().describe('True only when the person just told you that the plate is empty and the print may start.'),
		},
		annotations: act(false, true),
		handler: async ({ name, plate_is_empty: empty }) => {
			if (!config().allowStart) return NEEDS_OWNER;
			if (!empty) throw new PrinterError('plate', 'Ask the person to empty the plate first. Printing onto an old print can damage the printer.');
			const printer = await connect();
			if (sent.get(name) !== printer.address) throw new PrinterError('not_sent', 'Send the file with send_print_file first. Only a file that was checked here can be started.');
			const { state, message } = await readStatus(printer);
			if (state !== 'idle' && state !== 'finished') throw new PrinterError('not_ready', message || `The printer is ${state}. Wait until it is free.`);
			await start(printer, name);
			return { ok: true, started: true, name, next: 'Ask the person to watch the first layer. Use printer_status to follow the print.' };
		},
	},
	{
		name: 'pause_print',
		title: 'Pause the print',
		description: 'Use this when the person wants a break in the print or something looks wrong. It pauses the running print. The person, or resume_print when it is allowed, can carry on later.',
		inputSchema: {},
		annotations: act(false, false),
		handler: () => change('pause', ['printing']),
	},
	{
		name: 'resume_print',
		title: 'Carry on with a paused print',
		description: 'Use this when the person says to carry on with a paused print. Refused unless the owner of this server allowed starting prints. Ask the person first: a printer may have paused because something is wrong.',
		inputSchema: {},
		annotations: act(false, true),
		handler: () => (config().allowStart ? change('resume', ['paused']) : NEEDS_OWNER),
	},
	{
		name: 'cancel_print',
		title: 'Stop the print',
		description: 'Use this when the person wants to stop the print for good, or something is going wrong right now. The part cannot be finished afterwards, so ask first unless it is urgent.',
		inputSchema: {},
		annotations: act(false, true),
		handler: () => change('cancel', ['printing', 'paused', 'busy']),
	},
];
