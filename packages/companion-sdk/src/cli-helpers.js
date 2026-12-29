// Small pieces of the command line tool that are tested on their own.

import { spawn } from 'node:child_process';

const TEXT_OPTIONS = new Set([
	'token', 'api', 'body', 'from', 'id', 'app', 'url', 'priority', 'since', 'limit', 'min',
	'host', 'user', 'pass', 'port', 'folder', 'interval', 'lane',
]);
const SWITCHES = new Set(['say', 'json', 'redact', 'help']);

/**
 * `--name value`, `--name=value`, and `--` to end the options. An unknown or
 * incomplete option throws: ignoring a mistyped --redact would send more than
 * the person agreed to.
 */
export function parseArgs(argv) {
	const args = { _: [] };
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === '--') {
			args._.push(...argv.slice(i + 1));
			break;
		}
		// Text such as "-5 degrees" is a title, but -h is a mistyped option.
		if (/^-[a-z]+$/i.test(arg)) throw new Error(`Unknown option: ${arg}. Options start with --`);
		if (!arg.startsWith('--')) {
			args._.push(arg);
			continue;
		}
		const equals = arg.indexOf('=');
		const name = arg.slice(2, equals === -1 ? undefined : equals);
		if (SWITCHES.has(name)) {
			if (equals !== -1) throw new Error(`--${name} takes no value`);
			args[name] = true;
		} else if (TEXT_OPTIONS.has(name)) {
			if (equals !== -1) args[name] = arg.slice(equals + 1);
			else {
				const next = argv[i + 1];
				if (next === undefined || next.startsWith('--')) throw new Error(`--${name} needs a value`);
				args[name] = next;
				i += 1;
			}
		} else throw new Error(`Unknown option: --${name}`);
	}
	return args;
}

/** A numeric option, or the fallback when it was not given. */
export function numberOption(args, name, fallback) {
	if (args[name] === undefined) return fallback;
	const value = args[name].trim() === '' ? NaN : Number(args[name]);
	if (!Number.isFinite(value)) throw new Error(`--${name} must be a number`);
	return value;
}

/** Other people write this text, so it must not carry terminal control codes. */
export function printable(text) {
	return String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g, ' ');
}

const MAX_WAITING_LINES = 20;

/**
 * Returns a function that speaks a line on macOS; on other platforms it does
 * nothing and returns false. Lines are spoken one after another, and in a long
 * backlog the oldest waiting ones are dropped. The text goes through standard
 * input because `say` would read a message starting with "-" as an option.
 */
export function createMacSpeaker({ platform = process.platform, run = spawn } = {}) {
	const waiting = [];
	let speaking = false;

	function next() {
		if (speaking || !waiting.length) return;
		speaking = true;
		const child = run('say', [], {
			stdio: ['pipe', 'ignore', 'ignore'],
			// Not the whole environment: it can hold the bridge token.
			env: { PATH: process.env.PATH, HOME: process.env.HOME },
		});
		let ended = false;
		// A failed start can emit `error` alone or `error` and then `close`.
		const finish = () => {
			if (ended) return;
			ended = true;
			speaking = false;
			next();
		};
		child.on('error', finish);
		child.on('close', finish);
		child.stdin.on('error', () => {});
		child.stdin.end(waiting.shift());
	}

	return (text) => {
		if (platform !== 'darwin') return false;
		waiting.push(printable(text));
		if (waiting.length > MAX_WAITING_LINES) waiting.shift();
		next();
		return true;
	};
}
