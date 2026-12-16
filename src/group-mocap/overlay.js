// Skeletons drawn over the footage, one colour per performer.

export const COLOURS = Object.freeze({ A: '#35d6c8', B: '#ff8a3d', C: '#b58cff', D: '#ffd23d' });

const BONES = [
	[11, 12], [23, 24], [11, 23], [12, 24],
	[11, 13], [13, 15], [12, 14], [14, 16],
	[23, 25], [25, 27], [24, 26], [26, 28],
	[27, 31], [28, 32],
];

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('./capture.js').Capture} capture
 * @param {number} t  Seconds.
 * @param {number} width  Size the footage is drawn at.
 * @param {number} height
 * @param {{ hidden?: Set<string> }} [opts]
 */
export function drawSkeletons(ctx, capture, t, width, height, { hidden } = {}) {
	const frame = Math.max(0, Math.min(capture.frameCount - 1, Math.floor(t * capture.fps)));
	const sx = width / capture.width;
	const sy = height / capture.height;
	const unit = Math.max(1.5, height / 270);
	ctx.save();
	ctx.lineCap = 'round';
	ctx.textAlign = 'center';
	ctx.font = `700 ${Math.round(unit * 9)}px Inter, system-ui, sans-serif`;
	for (const p of capture.performers) {
		if (hidden?.has(p.id)) continue;
		const points = p.points[frame];
		// Faded while the performer is out of sight and their pose is bridged.
		ctx.globalAlpha = points[0].v === 0 ? 0.35 : 1;
		ctx.strokeStyle = COLOURS[p.id];
		ctx.fillStyle = COLOURS[p.id];
		ctx.lineWidth = unit * 1.6;
		ctx.beginPath();
		for (const [a, b] of BONES) {
			ctx.moveTo(points[a].x * sx, points[a].y * sy);
			ctx.lineTo(points[b].x * sx, points[b].y * sy);
		}
		ctx.stroke();
		const head = points[0];
		ctx.fillText(p.id, head.x * sx, head.y * sy - unit * 12);
	}
	ctx.restore();
}
