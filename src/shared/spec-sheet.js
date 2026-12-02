/**
 * Spec sheet: the technical overlay for a model reel.
 *
 * A turntable shows what a model looks like. A spec sheet shows what it is:
 * the wireframe it is built from, the surface sweeping in over it, and a HUD
 * carrying the file's own numbers (triangles, vertices, texture resolution,
 * which PBR maps it ships) next to the single image it was rebuilt from.
 * Every number on screen is read from the parsed GLB by the stage
 * (src/shared/model-stage.js `inspect()`), never typed in.
 *
 * The timing, wording and layout decisions are pure functions so they are
 * pinned by tests/spec-sheet.test.js; `drawSpecHud` only needs a 2D context.
 */

/** Fraction of the reel spent on the bare wireframe. */
export const SPEC_WIRE_END = 0.2;
/** Fraction at which the scan line has finished revealing the surface. */
export const SPEC_SWEEP_END = 0.5;
/** Fraction at which the texture channel strip starts fading in. */
export const SPEC_STRIP_START = 0.55;

import { sampleTrack } from './model-stage.js';

const SLOT_ORDER = ['color', 'orm', 'normal', 'emissive'];
const SLOT_LABEL = { color: 'COLOR', orm: 'ORM', normal: 'NORMAL', emissive: 'EMISSIVE' };

const easeInOut = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const clamp01 = (x) => Math.min(1, Math.max(0, Number(x) || 0));

