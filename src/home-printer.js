// Talk to a printer on the person's own network, from their browser.
//
// Two kinds of printer software answer a web page: Klipper with Moonraker (what
// Mainsail and Fluidd run on) and OctoPrint. The request goes from the browser to
// the printer; three.ws never sees the address, the key or the file it carries.
//
// An https page may only call a plain http address at home in a browser that has
// the Local Network Access permission (Chrome and Edge, 142 and newer). Elsewhere
// the person downloads the file instead.

const STORE_KEY = 'threews_home_printer';
const TIMEOUT_MS = 8_000;
const UPLOAD_TIMEOUT_MS = 180_000;

export const PRINTER_KINDS = Object.freeze({
	klipper: { name: 'Klipper (Mainsail or Fluidd)', needsKey: false },
	octoprint: { name: 'OctoPrint', needsKey: true },
});

/** `code` says what the person has to do; `message` says it in words. */
export class PrinterError extends Error {
	constructor(code, message) {
		super(message);
		this.code = code;
	}
}

const HOME_HOST = /^(?:localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|[a-z0-9-]+|(?:[a-z0-9-]+\.)+(?:local|lan|home|internal|home\.arpa))$/i;

/**
 * What the person types to open their printer's page, as a base URL. Plain http
 * is accepted at home only, so a key is never sent in the clear over the internet.
 */
