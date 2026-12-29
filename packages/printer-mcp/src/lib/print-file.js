// Get a print file and read it before a printer does. A G-code file moves and
// heats a real machine, so it is checked here: does it stay on this printer's
// bed, are its temperatures sane, and does it try to change the printer itself?

import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { basename } from 'node:path';

import { PrinterError, isHomeHost } from './printer.js';

export const MAX_BYTES = 300 * 1024 * 1024;
const MAX_NOZZLE_C = 350;
const MAX_BED_C = 130;
const EDGE_MM = 5; // purge lines run a little outside the printable area
const FILE_NAME = /\.(gcode|gco|g)$/i;
// Firmware updates, saved settings and self-tuning: never part of a print.
const CHANGES_PRINTER = /^(M997|M50[0-2]|M303|SAVE_CONFIG|FIRMWARE_RESTART|PID_CALIBRATE)\b/i;

const tooBig = () => new PrinterError('too_big', 'That file is over 300 MB, which is more than this server sends.');

async function download(link) {
	const url = URL.parse(link);
	if (!url || url.protocol !== 'https:' || isHomeHost(url.hostname)) throw new PrinterError('file', 'Give an https link to a .gcode file, or the path of one on this computer.');
	let res;
	try {
		res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
	} catch {
		throw new PrinterError('file', 'The file could not be downloaded.');
	}
	if (!res.ok || !res.url.startsWith('https:')) throw new PrinterError('file', `The file could not be downloaded (${res.status}).`);
	const parts = [];
	let size = 0;
	for await (const part of res.body) {
		size += part.length;
		if (size > MAX_BYTES) throw tooBig();
		parts.push(part);
	}
	return { bytes: Buffer.concat(parts), name: decodeURIComponent(basename(url.pathname)) };
}

async function readLocal(path) {
	let handle;
	try {
		handle = await open(path, 'r');
		const info = await handle.stat();
		if (!info.isFile()) throw new Error('not a file');
		if (info.size > MAX_BYTES) throw tooBig();
		return { bytes: await handle.readFile(), name: basename(path) };
	} catch (err) {
		throw err instanceof PrinterError ? err : new PrinterError('file', 'There is no file at that path that this server can read.');
	} finally {
		await handle?.close();
	}
}

/** @param {string} source an https link, or a path on this computer */
export async function loadPrintFile(source) {
	const link = /^[a-z]{2,}:\/\//i.test(source);
	if (!FILE_NAME.test(link ? URL.parse(source)?.pathname || '' : source)) {
		throw new PrinterError('file', 'That is not a .gcode file. Slice the model for this printer first.');
	}
	const { bytes, name } = await (link ? download(source) : readLocal(source));
	const clean = name.replace(FILE_NAME, '').normalize('NFKD').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'print';
	// The content is part of the name, so one file never replaces a different one.
	return { bytes, name: `${clean}-${createHash('sha256').update(bytes).digest('hex').slice(0, 8)}.gcode`, report: readPrintFile(bytes) };
}

