// Tour video export: records the explorer's guided tour, with its narration,
// as one video file, entirely in the browser.
//
// The viewer renders at a fixed 16:9 size while recording (beginCapture), and
// after every render the frame is copied onto a second canvas that also gets
// the part labels, the step card and subtitles. That canvas is what
// MediaRecorder captures, so the video carries the same text the page shows.
// The narration clips are fetched and decoded up front, then played through
// one AudioContext into the recording (and the speakers). The audio clock
// paces the whole tour: each step lasts as long as its clip, so sound and
// picture cannot drift apart, and hiding the tab pauses both together.
//
// Recording runs in real time: a two-minute tour takes two minutes.

const FPS = 30;
const LEAD = 0.8; // camera settles on a step before its narration starts
const TAIL = 0.45; // pause after a clip before the next step
const INTRO = 2.6;
const OUTRO = 3;

export function canRecordVideo() {
	return (
		typeof window !== 'undefined' &&
		typeof window.MediaRecorder === 'function' &&
		typeof HTMLCanvasElement !== 'undefined' &&
		typeof HTMLCanvasElement.prototype.captureStream === 'function' &&
		typeof (window.AudioContext || window.webkitAudioContext) === 'function'
	);
}

/**
 * The best format the browser can record. H.264 MP4 first, because it posts
 * anywhere (X, iMessage, QuickTime). A bare video/mp4 is not asked before WebM:
 * a Chromium without H.264 says yes to it and writes VP9 inside MP4, which
 * many players refuse. It stays last for Safari, which records H.264 then.
 */
export function pickVideoType(isSupported = (t) => window.MediaRecorder.isTypeSupported(t)) {
	const types = [
		// avc3 first: it carries the encoder's parameter sets in the stream.
		// With avc1 they are written once, and when Chrome renews them
		// mid-recording (it does after a stalled frame) the MP4 comes out
		// corrupt. AAC before Opus, because QuickTime plays AAC.
		'video/mp4;codecs=avc3.640028,mp4a.40.2',
		'video/mp4;codecs=avc3.640028,opus',
		'video/mp4;codecs=avc1.640028,mp4a.40.2',
		'video/mp4;codecs=avc1.4D0028,mp4a.40.2',
		'video/mp4;codecs=avc1.42E028,mp4a.40.2',
		'video/webm;codecs=vp9,opus',
		'video/webm;codecs=vp8,opus',
		'video/webm',
		'video/mp4',
	];
	const mime = types.find((t) => {
		try {
			return isSupported(t);
		} catch {
			return false;
		}
	});
	if (!mime) return null;
	return { mime, ext: mime.startsWith('video/mp4') ? 'mp4' : 'webm' };
}

/**
 * Split spoken text into subtitle cards of at most `maxLines` lines each,
 * weighted by length so they can be timed against the clip. PURE apart from
 * `measure` (text => width).
 */