export function printerAddress(text) {
	const typed = String(text || '').trim();
	const url = URL.parse?.(/^https?:\/\//i.test(typed) ? typed : `http://${typed}`) ?? null;
	if (!typed || /^(?!https?:)[a-z]+:\/\//i.test(typed) || !url || url.username || url.password) {
		throw new PrinterError('typed', 'Type the address you use to open your printer, like 192.168.1.50.');
	}
	if (url.protocol === 'http:' && !HOME_HOST.test(url.hostname)) {
		throw new PrinterError('typed', 'That is not an address on your home network. For a printer you reach over the internet, use its https address.');
	}
	return url.origin;
}

export function savedPrinter() {
	try {
		const p = JSON.parse(localStorage.getItem(STORE_KEY));
		return p && PRINTER_KINDS[p.kind] && printerAddress(p.address) === p.address ? p : null;
	} catch {
		return null;
	}
}

export function savePrinter(printer) {
	try {
		if (printer) localStorage.setItem(STORE_KEY, JSON.stringify(printer));
		else localStorage.removeItem(STORE_KEY);
	} catch {
		/* storage blocked: it lasts for this visit */
	}
}

/** 'granted' | 'prompt' | 'denied', or null when this browser has no such permission. */
async function networkPermission() {
	for (const name of ['local-network', 'local-network-access']) {
		try {
			return (await navigator.permissions.query({ name })).state;
		} catch {
			/* not a permission this browser knows */
		}
	}
	return null;
}

/** Whether this browser can reach a printer at all from this page. */
export async function canReachPrinters(address = 'http://') {
	return address.startsWith('https://') || location.protocol === 'http:' || (await networkPermission()) !== null;
}

function request(printer, path, { timeout = TIMEOUT_MS, headers, ...init } = {}) {
	const { hostname, protocol } = new URL(printer.address);
	// Chrome works this out itself for a number or a .local name, not for others.
	const isNamed = protocol === 'http:' && !/^[\d.]+$|\.local$|^localhost$/i.test(hostname);
	return fetch(printer.address + path, {
		...init,
		headers: { ...headers, ...(printer.key ? { 'X-Api-Key': printer.key } : {}) },
		credentials: 'omit',
		signal: AbortSignal.timeout(timeout),
		...(isNamed ? { targetAddressSpace: 'local' } : {}),
	});
}

/** Why a request got nowhere. The browser only says "failed", so look closer. */
async function whyUnreachable(printer) {
	if (!(await canReachPrinters(printer.address))) {
		return new PrinterError('browser', 'This browser does not let a website reach a printer at home. Use Chrome or Edge, or download the file.');
	}
	const permission = printer.address.startsWith('http://') ? await networkPermission() : null;
	if (permission === 'prompt') {
		return new PrinterError('denied', 'Your browser has to ask you first. Try again, and choose Allow when it asks about devices on your network.');
	}
	if (permission === 'denied') {
		return new PrinterError('denied', 'Your browser is blocking access to your home network. Allow "Local network access" for three.ws in the site settings, next to the address bar.');
	}
	// A request whose answer we may not read still shows whether something is there.
	const answers = await request({ ...printer, key: null }, '/', { mode: 'no-cors' }).then(() => true, () => false);
	return answers
		? new PrinterError('cors', 'Your printer answered, but it is not set up to accept files from three.ws yet.')
		: new PrinterError('offline', 'Nothing answered at that address. Check that the printer is on, and that this device is on the same network.');
}

async function ask(printer, path, options) {
	let res;
	try {
		res = await request(printer, path, options);
	} catch {
		throw await whyUnreachable(printer);
	}
	if (res.status === 401 || res.status === 403) {
		throw new PrinterError('key', printer.key ? 'Your printer did not accept that API key.' : 'Your printer asks for an API key.');
	}
	return { res, body: await res.json().catch(() => null) };
}

const notReady = (why) => new PrinterError('not_ready', why);
const notAPrinter = (kind) => new PrinterError('address', `That address does not answer like ${PRINTER_KINDS[kind].name}. Check the address and the type.`);

/**
 * Is it there, is it free, and how big is it? `bed` is [x, y, z] in millimetres,
 * or null when the printer does not say.
 */
export async function checkPrinter(printer) {
	if (printer.kind === 'octoprint') {
		const { res, body } = await ask(printer, '/api/printer?exclude=temperature,sd');
		if (res.status === 409) throw notReady('OctoPrint is running, but it is not connected to the printer.');
		const flags = body?.state?.flags;
		if (!res.ok || !flags) throw notAPrinter('octoprint');
		if (flags.printing || flags.paused || flags.pausing || flags.cancelling) throw notReady('The printer is busy with another print.');
		if (!flags.ready && !flags.operational) throw notReady('The printer is not ready. Check it in OctoPrint.');
		const { body: list } = await ask(printer, '/api/printerprofiles');
		const profile = Object.values(list?.profiles || {}).find((p) => p.current);
		const v = profile?.volume;
		return { bed: v ? [v.width, v.depth, v.height] : null };
	}
	const { res, body } = await ask(printer, '/printer/objects/query?webhooks&print_stats=state&toolhead=axis_maximum');
	const status = body?.result?.status;
	if (!status) {
		if (res.status === 503 || body?.error) throw notReady('Klipper is not ready. Check the printer in Mainsail or Fluidd.');
		throw notAPrinter('klipper');
	}
	if (status.webhooks && status.webhooks.state !== 'ready') throw notReady('Klipper is not ready. Check the printer in Mainsail or Fluidd.');
	if (['printing', 'paused'].includes(status.print_stats?.state)) throw notReady('The printer is busy with another print.');
	const { axis_maximum: hi } = status.toolhead || {};
	return { bed: Array.isArray(hi) ? hi.slice(0, 3) : null };
}

/** The file is made for one printer. A smaller one would drive into its own frame. */
export function bedMismatch(actual, expected) {
	if (!actual) return false;
	// Makers round and Klipper adds or trims a few millimetres of travel.
	return expected.some((mm, i) => Number(actual[i]) < mm * 0.94);
}

/**
 * Put the file on the printer and, with `start`, print it.
 * @returns {Promise<{ started: boolean }>}
 */
export async function sendToPrinter(printer, { file, name, start }) {
	const form = new FormData();
	form.append('file', file, name);
	const octo = printer.kind === 'octoprint';
	if (!octo) form.append('root', 'gcodes');
	if (start) form.append('print', 'true');
	const { res, body } = await ask(printer, octo ? '/api/files/local' : '/server/files/upload', { method: 'POST', body: form, timeout: UPLOAD_TIMEOUT_MS });
	if (res.status === 409) throw notReady('The printer is busy with a file of the same name.');
	if (!res.ok) throw new PrinterError('refused', `The printer did not take the file (${res.status}). Check its own page for the reason.`);
	return { started: Boolean(start && (octo ? (body?.effectivePrint ?? true) : body?.print_started)) };
}
