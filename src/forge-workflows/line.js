// A Generate step's place in line for the image step.
//
// When the shared text-to-image step is saturated, /api/forge answers a text
// request with a place in line (429 forge_queued) rather than a job. That is
// not a refusal: the server holds the place as long as the page checks in, and
// the generation starts the moment it is this person's turn. The main Forge
// page keeps the place with src/forge-line-wait.js; this is the same contract
// for a workflow step, so the card shows the position and the server's own wait
// instead of "busy", and the step resubmits on its turn.
//
// Pure: the network calls and the clock are passed in, which keeps it testable.

import { StepError } from './runner.js';
import { lineAnswerFrom, waitInLine, waitText } from '../forge-line-wait.js';

// A place lapses only when check-ins stop reaching the server. Rejoining a few
// times covers a patchy connection; past that, say so instead of looping.
const MAX_LAPSES = 3;

function placeLabel({ position, etaSeconds }) {
	const who = position <= 1 ? "You're next in line" : `You're number ${position} in line`;
	return `${who}. Starts in ${etaSeconds > 0 ? waitText(etaSeconds) : 'a moment'}.`;
}

/**
 * Submit, and while the answer is a place in line, keep it and resubmit on
 * this step's turn. Every other answer (a job, a full line, any refusal) is
 * returned unchanged for the caller to handle.
 * @param {object} o
 * @param {() => Promise<{res:{status:number}, data:object}>} o.submit
 * @param {(signal:AbortSignal) => Promise<{body?:object, retryAfter?:number}>} o.checkIn
 * @param {() => void} o.leave gives the place up (the run was cancelled)
 * @param {(ms:number, signal:AbortSignal) => Promise<void>} o.sleep resolves early on abort
 * @param {(p:{label:string, pct:null}) => void} o.progress
 * @param {AbortSignal} o.signal
 */
export async function submitHoldingPlace({ submit, checkIn, leave, sleep, progress, signal }) {
	let lapses = 0;
	for (;;) {
		const answer = await submit();
		const line = lineAnswerFrom(answer.res.status, answer.data);
		if (!line || line.kind !== 'queued') return answer;

		progress({ label: placeLabel(line), pct: null });
		const outcome = await waitInLine({
			first: line,
			checkIn,
			sleep,
			signal,
			onState: (state) =>
				progress({
					label: state.trouble ? `Lost touch with Forge. Your place is still held; checking again in ${state.retryInSeconds}s.` : placeLabel(state),
					pct: null,
				}),
		});
		if (outcome === 'left' || signal.aborted) {
			leave();
			throw new DOMException('Cancelled', 'AbortError');
		}
		if (outcome === 'lapsed') {
			lapses += 1;
			if (lapses > MAX_LAPSES) {
				throw new StepError('Your place in line lapsed because this page could not check in with Forge. Check your connection, then retry this step.', {
					code: 'line_lapsed',
				});
			}
		}
	}
}
