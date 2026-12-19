// Record the world stage: the avatar's WebGL canvas plus the conversation's
// audio, meaning Grok's reply as the speakers get it mixed with the visitor's
// microphone, into one WebM the visitor downloads. This is how a launch clip of
// /voice/grok/world is captured in a single take.
//
// Video: each animation frame copies the WebGL canvas into a 2D canvas and
// draws a small three.ws watermark in the corner, and that canvas is the
// captured track (a WebGL canvas cannot be drawn on, and capturing it
// directly would lose the watermark).
// Audio: the reply's output node and the microphone stream are mixed into a
// MediaStreamDestination on the playback AudioContext. Nothing is routed to
// the speakers here, so the microphone never echoes.

const MIME_CANDIDATES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
const MAX_WIDTH = 1920;

/** The first WebM flavour this browser can record, or null when it cannot record at all. */
export function pickRecordingMime(MR = globalThis.MediaRecorder) {
	if (!MR) return null;
	if (typeof MR.isTypeSupported !== 'function') return 'video/webm';
	return MIME_CANDIDATES.find((m) => MR.isTypeSupported(m)) || null;
}

export class WorldRecorder {
	/**
	 * @param {object} o
	 * @param {HTMLCanvasElement} o.canvas         the WebGL canvas to record
	 * @param {AudioContext} [o.audioContext]      where the reply audio plays
	 * @param {AudioNode[]} [o.audioNodes]         reply audio taps (GrokRealtime.outputNode)
	 * @param {MediaStream[]} [o.audioStreams]     extra live audio (the microphone)
	 * @param {number} [o.durationMs]
	 * @param {string} [o.watermark]
	 * @param {(s: { elapsedMs: number, remainingMs: number }) => void} [o.onTick]
	 * @param {(g: CanvasRenderingContext2D, w: number, h: number) => void} [o.paintBackground]
	 *        paints what a page shows behind a transparent canvas (its sky), each frame
	 */
	constructor({ canvas, audioContext = null, audioNodes = [], audioStreams = [], durationMs = 30_000, watermark = 'three.ws', fps = 30, onTick = () => {}, paintBackground = null }) {
		this.paintBackground = paintBackground;
		this.canvas = canvas;
		this.audioContext = audioContext;
		this.audioNodes = audioNodes.filter(Boolean);
		this.audioStreams = audioStreams.filter(Boolean);
		this.durationMs = durationMs;
		this.watermark = watermark;
		this.fps = fps;
		this.onTick = onTick;
		this.recording = false;
		this._raf = 0;
		this._connected = [];
		this._sources = [];
	}

	/** Start recording. Resolves the finished WebM Blob when the duration ends or stop() is called. */
	start() {
		const mime = pickRecordingMime();
		if (!mime) return Promise.reject(new Error('This browser cannot record video. Try a current Chrome, Edge or Firefox.'));
		if (!this.canvas) return Promise.reject(new Error('The stage is not ready to record yet.'));
		const comp = document.createElement('canvas');
		const scale = Math.min(1, MAX_WIDTH / Math.max(1, this.canvas.width));
		comp.width = Math.max(2, Math.round(this.canvas.width * scale)) & ~1;
		comp.height = Math.max(2, Math.round(this.canvas.height * scale)) & ~1;
		const g = comp.getContext('2d');
		const tracks = [...comp.captureStream(this.fps).getVideoTracks()];
		if (this.audioContext && (this.audioNodes.length || this.audioStreams.length)) {
			const dest = this.audioContext.createMediaStreamDestination();
			for (const node of this.audioNodes) {
				node.connect(dest);
				this._connected.push([node, dest]);
			}
			for (const stream of this.audioStreams) {
				if (!stream.getAudioTracks().length) continue;
				const src = this.audioContext.createMediaStreamSource(stream);
				src.connect(dest);
				this._sources.push(src);
			}
			tracks.push(...dest.stream.getAudioTracks());
		}
		const stream = new MediaStream(tracks);
		const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
		const chunks = [];
		recorder.ondataavailable = (e) => e.data?.size && chunks.push(e.data);
		const started = performance.now();
		const draw = () => {
			this._raf = requestAnimationFrame(draw);
			if (this.paintBackground) this.paintBackground(g, comp.width, comp.height);
			else g.clearRect(0, 0, comp.width, comp.height);
			g.drawImage(this.canvas, 0, 0, comp.width, comp.height);
			drawWatermark(g, comp, this.watermark);
			const elapsedMs = performance.now() - started;
			this.onTick({ elapsedMs, remainingMs: Math.max(0, this.durationMs - elapsedMs) });
			if (elapsedMs >= this.durationMs) this.stop();
		};
		this._recorder = recorder;
		this._tracks = tracks;
		this.recording = true;
		const done = new Promise((resolve, reject) => {
			recorder.onstop = () => {
				this._release();
				resolve(new Blob(chunks, { type: mime.split(';')[0] }));
			};
			recorder.onerror = (e) => {
				this._release();
				reject(e?.error || new Error('Recording failed.'));
			};
		});
		recorder.start(1000);
		draw();
		return done;
	}

	stop() {
		if (!this.recording) return;
		this.recording = false;
		cancelAnimationFrame(this._raf);
		if (this._recorder?.state === 'recording') this._recorder.stop();
	}

	_release() {
		this.recording = false;
		cancelAnimationFrame(this._raf);
		for (const [node, dest] of this._connected) {
			try {
				node.disconnect(dest);
			} catch {}
		}
		for (const src of this._sources) {
			try {
				src.disconnect();
			} catch {}
		}
		for (const t of this._tracks || []) {
			// The microphone track belongs to the voice session; only stop what we made.
			if (t.kind === 'video') t.stop();
		}
		this._connected = [];
		this._sources = [];
	}
}

function drawWatermark(g, comp, text) {
	if (!text) return;
	const size = Math.max(14, Math.round(comp.height * 0.032));
	g.save();
	g.font = `600 ${size}px Inter, system-ui, sans-serif`;
	g.textAlign = 'right';
	g.textBaseline = 'bottom';
	g.shadowColor = 'rgba(0, 0, 0, 0.45)';
	g.shadowBlur = Math.round(size * 0.3);
	g.fillStyle = 'rgba(255, 255, 255, 0.78)';
	g.fillText(text, comp.width - size, comp.height - size * 0.8);
	g.restore();
}
