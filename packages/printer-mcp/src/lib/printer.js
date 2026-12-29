// One small client for the three kinds of printer software that answer on a home
// network: Klipper (through Moonraker), OctoPrint and PrusaLink. The request goes
// from this computer straight to the printer and nowhere else.

const TIMEOUT_MS = 10_000;
const UPLOAD_TIMEOUT_MS = 300_000;

export const SOFTWARE = Object.freeze({ klipper: 'Klipper', octoprint: 'OctoPrint', prusalink: 'PrusaLink' });

/** `code` is for the program, `message` tells the person what to do. */
export class PrinterError extends Error {
	constructor(code, message) {
		super(message);
		this.code = code;
	}
}

const HOME_HOST = /^(?:localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|\[.*\]|[a-z0-9-]+|(?:[a-z0-9-]+\.)+(?:local|lan|home|internal|home\.arpa))$/i;
export const isHomeHost = (hostname) => HOME_HOST.test(hostname);

/** The printer's base URL. Plain http is accepted at home only, so a key never crosses the internet in the clear. */
export function printerAddress(text) {
	const typed = String(text || '').trim();
	if (!typed) throw new PrinterError('no_printer', 'No printer is set up. Set PRINTER_URL to the address you use to open your printer, like http://192.168.1.50, and restart this server.');
	const url = URL.parse(/^[a-z]+:\/\//i.test(typed) ? typed : `http://${typed}`);
	if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
		throw new PrinterError('address', 'PRINTER_URL is not an address this server can use. It should look like http://192.168.1.50.');
	}
	if (url.protocol === 'http:' && !isHomeHost(url.hostname)) {
		throw new PrinterError('address', 'PRINTER_URL is not on your home network. For a printer you reach over the internet, use its https address.');
	}
	return url.origin;
}

/** What the person who started this server set. Read on every call, so tests and restarts see the same thing. */
export function config(env = process.env) {
	return {
		url: env.PRINTER_URL || '',
		key: env.PRINTER_API_KEY || '',
		allowStart: /^(1|true|yes)$/i.test(env.PRINTER_ALLOW_START || ''),
	};
}

async function call(printer, path, { timeout = TIMEOUT_MS, headers, ...init } = {}) {
	let res;
	try {
		res = await fetch(printer.address + path, {
			...init,
			headers: { ...headers, ...(printer.key ? { 'X-Api-Key': printer.key } : {}) },
			redirect: 'manual',
			signal: AbortSignal.timeout(timeout),
		});
	} catch (err) {
		throw err?.name === 'TimeoutError'
			? new PrinterError('offline', 'The printer did not answer in time. Check that it is on.')
			: new PrinterError('offline', 'Nothing answered at the printer\'s address. Check that it is on and on the same network as this computer.');
	}
	const text = await res.text().catch(() => '');
	let body = null;
	try {
		body = text ? JSON.parse(text) : null;
	} catch {
		/* not JSON: the status says enough */
	}
	return { status: res.status, ok: res.ok, body };
}

async function ask(printer, path, options) {
	const answer = await call(printer, path, options);
	if (answer.status === 401 || answer.status === 403) {
		throw new PrinterError('key', printer.key ? 'The printer did not accept PRINTER_API_KEY.' : 'The printer asks for a key. Set PRINTER_API_KEY and restart this server.');
	}
	return answer;
}

/** Work out which software is at the address, so nobody has to know its name. */
export async function connect({ url, key } = config()) {
	const printer = { address: printerAddress(url), key };
	// Moonraker also answers OctoPrint's version question, so it goes first.
	const moonraker = await call(printer, '/server/info');
	if (moonraker.body?.result?.klippy_state) return { ...printer, kind: 'klipper' };
	const version = await call(printer, '/api/version');
	const text = String(version.body?.text || '');
	if (/^OctoPrint/i.test(text)) return { ...printer, kind: 'octoprint' };
	if (/PrusaLink/i.test(text) || version.body?.capabilities?.['upload-by-put']) return { ...printer, kind: 'prusalink' };
	if ([401, 403].includes(version.status) || moonraker.status === 401) {
		throw new PrinterError('key', key ? 'The printer did not accept PRINTER_API_KEY.' : 'The printer asks for a key. Set PRINTER_API_KEY and restart this server.');
	}
	throw new PrinterError('address', 'Something answered at PRINTER_URL, but it is not Klipper (Moonraker), OctoPrint or PrusaLink.');
}