/** Thousands-separated integer, the way a spec sheet prints a face count. */
export function formatCount(n) {
	const v = Math.max(0, Math.round(Number(n) || 0));
	return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * Name a texture size the way artists say it: 4K, 2K, 1K, else pixels.
 * A map counts as 4K only when it really is 4096 on its long side.
 */
export function resolutionLabel(px) {
	const v = Math.round(Number(px) || 0);
	if (v >= 8192) return '8K';
	if (v >= 4096) return '4K';
	if (v >= 2048) return '2K';
	if (v >= 1024) return '1K';
	return v > 0 ? `${v}px` : '';
}

/**
 * Collapse the stage's texture list into what the HUD prints: the PBR maps
 * present (in a fixed order), the largest long side, and that size's label.
 */
export function summarizeTextures(textures) {
	const list = Array.isArray(textures) ? textures : [];
	const slots = new Set();
	let maxPx = 0;
	for (const t of list) {
		if (!t || !SLOT_LABEL[t.slot]) continue;
		slots.add(t.slot);
		maxPx = Math.max(maxPx, Number(t.width) || 0, Number(t.height) || 0);
	}
	const maps = SLOT_ORDER.filter((s) => slots.has(s));
	return { maps, maxPx, label: resolutionLabel(maxPx), pbr: maps.includes('orm') || maps.includes('normal') };
}

/** The HUD's top-left block, one string per line, first line is the title. */
export function specLines({ stats, engine } = {}) {
	const tex = summarizeTextures(stats?.textures);
	const title = engine ? `THREE.WS FORGE // ${String(engine).toUpperCase()}` : 'THREE.WS FORGE';
	let maps;
	if (tex.maps.length === 0) maps = 'TEXTURES  NONE';
	else {
		const names = tex.maps.map((s) => SLOT_LABEL[s]).join(' / ');
		maps = `${tex.pbr ? 'PBR' : 'TEXTURE'} ${tex.label}  ${names}`.trim();
	}
	return [title, `FACES ${formatCount(stats?.triangles)}`, `VERTS ${formatCount(stats?.vertices)}`, maps];
}

/**
 * Where the reel is at time `t` (0..1).
 *
 * `split` is the fraction of the frame, from the left, that shows wireframe:
 * 1 through the wire beat, sweeping to 0 as the scan line crosses, then 0.
 */
export function specPhase(t) {
	const k = clamp01(t);
	if (k < SPEC_WIRE_END) return { phase: 'wire', split: 1 };
	if (k < SPEC_SWEEP_END) {
		const local = (k - SPEC_WIRE_END) / (SPEC_SWEEP_END - SPEC_WIRE_END);
		return { phase: 'sweep', split: 1 - easeInOut(local) };
	}
	return { phase: 'surface', split: 0 };
}

/**
 * The caption for a phase. Claims only what is true of this model: "one image
 * in" appears only when the reel knows the single image it came from.
 */
export function specCaption(phase, { stats, engine, sourceKind } = {}) {
	if (phase === 'wire') {
		return {
			title: 'WIREFRAME',
			sub: `${formatCount(stats?.triangles)} triangles, ${formatCount(stats?.vertices)} vertices`,
		};
	}
	if (phase === 'sweep') {
		const tex = summarizeTextures(stats?.textures);
		let sub = 'No texture maps in this file';
		if (tex.maps.length) {
			const names = tex.maps.map((s) => (s === 'orm' ? 'ORM' : SLOT_LABEL[s].toLowerCase())).join(', ');
			sub = `${tex.pbr ? 'PBR ' : ''}${tex.label} textures: ${names}`.trim();
		}
		return { title: 'SURFACE', sub };
	}
	const by = engine ? ` with ${engine}` : '';
	if (sourceKind) return { title: 'ONE IMAGE IN, ONE MODEL OUT', sub: `Forged on three.ws${by}` };
	return { title: 'FORGED ON THREE.WS', sub: engine || 'three.ws/forge' };
}

/**
 * Opacity of a phase's caption at `t`, so captions cross-fade at the phase
 * boundaries instead of popping.
 */
export function captionAlpha(t, fade = 0.035) {
	const k = clamp01(t);
	const edges = [0, SPEC_WIRE_END, SPEC_SWEEP_END, 1];
	let i = 0;
	while (i < edges.length - 2 && k >= edges[i + 1]) i++;
	const start = edges[i];
	const end = edges[i + 1];
	const inA = start === 0 ? 1 : clamp01((k - start) / fade);
	const outA = end === 1 ? 1 : clamp01((end - k) / fade);
	return Math.min(inA, outA);
}

/** Order and cap the texture thumbnails the strip shows. */
export function stripTextures(textures, max = 4) {
	const list = (Array.isArray(textures) ? textures : []).filter((t) => t?.image && SLOT_LABEL[t.slot]);
	const out = [];
	for (const slot of SLOT_ORDER) {
		const hit = list.find((t) => t.slot === slot);
		if (hit) out.push({ ...hit, label: SLOT_LABEL[slot] });
		if (out.length >= max) break;
	}
	return out;
}

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

function withShadow(ctx, blur, color, fn) {
	ctx.save();
	ctx.shadowColor = color;
	ctx.shadowBlur = blur;
	fn();
	ctx.restore();
}

function fitFont(ctx, text, weight, size, maxWidth) {
	let px = size;
	ctx.font = `${weight} ${px}px ${MONO}`;
	while (px > 8 && ctx.measureText(text).width > maxWidth) {
		px -= 1;
		ctx.font = `${weight} ${px}px ${MONO}`;
	}
	return px;
}

function drawCover(ctx, image, x, y, w, h) {
	const iw = image.width || image.naturalWidth || w;
	const ih = image.height || image.naturalHeight || h;
	const scale = Math.max(w / iw, h / ih);
	const sw = w / scale;
	const sh = h / scale;
	ctx.drawImage(image, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h);
}

/**
 * Draw the HUD for time `t` over whatever is already on `ctx`.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ width: number, height: number, t: number, stats: object, engine?: string,
 *           source?: { image: CanvasImageSource, kind: 'photo'|'reference' } | null,
 *           accent?: string }} opts
 */
export function drawSpecHud(ctx, { width: w, height: h, t, stats, engine, source, accent = '#4fc3ff' }) {
	const u = Math.min(w, h) / 720;
	const m = Math.round(26 * u);
	const { phase, split } = specPhase(t);
	const shadow = 'rgba(0, 0, 0, 0.65)';

	ctx.save();
	ctx.textBaseline = 'alphabetic';

	// Corner brackets.
	const len = 34 * u;
	ctx.strokeStyle = accent;
	ctx.globalAlpha = 0.9;
	ctx.lineWidth = Math.max(1, 2 * u);
	ctx.beginPath();
	for (const [x, y, dx, dy] of [
		[m, m, 1, 1],
		[w - m, m, -1, 1],
		[m, h - m, 1, -1],
		[w - m, h - m, -1, -1],
	]) {
		ctx.moveTo(x, y + dy * len);
		ctx.lineTo(x, y);
		ctx.lineTo(x + dx * len, y);
	}
	ctx.stroke();
	ctx.globalAlpha = 1;

	// Spec block, top left.
	const lines = specLines({ stats, engine });
	const left = m + 18 * u;
	const blockWidth = (source ? w * 0.62 : w - 2 * left) - left;
	let y = m + 30 * u;
	withShadow(ctx, 6 * u, shadow, () => {
		lines.forEach((line, i) => {
			ctx.fillStyle = i === 0 ? accent : 'rgba(236, 242, 250, 0.94)';
			fitFont(ctx, line, i === 0 ? 700 : 500, Math.round((i === 0 ? 15 : 14) * u), blockWidth);
			ctx.fillText(line, left, y);
			y += 21 * u;
		});
	});

	// The single image the model came from, top right.
	if (source?.image) {
		const box = Math.round(Math.min(150 * u, w * 0.22));
		const bx = w - m - 18 * u - box;
		const by = m + 34 * u;
		ctx.fillStyle = 'rgba(6, 8, 14, 0.8)';
		ctx.fillRect(bx, by, box, box);
		try {
			drawCover(ctx, source.image, bx, by, box, box);
		} catch {
			// An image that cannot be drawn leaves the framed slot empty.
		}
		ctx.strokeStyle = accent;
		ctx.lineWidth = Math.max(1, 1.5 * u);
		ctx.strokeRect(bx, by, box, box);
		withShadow(ctx, 6 * u, shadow, () => {
			ctx.fillStyle = accent;
			ctx.font = `700 ${Math.round(11 * u)}px ${MONO}`;
			ctx.fillText(source.kind === 'photo' ? 'INPUT IMAGE' : 'REFERENCE IMAGE', bx, by - 8 * u);
		});
	}

	// Scan line and mode tags.
	const tagY = h - m - 112 * u;
	ctx.font = `700 ${Math.round(12 * u)}px ${MONO}`;
	if (phase === 'wire') {
		withShadow(ctx, 6 * u, shadow, () => {
			ctx.fillStyle = accent;
			ctx.fillText('WIRE', left, tagY);
		});
	} else if (phase === 'sweep' && split > 0 && split < 1) {
		const x = split * w;
		withShadow(ctx, 18 * u, accent, () => {
			ctx.fillStyle = accent;
			ctx.fillRect(x - u, 0, Math.max(1, 2 * u), h);
		});
		withShadow(ctx, 6 * u, shadow, () => {
			ctx.fillStyle = accent;
			const wire = 'WIRE';
			ctx.fillText(wire, x - 12 * u - ctx.measureText(wire).width, tagY);
			ctx.fillStyle = 'rgba(236, 242, 250, 0.94)';
			ctx.fillText('PBR', x + 12 * u, tagY);
		});
	}

	// Texture channel strip, bottom right, once the surface has landed.
	const strip = stripTextures(stats?.textures);
	const stripAlpha = clamp01((clamp01(t) - SPEC_STRIP_START) / 0.08);
	if (strip.length && stripAlpha > 0) {
		const thumb = Math.round(Math.min(62 * u, (w - 2 * m) / 7));
		const gap = Math.round(10 * u);
		const total = strip.length * thumb + (strip.length - 1) * gap;
		let x = w - m - 18 * u - total;
		const ty = h - m - 108 * u - thumb;
		ctx.globalAlpha = stripAlpha;
		for (const tex of strip) {
			ctx.fillStyle = 'rgba(6, 8, 14, 0.8)';
			ctx.fillRect(x, ty, thumb, thumb);
			try {
				drawCover(ctx, tex.image, x, ty, thumb, thumb);
			} catch {
				// A texture the 2D canvas cannot read keeps its empty tile.
			}
			ctx.strokeStyle = 'rgba(236, 242, 250, 0.35)';
			ctx.lineWidth = Math.max(1, u);
			ctx.strokeRect(x, ty, thumb, thumb);
			withShadow(ctx, 6 * u, shadow, () => {
				ctx.fillStyle = 'rgba(236, 242, 250, 0.9)';
				ctx.font = `600 ${Math.round(10 * u)}px ${MONO}`;
				ctx.fillText(tex.label, x, ty + thumb + 14 * u);
			});
			x += thumb + gap;
		}
		ctx.globalAlpha = 1;
	}

	// Caption, bottom centre.
	const cap = specCaption(phase, { stats, engine, sourceKind: source?.kind || null });
	const capAlpha = captionAlpha(t);
	if (capAlpha > 0) {
		const maxWidth = w - 2 * m - 40 * u;
		ctx.globalAlpha = capAlpha;
		ctx.textAlign = 'center';
		withShadow(ctx, 10 * u, 'rgba(0, 0, 0, 0.8)', () => {
			ctx.fillStyle = '#ffffff';
			fitFont(ctx, cap.title, 700, Math.round(24 * u), maxWidth);
			ctx.fillText(cap.title, w / 2, h - m - 52 * u);
			ctx.fillStyle = 'rgba(236, 242, 250, 0.78)';
			fitFont(ctx, cap.sub, 500, Math.round(14 * u), maxWidth);
			ctx.fillText(cap.sub, w / 2, h - m - 28 * u);
		});
		ctx.textAlign = 'left';
		ctx.globalAlpha = 1;
	}

	ctx.restore();
}

/**
 * Refit a camera track to the model's real on-screen box.
 *
 * The stage's sphere fit is safe for any shape but loose: a long, flat model
 * like an aircraft fills a sliver of the frame. Each keyframe's radius is
 * re-solved with the stage's own projected-box fit, keeping a band clear for
 * the HUD (spec block top left, captions along the bottom). Interpolating
 * between fitted keyframes stays smooth because only the radius changes.
 */
export function fitTrack(stage, track, { fillX = 0.62, fillY = 0.5 } = {}) {
	if (typeof stage?.fitSample !== 'function') return track;
	return track.map((kf) => {
		const fitted = stage.fitSample(
			{ theta: kf.theta, phi: kf.phi, radius: kf.radius, fov: kf.fov },
			{ fillX, fillY },
		);
		return { ...kf, radius: fitted.radius };
	});
}

/**
 * Draw one finished spec sheet frame: camera from `track` at `t`, the stage's
 * wire/surface split, then the HUD, composited onto `ctx`. Shared by Forge
 * Reel (live MediaRecorder capture) and scripts/forge-spec-reel.mjs (frame by
 * frame to an H.264 MP4), so both write the same picture.
 *
 * @param {object} stage  a stage from createModelStage
 * @param {CanvasRenderingContext2D} ctx  2D context the size of the output
 * @param {number} t  0..1 along the reel
 * @param {{ track: object[], stats: object, engine?: string, source?: object, accent?: string, backdrop?: boolean }} opts
 */
export function renderSpecFrame(stage, ctx, t, { track, stats, engine, source, accent = '#4fc3ff', backdrop = true }) {
	stage.setBackdrop(backdrop);
	stage.setCamera(sampleTrack(track, t));
	stage.renderSplit(specPhase(t).split, { wireColor: accent });
	const { width, height } = ctx.canvas;
	ctx.clearRect(0, 0, width, height);
	ctx.drawImage(stage.canvas, 0, 0, width, height);
	drawSpecHud(ctx, { width, height, t, stats, engine, source, accent });
}