/** Walk the file once and note where it prints, how hot it gets and what it was made for. */
export function readPrintFile(bytes) {
	const text = Buffer.from(bytes).toString('latin1');
	const pos = { X: 0, Y: 0, Z: 0, E: 0 };
	const min = [Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	let absolute = true;
	let absoluteE = true;
	let nozzle = 0;
	let bed = 0;
	let madeFor = null;
	const changes = new Set();

	for (let at = 0; at < text.length; ) {
		let end = text.indexOf('\n', at);
		if (end < 0) end = text.length;
		const raw = text.slice(at, end).trim();
		at = end + 1;
		if (raw[0] === ';') {
			madeFor ??= /^;\s*printer_model\s*=\s*(.{1,80})/.exec(raw)?.[1].trim() ?? null;
			continue;
		}
		const cut = raw.indexOf(';');
		const line = (cut < 0 ? raw : raw.slice(0, cut)).replace(/^N\d+\s*/i, '').trim();
		if (!line) continue;
		const word = /^[A-Za-z_]+\d*(?:\.\d+)?/.exec(line)?.[0].toUpperCase() || '';
		if (/^G0*[0-3]$/.test(word)) {
			const next = { ...pos };
			for (const [, axis, value] of line.slice(word.length).matchAll(/([XYZE])\s*(-?\d*\.?\d+)/gi)) {
				const a = axis.toUpperCase();
				next[a] = (a === 'E' ? absoluteE : absolute) ? Number(value) : pos[a] + Number(value);
			}
			if (next.E > pos.E && (next.X !== pos.X || next.Y !== pos.Y || /^G0*[23]$/.test(word))) {
				for (const p of [pos, next]) {
					min[0] = Math.min(min[0], p.X);
					min[1] = Math.min(min[1], p.Y);
					max[0] = Math.max(max[0], p.X);
					max[1] = Math.max(max[1], p.Y);
					max[2] = Math.max(max[2], p.Z);
				}
			}
			Object.assign(pos, next);
		} else if (word === 'G90') absolute = absoluteE = true;
		else if (word === 'G91') { absolute = false; absoluteE = false; }
		else if (word === 'M82') absoluteE = true;
		else if (word === 'M83') absoluteE = false;
		else if (word === 'G92') {
			for (const [, axis, value] of line.slice(3).matchAll(/([XYZE])\s*(-?\d*\.?\d+)/gi)) pos[axis.toUpperCase()] = Number(value);
		} else if (word === 'G28') {
			const some = /[XYZ]/i.test(line.slice(3));
			for (const a of ['X', 'Y', 'Z']) if (!some || line.toUpperCase().includes(a, 3)) pos[a] = 0;
		} else if (word === 'M104' || word === 'M109') nozzle = Math.max(nozzle, Number(/[SR]\s*(\d+)/i.exec(line.slice(4))?.[1] || 0));
		else if (word === 'M140' || word === 'M190') bed = Math.max(bed, Number(/[SR]\s*(\d+)/i.exec(line.slice(4))?.[1] || 0));
		else if (CHANGES_PRINTER.test(line)) changes.add(word);
		else if (/^[A-Z_]{4,}/i.test(line)) {
			// Klipper macros carry temperatures by name: EXTRUDER_TEMP=220 BED_TEMP=60.
			for (const [, key, value] of line.matchAll(/([A-Z_]+)\s*=\s*(\d+(?:\.\d+)?)/gi)) {
				if (/BED/i.test(key) && /TEMP/i.test(key)) bed = Math.max(bed, Number(value));
				else if (/TEMP|^TARGET$/i.test(key) && !/CHAMBER/i.test(key)) {
					if (/heater_bed/i.test(line)) bed = Math.max(bed, Number(value));
					else nozzle = Math.max(nozzle, Number(value));
				}
			}
		}
	}
	return { prints: Number.isFinite(min[0]), min, max, nozzle, bed, madeFor, changes: [...changes] };
}

/** Everything wrong with sending this file to this printer, in words. Empty means it may go. */
export function problems(report, area) {
	if (!report.prints) return ['This file does not print anything. It may be cut off, or not a G-code file.'];
	const out = [];
	if (area && (report.min.some((v, i) => v < area.min[i] - EDGE_MM) || report.max.some((v, i) => v > area.max[i] + (i < 2 ? EDGE_MM : 0)))) {
		const size = (hi, lo) => `${Math.round(hi)}${lo ? ` (from ${Math.round(lo)})` : ''}`;
		out.push(
			`This file prints outside this printer: it reaches ${size(report.max[0], report.min[0])} x ${size(report.max[1], report.min[1])} x ${Math.round(report.max[2])} mm, ` +
				`and the printer ends at ${area.max.map(Math.round).join(' x ')} mm. Slice the model again for this printer.`,
		);
	}
	if (report.nozzle > MAX_NOZZLE_C) out.push(`It heats the nozzle to ${report.nozzle} C, above the ${MAX_NOZZLE_C} C limit.`);
	if (report.bed > MAX_BED_C) out.push(`It heats the bed to ${report.bed} C, above the ${MAX_BED_C} C limit.`);
	if (report.changes.length) out.push(`It changes the printer's own settings (${report.changes.join(', ')}), which a print never needs.`);
	return out;
}