export function subtitleCards(text, measure, maxWidth, maxLines = 2) {
	const words = String(text || '')
		.replace(/\s+/g, ' ')
		.trim()
		.split(' ')
		.filter(Boolean);
	const cards = [];
	let lines = [];
	let line = '';
	const flushLine = () => {
		if (line) lines.push(line);
		line = '';
	};
	const flushCard = () => {
		flushLine();
		if (lines.length) cards.push({ lines, weight: lines.join(' ').length });
		lines = [];
	};
	for (const w of words) {
		const next = line ? `${line} ${w}` : w;
		if (line && measure(next) > maxWidth) {
			flushLine();
			if (lines.length >= maxLines) flushCard();
			line = w;
		} else line = next;
		// A sentence that ends mid-card starts the next card fresh, unless the
		// card would be a lone short line.
		if (/[.!?]["')\]]?$/.test(w) && (lines.length >= 1 || line.length > 40)) flushCard();
	}
	flushCard();
	return cards;
}

/** Which card is showing `elapsed` seconds into a clip of `duration` seconds. PURE. */
export function cardAt(cards, elapsed, duration) {
	if (!cards.length) return null;
	const total = cards.reduce((n, c) => n + c.weight, 0) || 1;
	const at = Math.max(0, Math.min(1, elapsed / (duration || 1))) * total;
	let acc = 0;
	for (const c of cards) {
		acc += c.weight;
		if (at < acc) return c;
	}
	return cards[cards.length - 1];
}

/** Seconds to hold a step that has no narration: a calm reading pace. PURE. */
export function readingTime(text) {
	const words = String(text || '')
		.split(/\s+/)
		.filter(Boolean).length;
	return Math.min(14, Math.max(3.5, words / 2.6));
}

/**
 * The tour's timeline in seconds from the start of the video: an intro card,
 * then each step (the camera moves, the clip plays, a short pause), then a
 * closing card. `steps` is [{ seconds }], the length of each step's clip or
 * reading hold. PURE.
 */
export function planTour(steps, { intro = INTRO, lead = LEAD, tail = TAIL, outro = OUTRO } = {}) {
	const segments = [{ kind: 'intro', start: 0, end: intro }];
	let t = intro;
	steps.forEach((st, i) => {
		const end = t + lead + st.seconds + tail;
		segments.push({
			kind: 'step',
			step: i,
			start: t,
			speech: t + lead,
			seconds: st.seconds,
			end,
		});
		t = end;
	});
	segments.push({ kind: 'outro', start: t, end: t + outro });
	return { segments, total: t + outro };
}

/**
 * What the closing message says about steps recorded without narration, with a
 * leading space, or '' when every step was narrated. `silent` holds step
 * indexes. PURE.
 */
export function silentStepsNote(silent, total) {
	if (!silent?.length) return '';
	if (silent.length >= total) return ' The narration is not available right now, so the video has subtitles and no voice.';
	const many = silent.length > 1;
	return ` Narration failed for step${many ? 's' : ''} ${silent.map((i) => i + 1).join(', ')}, so ${many ? 'they are' : 'it is'} silent.`;
}

function spokenBody(step, out) {
	if (out?.text) {
		const t = out.text.trim();
		const lead = `${step.title}.`;
		return t.startsWith(lead) ? t.slice(lead.length).trim() : t;
	}
	return step.body;
}

async function mapLimit(items, limit, fn) {
	const out = new Array(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const i = next++;
			out[i] = await fn(items[i], i);
		}
	};
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
	return out;
}

const abortError = () => Object.assign(new Error('Recording cancelled.'), { name: 'AbortError' });

/**
 * Record the tour. Options:
 *   audioContext  created by the caller inside the click handler, so the
 *                 browser lets it play
 *   viewer        the AnatomyViewer
 *   spec          the normalized spec (must have steps)
 *   theme         element whose --anx-* custom properties give the colours
 *   setStep       (i) => void, -1 leaves the tour
 *   resetView     () => void
 *   setPlaying    (on) => void, keeps the play button in step
 *   narrate       optional async (i) => { text, source, src }
 *   link          optional URL shown on the closing card
 *   size          { width, height } of the video
 *   mount         (canvas) => void, puts the live preview on the page
 *   onStatus      ({ phase, step, done, total, elapsed }) => void
 *   signal        AbortSignal
 * Resolves { blob, mime, ext, silent: [step indexes recorded without narration], duration }.
 */
export async function recordTour(o) {
	const { audioContext: ac, viewer, spec, signal } = o;
	const steps = spec.steps;
	const type = pickVideoType();
	if (!type) throw new Error('This browser cannot record video.');
	const W = o.size?.width || 1920;
	const H = o.size?.height || 1080;
	const s = H / 1080;
	const status = (x) => o.onStatus?.(x);
	const check = () => {
		if (signal?.aborted) throw abortError();
	};

	// ------------------------------------------------------ narration clips

	const clips = new Array(steps.length).fill(null);
	if (o.narrate) {
		let done = 0;
		status({ phase: 'prepare', done, total: steps.length });
		const loaded = await mapLimit(steps, 3, async (_, i) => {
			try {
				const out = await o.narrate(i);
				check();
				// Text without audio: no server voice answered. The page can read it
				// aloud with the browser's own speech, but that cannot be recorded.
				if (!out?.src) throw new Error('No narration audio.');
				const res = await fetch(out.src, { signal });
				if (!res.ok) throw new Error(`Narration audio returned ${res.status}.`);
				const buf = await ac.decodeAudioData(await res.arrayBuffer());
				return { buffer: buf, text: out.text, source: out.source };
			} catch (err) {
				if (signal?.aborted) return null;
				return { error: err };
			} finally {
				status({ phase: 'prepare', done: ++done, total: steps.length });
			}
		});
		check();
		loaded.forEach((c, i) => (clips[i] = c?.buffer ? c : null));
		// With no voice at all the tour is still worth saving: every step holds
		// for a reading pace with its text on screen, and `silent` lists them.
	}
	const silent = clips.map((c, i) => (c ? -1 : i)).filter((i) => i >= 0);

	// ----------------------------------------------------- canvas + styling

	const canvas = document.createElement('canvas');
	canvas.width = W;
	canvas.height = H;
	canvas.className = 'anx-rec-canvas';
	canvas.setAttribute('aria-label', 'Recording preview');
	const g = canvas.getContext('2d');
	const css = getComputedStyle(o.theme);
	const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
	const C = {
		bg: v('--anx-bg', '#0b0e14'),
		panel: v('--anx-panel', 'rgba(17,21,30,.92)'),
		ink: v('--anx-ink', '#e9edf5'),
		dim: v('--anx-dim', '#8b95a8'),
		accent: v('--anx-accent', '#5eb0ff'),
		line: v('--anx-line-2', 'rgba(255,255,255,.16)'),
		font: v('--anx-font', 'system-ui, sans-serif'),
		display: v('--anx-display', 'system-ui, sans-serif'),
		mono: v('--anx-mono', 'ui-monospace, monospace'),
	};
	const font = (weight, px, family = C.font) => `${weight} ${Math.round(px * s)}px ${family}`;
	await document.fonts?.ready?.catch?.(() => {});

	const PAD = 64 * s;
	const PANEL_W = Math.min(W - PAD * 2, 1180 * s);
	const TEXT_W = PANEL_W - 64 * s;
	g.font = font(400, 31);
	const measureSub = (t) => g.measureText(t).width;
	const cards = steps.map((st, i) =>
		subtitleCards(spokenBody(st, clips[i]), measureSub, TEXT_W, 2),
	);

	// phase drives the overlay: intro | step | outro
	let phase = { kind: 'intro', start: 0 };

	function roundRect(x, y, w, h, r) {
		g.beginPath();
		g.roundRect(x, y, w, h, r);
	}

	function drawLabels() {
		if (!viewer.state.labels) return;
		const placed = [];
		g.font = font(500, 21);
		g.textBaseline = 'middle';
		for (const a of viewer.labelAnchors()) {
			const tw = Math.min(g.measureText(a.name).width, 380 * s);
			const w = tw + 28 * s;
			const h = 38 * s;
			const r = { l: a.x - w / 2, t: a.y - h - 16 * s, r: a.x + w / 2, b: a.y - 16 * s };
			if (r.l < 8 || r.r > W - 8 || r.t < 8 || a.y > H) continue;
			if (
				placed.some(
					(p) => !(r.r + 6 < p.l || r.l - 6 > p.r || r.b + 4 < p.t || r.t - 4 > p.b),
				)
			)
				continue;
			placed.push(r);
			g.strokeStyle = a.active ? C.accent : C.line;
			g.lineWidth = Math.max(1, 1.5 * s);
			g.beginPath();
			g.moveTo(a.x, r.b);
			g.lineTo(a.x, a.y - 2 * s);
			g.stroke();
			g.fillStyle = C.panel;
			roundRect(r.l, r.t, w, h, h / 2);
			g.fill();
			g.stroke();
			g.fillStyle = a.active ? C.accent : C.ink;
			g.fillText(a.name, r.l + 14 * s, r.t + h / 2, 380 * s);
		}
	}

	function panel(y, h) {
		g.save();
		g.shadowColor = 'rgba(0,0,0,.35)';
		g.shadowBlur = 40 * s;
		g.fillStyle = C.panel;
		roundRect(PAD, y, PANEL_W, h, 22 * s);
		g.fill();
		g.restore();
		g.strokeStyle = C.line;
		g.lineWidth = Math.max(1, 1.5 * s);
		g.stroke();
	}

	function drawTitleCard(eyebrow, title, sub) {
		g.font = font(700, 64, C.display);
		const lines = subtitleCards(title, (t) => g.measureText(t).width, TEXT_W, 2)[0]?.lines || [
			title,
		];
		g.font = font(400, 31);
		const subLines = sub ? subtitleCards(sub, measureSub, TEXT_W, 2)[0]?.lines || [] : [];
		const h = 64 * s + 30 * s + lines.length * 74 * s + subLines.length * 44 * s + 44 * s;
		const y = H - PAD - h;
		panel(y, h);
		let ty = y + 44 * s;
		g.textBaseline = 'alphabetic';
		g.fillStyle = C.accent;
		g.font = font(600, 22, C.mono);
		g.fillText(eyebrow.toUpperCase(), PAD + 32 * s, ty);
		ty += 24 * s;
		g.fillStyle = C.ink;
		g.font = font(700, 64, C.display);
		for (const l of lines) g.fillText(l, PAD + 32 * s, (ty += 70 * s));
		g.fillStyle = C.dim;
		g.font = font(400, 31);
		ty += 6 * s;
		for (const l of subLines) g.fillText(l, PAD + 32 * s, (ty += 44 * s));
	}

	function drawStep() {
		const i = phase.step;
		const st = steps[i];
		const elapsed = ac.currentTime - phase.start;
		const card = elapsed >= 0 ? cardAt(cards[i], elapsed, phase.duration) : cards[i][0];
		const subLines = card?.lines || [];
		g.font = font(700, 44, C.display);
		const titleLines = subtitleCards(st.title, (t) => g.measureText(t).width, TEXT_W, 2)[0]
			?.lines || [st.title];
		const h = 40 * s + 22 * s + titleLines.length * 54 * s + 18 * s + 2 * 44 * s + 40 * s;
		const y = H - PAD - h;
		panel(y, h);
		const x = PAD + 32 * s;
		let ty = y + 46 * s;
		g.textBaseline = 'alphabetic';
		g.fillStyle = C.accent;
		g.font = font(600, 22, C.mono);
		g.fillText(`STEP ${i + 1} OF ${steps.length}`, x, ty);
		g.fillStyle = C.ink;
		g.font = font(700, 44, C.display);
		ty += 8 * s;
		for (const l of titleLines) g.fillText(l, x, (ty += 54 * s));
		ty += 18 * s;
		g.font = font(400, 31);
		g.fillStyle = C.ink;
		for (const l of subLines) g.fillText(l, x, (ty += 44 * s));
		// progress through the step
		const k = phase.duration ? Math.max(0, Math.min(1, elapsed / phase.duration)) : 0;
		const by = y + h - 6 * s;
		g.fillStyle = C.line;
		g.fillRect(PAD + 22 * s, by, PANEL_W - 44 * s, 3 * s);
		g.fillStyle = C.accent;
		g.fillRect(PAD + 22 * s, by, (PANEL_W - 44 * s) * k, 3 * s);
	}

	function drawMark() {
		g.font = font(600, 22, C.mono);
		g.textBaseline = 'top';
		g.textAlign = 'right';
		g.fillStyle = C.dim;
		g.fillText('three.ws/anatomy', W - PAD * 0.75, PAD * 0.6);
		g.textAlign = 'left';
	}

	// Each 3D render is copied here right after it lands (the WebGL buffer is
	// cleared once the frame is shown). The recorded canvas is redrawn from
	// this copy on a steady clock, because Chrome's MP4 writer breaks or drops
	// the video when frames stop arriving for a second or more, and a slow GPU
	// or a shader compile can stall the 3D render that long.
	const scene = document.createElement('canvas');
	scene.width = W;
	scene.height = H;
	const sg = scene.getContext('2d');
	let frames = 0;
	function grab() {
		frames++;
		sg.drawImage(viewer.canvas, 0, 0, W, H);
	}

	function draw() {
		g.fillStyle = C.bg;
		g.fillRect(0, 0, W, H);
		if (frames) g.drawImage(scene, 0, 0);
		drawLabels();
		if (phase.kind === 'intro')
			drawTitleCard(
				steps.length ? `A guided tour in ${steps.length} steps` : 'Machine anatomy',
				spec.title || 'Machine',
				spec.subtitle,
			);
		else if (phase.kind === 'step') drawStep();
		else if (phase.kind === 'outro')
			drawTitleCard(
				'Explore it in 3D',
				spec.title || 'Machine',
				(o.link || 'three.ws/anatomy').replace(/^https?:\/\//, ''),
			);
		drawMark();
	}

	// ---------------------------------------------------------- audio clock
	//
	// The whole soundtrack is scheduled on the AudioContext clock before the
	// tour starts, so a busy main thread cannot stretch it or leave gaps. The
	// page only follows that clock: a poll moves the tour to whichever step
	// the clock is in.

	const dest = ac.createMediaStreamDestination();
	const speakers = ac.createGain();
	speakers.connect(ac.destination);
	const sources = [];
	// Chrome sends the recorder no audio while nothing plays into `dest`. The
	// sound track then stops at the last clip, and a tour with no clips at all
	// loses most of its picture too (3 s kept of 10). A silent source that runs
	// for the whole recording keeps both tracks at full length.
	const hush = ac.createConstantSource();
	hush.offset.value = 0;
	hush.connect(dest);
	const plan = planTour(
		steps.map((st, i) => ({
			seconds: clips[i] ? clips[i].buffer.duration : readingTime(spokenBody(st, null)),
		})),
	);

	// ------------------------------------------------------------- record

	const stream = new MediaStream([
		...canvas.captureStream(FPS).getVideoTracks(),
		...dest.stream.getAudioTracks(),
	]);
	const recorder = new MediaRecorder(stream, {
		mimeType: type.mime,
		videoBitsPerSecond: Math.round(10e6 * s * s),
		audioBitsPerSecond: 160000,
	});
	const chunks = [];
	recorder.ondataavailable = (e) => e.data?.size && chunks.push(e.data);
	const stopped = new Promise((resolve) => (recorder.onstop = resolve));

	// A hidden tab stops requestAnimationFrame, so the picture would freeze
	// while the sound ran on. Pause both instead and carry on when it returns.
	const onVisibility = () => {
		if (recorder.state === 'inactive') return;
		if (document.hidden) {
			if (recorder.state === 'recording') recorder.pause();
			ac.suspend();
		} else {
			ac.resume();
			if (recorder.state === 'paused') recorder.resume();
		}
	};

	const wasPlaying = viewer.state.playing;
	viewer.beginCapture({ width: W, height: H, onFrame: grab });
	draw();
	const painter = setInterval(draw, 1000 / FPS);
	o.mount?.(canvas);
	document.addEventListener('visibilitychange', onVisibility);
	try {
		if (ac.state === 'suspended') await ac.resume();
		o.setStep(-1);
		o.resetView();
		o.setPlaying(true);
		// The first frames at the new size compile shaders and can take a
		// while; start the clock once a few have landed so the intro is seen.
		const warm = performance.now();
		while (frames < 6 && performance.now() - warm < 8000) {
			await new Promise((r) => requestAnimationFrame(r));
			check();
		}
		// A context can report "running" before its output device ticks (a
		// sound card waking up, or none at all). The soundtrack is scheduled on
		// that clock, so wait until it moves.
		status({ phase: 'start' });
		const audioWait = performance.now();
		let ticking = false;
		for (let last = ac.currentTime; !ticking && performance.now() - audioWait < 15000;) {
			await new Promise((r) => setTimeout(r, 60));
			check();
			ticking = ac.currentTime > last;
			last = ac.currentTime;
		}
		if (!ticking)
			throw new Error('The browser’s audio did not start, so nothing was recorded.');
		check();
		hush.start();
		sources.push(hush);
		recorder.start(1000);
		const t0 = ac.currentTime + 0.05;
		for (const seg of plan.segments) {
			if (seg.kind !== 'step' || !clips[seg.step]) continue;
			const src = ac.createBufferSource();
			src.buffer = clips[seg.step].buffer;
			src.connect(dest);
			src.connect(speakers);
			src.start(t0 + seg.speech);
			sources.push(src);
		}
		let shown = null;
		for (;;) {
			check();
			const at = ac.currentTime - t0;
			if (at >= plan.total) break;
			const seg =
				plan.segments.find((x) => at < x.end) || plan.segments[plan.segments.length - 1];
			if (seg !== shown) {
				shown = seg;
				if (seg.kind === 'step') {
					o.setStep(seg.step);
					phase = {
						kind: 'step',
						step: seg.step,
						start: t0 + seg.speech,
						duration: seg.seconds,
					};
				} else {
					if (seg.kind === 'outro') {
						o.setStep(-1);
						o.resetView();
					}
					phase = { kind: seg.kind };
				}
			}
			status({
				phase: 'record',
				step: seg.kind === 'step' ? seg.step : -1,
				total: steps.length,
				elapsed: Math.max(0, at),
			});
			await new Promise((r) => setTimeout(r, 40));
		}
		recorder.stop();
		await stopped;
		const blob = new Blob(chunks, { type: type.mime.split(';')[0] });
		if (!blob.size) throw new Error('The browser recorded an empty video.');
		return { blob, mime: type.mime, ext: type.ext, silent, duration: plan.total };
	} finally {
		document.removeEventListener('visibilitychange', onVisibility);
		for (const src of sources) {
			try {
				src.stop();
			} catch {
				// never started
			}
		}
		if (recorder.state !== 'inactive') recorder.stop();
		for (const t of stream.getTracks()) t.stop();
		viewer.endCapture();
		o.setPlaying(wasPlaying);
		clearInterval(painter);
		canvas.remove();
	}
}
