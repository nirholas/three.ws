// Wonder read-aloud: speaks the tour steps and quiz questions for children
// who are still learning to read.
//
// Some browsers' speech voices run on a remote server (Chrome's "Google ..."
// voices send the text to Google). Wonder promises that nothing a child does
// leaves the device, so only voices that report `localService === true` are
// ever used, and the Read to me button stays hidden when there is none.

/** The best on-device voice for `lang`, or null when there is none. */
export function pickLocalVoice(voices, lang = 'en') {
	const local = (voices || []).filter((v) => v && v.localService === true);
	const want = String(lang).toLowerCase();
	const base = want.split('-')[0];
	const score = (v) => {
		const l = String(v.lang || '').toLowerCase().replace('_', '-');
		if (l === want) return 3;
		if (l.split('-')[0] === base) return v.default ? 2.5 : 2;
		return 0;
	};
	let best = null;
	let bestScore = 0;
	for (const v of local) {
		const s = score(v);
		if (s > bestScore) {
			best = v;
			bestScore = s;
		}
	}
	return best;
}

/** The words to say for one quiz question. */
export function questionSpeech(question, choices) {
	const list = (choices || []).map((c) => String(c).trim()).filter(Boolean);
	if (!list.length) return String(question || '').trim();
	const options = list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')}, or ${list[list.length - 1]}`;
	return `${String(question || '').trim()} Is it: ${options}?`;
}

/**
 * A reader over the Web Speech API. `synth` and `Utterance` default to the
 * browser's; tests pass fakes. `onChange(available)` fires when an on-device
 * voice appears or disappears (voices load asynchronously in most browsers).
 */
export function createReader({ synth = globalThis.speechSynthesis, Utterance = globalThis.SpeechSynthesisUtterance, lang = 'en', onChange = () => {} } = {}) {
	let voice = null;
	const refresh = () => {
		const next = synth && Utterance ? pickLocalVoice(synth.getVoices?.() || [], lang) : null;
		const changed = Boolean(next) !== Boolean(voice);
		voice = next;
		if (changed) onChange(Boolean(voice));
	};
	refresh();
	synth?.addEventListener?.('voiceschanged', refresh);

	return {
		get available() {
			return Boolean(voice);
		},
		speak(text) {
			const words = String(text || '').replace(/\s+/g, ' ').trim();
			if (!voice || !words) return false;
			synth.cancel();
			const u = new Utterance(words);
			u.voice = voice;
			u.lang = voice.lang || lang;
			u.rate = 0.95;
			synth.speak(u);
			return true;
		},
		stop() {
			synth?.cancel?.();
		},
		dispose() {
			synth?.cancel?.();
			synth?.removeEventListener?.('voiceschanged', refresh);
		},
	};
}
