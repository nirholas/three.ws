// When the creator's scan preview should draw. A still preview of a scan with
// tens of thousands of splats does not need sixty full redraws a second while
// the person reads the orientation or crop controls: that is battery on a
// phone and, in software GL, a GPU process that never goes idle. So the
// preview draws every frame while something changes (a camera move, damping
// settling, a rebuilt crop, a resize), for `activeMs` after the last change,
// and for at least `minFrames` frames after it. Then it draws once more at
// each `trailingMs` offset. Then it stops until the next change.
//
// Spark sorts splats in a worker and shows the result on a later draw, and a
// new mesh needs a few draws before its splats appear. On a fast GPU the time
// window covers that many times over. On a slow one (software GL, an old
// phone) each frame can take seconds, so a time window alone could end after
// one or two draws with the splats not yet on screen; the frame floor makes
// sure the sort gets its draws however long each one takes.

/**
 * @param {{ activeMs?: number, minFrames?: number, trailingMs?: number[] }} [options]
 * @returns {{ invalidate(now: number): void, shouldDraw(now: number): boolean }}
 */
export function createDrawScheduler({ activeMs = 1500, minFrames = 24, trailingMs = [500, 1500, 3000] } = {}) {
	let lastChange = null;
	let framesSince = 0;
	let trailing = trailingMs.length;
	return {
		invalidate(now) {
			lastChange = now;
			framesSince = 0;
			trailing = 0;
		},
		shouldDraw(now) {
			if (lastChange === null) return false;
			const since = now - lastChange;
			if (since < activeMs || framesSince < minFrames) {
				framesSince++;
				return true;
			}
			let due = false;
			while (trailing < trailingMs.length && since >= activeMs + trailingMs[trailing]) {
				trailing++;
				due = true;
			}
			return due;
		},
	};
}