const round = (n, d = 0) => (Number.isFinite(n) ? Number(n.toFixed(d)) : null);
const heat = (now, target) => (Number.isFinite(now) ? { now_c: round(now), target_c: round(target) } : null);
const minutes = (seconds) => (Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds / 60) : null);

const READERS = {
	async klipper(printer) {
		const { body } = await ask(
			printer,
			'/printer/objects/query?webhooks&print_stats&virtual_sdcard&extruder=temperature,target&heater_bed=temperature,target&toolhead=axis_minimum,axis_maximum',
		);
		const s = body?.result?.status;
		if (!s) return { state: 'error', message: 'Klipper is not ready. Check the printer in Mainsail or Fluidd.' };
		if (s.webhooks && s.webhooks.state !== 'ready') return { state: 'error', message: String(s.webhooks.state_message || 'Klipper is not ready.').slice(0, 300) };
		const job = s.print_stats || {};
		const state = { printing: 'printing', paused: 'paused', complete: 'finished', error: 'error' }[job.state] || 'idle';
		const active = state === 'printing' || state === 'paused';
		const done = s.virtual_sdcard?.progress;
		const { axis_minimum: lo, axis_maximum: hi } = s.toolhead || {};
		return {
			state,
			message: state === 'error' ? String(job.message || '').slice(0, 300) || null : null,
			nozzle: heat(s.extruder?.temperature, s.extruder?.target),
			bed: heat(s.heater_bed?.temperature, s.heater_bed?.target),
			file: active ? job.filename || null : null,
			progress_percent: active ? round(done * 100) : null,
			minutes_left: active && done > 0.01 ? minutes(job.print_duration / done - job.print_duration) : null,
			area: Array.isArray(lo) && Array.isArray(hi) ? { min: lo.slice(0, 2), max: hi.slice(0, 3) } : null,
		};
	},

	async octoprint(printer) {
		const [now, job, profiles] = await Promise.all([ask(printer, '/api/printer?exclude=sd'), ask(printer, '/api/job'), ask(printer, '/api/printerprofiles')]);
		const profile = Object.values(profiles.body?.profiles || {}).find((p) => p.current);
		const v = profile?.volume;
		const middle = v?.origin === 'center';
		const area = v ? { min: middle ? [-v.width / 2, -v.depth / 2] : [0, 0], max: [...(middle ? [v.width / 2, v.depth / 2] : [v.width, v.depth]), v.height] } : null;
		if (now.status === 409) return { state: 'offline', message: 'OctoPrint is running, but it is not connected to the printer.', area };
		const flags = now.body?.state?.flags || {};
		const state = flags.error || flags.closedOrError ? 'error'
			: flags.pausing || flags.resuming || flags.cancelling || flags.finishing ? 'busy'
			: flags.paused ? 'paused'
			: flags.printing ? 'printing'
			: flags.operational ? 'idle' : 'busy';
		const active = state === 'printing' || state === 'paused';
		const t = now.body?.temperature || {};
		return {
			state,
			message: state === 'error' || state === 'busy' ? String(now.body?.state?.text || '').slice(0, 300) || null : null,
			nozzle: heat(t.tool0?.actual, t.tool0?.target),
			bed: heat(t.bed?.actual, t.bed?.target),
			file: active ? job.body?.job?.file?.name || null : null,
			progress_percent: active ? round(job.body?.progress?.completion ?? NaN) : null,
			minutes_left: active ? minutes(job.body?.progress?.printTimeLeft ?? NaN) : null,
			area,
		};
	},

	async prusalink(printer) {
		const { body } = await ask(printer, '/api/v1/status');
		const p = body?.printer;
		if (!p) return { state: 'error', message: 'PrusaLink did not say how the printer is.' };
		const state = { IDLE: 'idle', READY: 'idle', PRINTING: 'printing', PAUSED: 'paused', FINISHED: 'finished', STOPPED: 'finished', BUSY: 'busy', ATTENTION: 'busy', ERROR: 'error' }[p.state] || 'busy';
		const active = state === 'printing' || state === 'paused';
		const job = body.job?.id != null ? (await ask(printer, '/api/v1/job')).body : null;
		return {
			state,
			message: ['ATTENTION', 'ERROR'].includes(p.state) ? 'The printer needs someone to look at its screen.' : null,
			nozzle: heat(p.temp_nozzle, p.target_nozzle),
			bed: heat(p.temp_bed, p.target_bed),
			file: job?.file ? job.file.display_name || job.file.name : null,
			progress_percent: active ? round(body.job?.progress ?? NaN) : null,
			minutes_left: active ? minutes(body.job?.time_remaining ?? NaN) : null,
			// PrusaLink does not say how big the bed is.
			area: null,
			job: job?.id ?? null,
		};
	},
};

