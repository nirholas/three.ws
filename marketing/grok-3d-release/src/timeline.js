// The one timeline. The composition reads it for picture, audio.mjs for sound and
// render.mjs for duration, so a cue can never drift from its frame. Times are seconds.

export const FPS = 30;
export const DURATION = 24;

// The prompt from the real Prompt to 3D Animation run shown in shot 2.
export const TYPED = { text: 'a zombie walk', start: 0.25, perChar: 0.07 };

export const BEATS = {
	filmsIt: 1.45,
	animIn: 2.9,
	animSettle: 3.9,
	animOut: 6.9,
	motionIn: 7.1,
	motionOut: 12.6,
	// Second of the source clip shown when the motion shot opens; the 3D clip uses the same second.
	motionClipOffset: 0.25,
	toolkitIn: 12.8,
	toolkitSettle: 13.8,
	toolkitOut: 16.6,
	hubIn: 16.8,
	hubSettle: 17.8,
	hubOut: 20.3,
	close: 20.5,
	finalHit: 21.3,
};

export function typedTimes() {
	return [...TYPED.text].map((_, i) => TYPED.start + i * TYPED.perChar);
}
