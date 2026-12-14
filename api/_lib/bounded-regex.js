// Run a regular expression someone else wrote against request input without
// letting it stall the process. JavaScript regexes backtrack, so a pattern such
// as ^(a+)+$ takes exponential time on a short crafted string, and nothing in
// the language can cancel it. node:vm can: a script run with `timeout` is
// interrupted mid-match. One shared context keeps each check well under a
// millisecond; only the RegExp and the text cross into it, and both are
// cleared afterwards.

import vm from 'node:vm';

export const MAX_PATTERN_LENGTH = 512;
const DEFAULT_TIMEOUT_MS = 50;

const context = vm.createContext(Object.create(null));
const script = new vm.Script('__re.test(__text)');

/**
 * @param {string} pattern  source of a RegExp (compiled with the `u` flag)
 * @param {string} text
 * @returns {boolean|null} whether `text` matches, or null when the pattern is
 *   invalid, longer than MAX_PATTERN_LENGTH, or did not finish in time
 */
export function testPatternBounded(pattern, text, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
	if (typeof pattern !== 'string' || pattern.length > MAX_PATTERN_LENGTH) return null;
	let re;
	try {
		re = new RegExp(pattern, 'u');
	} catch {
		return null;
	}
	context.__re = re;
	context.__text = String(text);
	try {
		return script.runInContext(context, { timeout: timeoutMs }) === true;
	} catch {
		return null;
	} finally {
		context.__re = null;
		context.__text = null;
	}
}