/** @returns {Promise<{state:'idle'|'printing'|'paused'|'finished'|'busy'|'offline'|'error', area: null|{min:number[],max:number[]}}>} */
export const readStatus = (printer) => READERS[printer.kind](printer);

async function prusaStorage(printer) {
	const { body } = await ask(printer, '/api/v1/storage');
	const found = (body?.storage_list || []).find((s) => s.available && !s.read_only);
	if (!found) throw new PrinterError('storage', 'The printer has nowhere to put the file. Put a USB stick in it and try again.');
	return `/${String(found.path).replace(/^\/|\/$/g, '')}`;
}

const refused = (what, status) => new PrinterError('refused', `The printer did not ${what} (${status}). Look at its own page or screen for the reason.`);

/** Put the file on the printer. It never starts anything. */
export async function upload(printer, { bytes, name }) {
	let answer;
	if (printer.kind === 'prusalink') {
		const where = await prusaStorage(printer);
		answer = await ask(printer, `/api/v1/files${where}/${encodeURIComponent(name)}`, {
			method: 'PUT',
			body: bytes,
			headers: { 'Content-Type': 'text/x.gcode', 'Print-After-Upload': '?0', Overwrite: '?1' },
			timeout: UPLOAD_TIMEOUT_MS,
		});
	} else {
		const form = new FormData();
		form.append('file', new Blob([bytes]), name);
		if (printer.kind === 'klipper') form.append('root', 'gcodes');
		answer = await ask(printer, printer.kind === 'klipper' ? '/server/files/upload' : '/api/files/local', { method: 'POST', body: form, timeout: UPLOAD_TIMEOUT_MS });
	}
	if (!answer.ok) throw refused('take the file', answer.status);
}

const json = (body) => ({ method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

export async function start(printer, name) {
	const file = encodeURIComponent(name);
	const { ok, status } =
		printer.kind === 'klipper' ? await ask(printer, `/printer/print/start?filename=${file}`, { method: 'POST' })
		: printer.kind === 'octoprint' ? await ask(printer, `/api/files/local/${file}`, json({ command: 'select', print: true }))
		: await ask(printer, `/api/v1/files${await prusaStorage(printer)}/${file}`, { method: 'POST' });
	if (!ok) throw refused('start the print', status);
}

/** @param {'pause'|'resume'|'cancel'} action */
export async function control(printer, action, job) {
	const { ok, status } =
		printer.kind === 'klipper' ? await ask(printer, `/printer/print/${action}`, { method: 'POST', timeout: 60_000 })
		: printer.kind === 'octoprint' ? await ask(printer, '/api/job', json(action === 'cancel' ? { command: 'cancel' } : { command: 'pause', action }))
		: action === 'cancel' ? await ask(printer, `/api/v1/job/${job}`, { method: 'DELETE' })
		: await ask(printer, `/api/v1/job/${job}/${action}`, { method: 'PUT' });
	if (!ok) throw refused(`${action} the print`, status);
}
