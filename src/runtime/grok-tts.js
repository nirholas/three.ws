// Grok text to speech lane for <agent-3d voice-provider="grok">: speech from
// POST /api/tts/grok with xAI's per-character timings, the mouth driven from
// those timings on the audio clock (src/voice/timed-visemes.js), so lip sync is
// exact instead of estimated from loudness or reading speed.
//
// When the server has no Grok voice (503, or 404 on a server that predates the
// lane) the lane falls back to the browser's own voice for the rest of the
// session; any other failure falls back for that one line. Either way `lane`
// says what is speaking and `onLane` reports each change, so the surface can
// tell the visitor which voice they hear.

import {
	requestGrokSpeech,
	timelineForClip,
	playTimedSpeech,
} from '../voice/timed-visemes.js';
import { AvatarMouthTarget } from '../voice/avatar-morph-target.js';
import { ACTION_TYPES } from '../agent-protocol.js';

export class GrokTTS {
	/**
	 * @param {{ voiceId?: string, lang?: string, rate?: number, apiOrigin?: string,
	 *   credentials?: RequestCredentials, fallback: { speak: Function, cancel: Function, speaking: boolean } }} cfg
	 */
	constructor({ voiceId, lang, rate = 1, apiOrigin = '', credentials = 'same-origin', fallback } = {}) {
		this.voiceId = voiceId && voiceId !== 'default' ? voiceId : undefined;
		this.lang = lang;
		this.rate = rate;
		this.endpoint = `${apiOrigin}/api/tts/grok`;
		this.credentials = credentials;
		this.fallback = fallback;
		/** 'grok' while the exact lane serves, 'browser' after a fallback. */
		this.lane = 'grok';
		/** Whether the last Grok line had real per-character timings. */
		this.exact = null;
		this.onStart = null;
		this.onEnd = null;
		this.onLane = null;
		this._unavailable = false;
		this._speaking = false;
		this._abort = null;
		this._ctx = null;
		this._mouth = null;
		this._mouthRoot = null;
		// The browser voice runs its own text lip sync; the host's start and end
		// hooks (caption bubble, lip-sync release) still fire through this lane.
		if (fallback) {
			fallback.onStart = () => this.onStart?.();
			fallback.onEnd = () => this.onEnd?.();
		}
	}

	/** No analyser: the mouth follows the timings, not the waveform. */
	get analyserNode() {
		return null;
	}

	get speaking() {
		return this._speaking || Boolean(this.fallback?.speaking);
	}

	_setLane(lane, reason) {
		const changed = lane !== this.lane;
		this.lane = lane;
		if (changed || reason) this.onLane?.({ lane, exact: lane === 'grok' ? this.exact : null, reason: reason || null });
	}

	_mouthFor(scene) {
		if (!scene) return null;
		if (this._mouthRoot !== scene) {
			this._mouth = new AvatarMouthTarget();
			this._mouth.attach(scene);
			this._mouthRoot = scene;
		}
		return this._mouth;
	}

	async _speakFallback(text, opts, reason) {
		this._setLane('browser', reason);
		return this.fallback?.speak(text, opts);
	}

	async speak(text, { onStart, onEnd, scene } = {}) {
		if (this._unavailable) return this._speakFallback(text, { onStart, onEnd, scene });
		this.cancel();
		const abort = new AbortController();
		this._abort = abort;

		let clip;
		try {
			clip = await requestGrokSpeech({
				text,
				voice: this.voiceId,
				language: this.lang,
				speed: this.rate !== 1 ? Math.min(1.5, Math.max(0.7, this.rate)) : undefined,
				signal: abort.signal,
				endpoint: this.endpoint,
				credentials: this.credentials,
			});
		} catch (err) {
			if (err?.name === 'AbortError') return;
			if (err?.code === 'grok_tts_unavailable') {
				this._unavailable = true;
				return this._speakFallback(text, { onStart, onEnd, scene }, 'The Grok voice is not available on this server');
			}
			return this._speakFallback(text, { onStart, onEnd, scene }, `The Grok voice failed: ${err?.message || 'unknown error'}`);
		}

		const { timeline, exact } = timelineForClip({ text, timing: clip.timing, duration: clip.duration });
		this.exact = exact;
		this._setLane('grok', exact ? null : 'Grok answered without timings; the mouth follows an estimate');
		const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
		this._ctx ||= new AC();
		try {
			await playTimedSpeech({
				ctx: this._ctx,
				audioBytes: clip.audioBytes,
				timeline,
				mouth: this._mouthFor(scene),
				signal: abort.signal,
				onStart: () => {
					this._speaking = true;
					this.onStart?.();
					onStart?.();
				},
			});
		} catch (err) {
			if (err?.name !== 'AbortError') {
				this._speaking = false;
				return this._speakFallback(text, { onStart, onEnd, scene }, `Grok audio could not play: ${err?.message || 'decode failed'}`);
			}
		} finally {
			if (this._abort === abort) this._abort = null;
		}
		if (this._speaking) {
			this._speaking = false;
			this.onEnd?.();
			onEnd?.();
		}
	}

	cancel(protocol) {
		const was = this.speaking;
		this._abort?.abort();
		this._abort = null;
		this.fallback?.cancel();
		if (this._speaking) {
			this._speaking = false;
			this.onEnd?.();
		}
		if (was && protocol) protocol.emit({ type: ACTION_TYPES.INTERRUPTED, payload: {} });
	}
}
