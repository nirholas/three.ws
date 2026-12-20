// "Describe a move" on /video-to-motion: Grok films a person doing it, and the
// page's own capture turns the clip into motion. Runs on the visitor's own xAI
// key, sent from this browser straight to xAI (see src/grok-film.js).
//
// The page owns the stage and the capture; this module owns the Grok panel, the
// run (plan, film, download, capture, check) and the card that reports it.

import {
	GrokFilmError,
	LIMITS,
	SAMPLE_MOVES,
	VIDEO_MODELS,
	downloadVideo,
	estimateVideoUsd,
	filmMove,
	forgetKey,
	formatUsd,
	judgeCapture,
	loadKey,
	normalizeKey,
	passes,
	planShot,
	retakePlan,
	saveKey,
} from './grok-film.js';

const $ = (id) => document.getElementById(id);

const PART_LABEL = {
	head: 'Head',
	torso: 'Torso',
	left_arm: 'Left arm',
	right_arm: 'Right arm',
	left_leg: 'Left leg',
	right_leg: 'Right leg',
	whole_body: 'Whole body',
};
const KIND_LABEL = {
	swapped_limbs: 'Left and right swapped',
	wrong_facing: 'Facing the wrong way',
	wrong_pose: 'Wrong pose',
	jitter: 'Shaky',
	cropped: 'Out of frame',
	other: 'Other',
};

const SHEET_MOMENTS = 6;

/**
 * @param {object} host what the page lends this panel
 * @param {(file: File) => Promise<boolean>} host.captureFile capture a clip on this device and show it; true once it is on stage
 * @param {(p: { title: string, note: string, progress: number|null, onCancel: () => void }) => void} host.showProcessing
 * @param {() => void} host.showEmpty
 * @param {(message: string, title?: string) => void} host.showFailed
 * @param {() => { stage: any, capture: any, file: File|null, trimStart: number, trimEnd: number }} host.current
 */
export function createGrokFilm(host) {
	const run = {
		move: '',
		plan: null,
		take: 0,
		costs: [], // { label, usd }
		verdicts: [], // { take, score }
		lastVerdict: null,
		file: null, // the clip this run paid for, kept until the next run
		videoUrl: '', // xAI's link to it, kept in case the download has to be tried again
		key: '',
		busy: null,
	};

	// ------------------------------------------------------------------ key

	function syncKeyUi() {
		const { key, remembered } = loadKey();
		const input = $('vtm-grok-key');
		if (key && !input.value) input.value = key;
		$('vtm-grok-remember').checked = remembered;
		$('vtm-grok-forget').hidden = !key;
		$('vtm-grok-key-state').textContent = key
			? remembered
				? 'Key remembered on this device.'
				: 'Key kept for this tab only.'
			: '';
	}

	function readKey() {
		const key = normalizeKey($('vtm-grok-key').value);
		if (!key) return '';
		saveKey(key, $('vtm-grok-remember').checked);
		syncKeyUi();
		return key;
	}

	// ------------------------------------------------------------------ cost

	function costLine() {
		const quality = $('vtm-grok-quality').value;
		const lo = estimateVideoUsd(quality, LIMITS.minSeconds);
		const hi = estimateVideoUsd(quality, LIMITS.maxSeconds);
		// Measured live: the plan about $0.01, the check about $0.02.
		const check = $('vtm-grok-check').checked ? ', plus about 3 cents for the plan and the check' : ', plus about 1 cent for the plan';
		$('vtm-grok-cost').textContent = `Charged to your xAI account: about ${formatUsd(lo)} to ${formatUsd(hi)} for a ${LIMITS.minSeconds} to ${LIMITS.maxSeconds} second clip${check}.`;
	}

	function spend(label, usd) {
		if (usd === null || usd === undefined) return;
		run.costs.push({ label, usd });
		renderCosts();
	}

	function renderCosts() {
		const list = $('vtm-grok-costs');
		const total = run.costs.reduce((s, c) => s + c.usd, 0);
		list.replaceChildren(
			...run.costs.map((c) => {
				const li = document.createElement('li');
				li.append(Object.assign(document.createElement('span'), { textContent: c.label }), Object.assign(document.createElement('span'), { textContent: formatUsd(c.usd) }));
				return li;
			}),
		);
		$('vtm-grok-total').textContent = run.costs.length ? `${formatUsd(total)} on your key` : '';
	}

	// ------------------------------------------------------------------ errors

	function showError(message) {
		const el = $('vtm-grok-error');
		el.textContent = message;
		el.hidden = !message;
	}

	function explain(err) {
		if (err instanceof GrokFilmError) {
			if (err.code === 'key') $('vtm-grok-key').focus();
			return err.message;
		}
		return err?.message || 'Something went wrong. Try again.';
	}

	// ------------------------------------------------------------------ the run

	function processing(title, note, progress = null) {
		host.showProcessing({ title, note, progress, onCancel: () => run.busy?.abort() });
	}

	async function start(event) {
		event?.preventDefault();
		showError('');
		const move = $('vtm-grok-move').value.trim().slice(0, LIMITS.maxMoveLength);
		if (!move) {
			showError('Describe a move first, like "a zombie walk", or pick one of the examples.');
			$('vtm-grok-move').focus();
			return;
		}
		const key = readKey();
		if (!key) {
			showError($('vtm-grok-key').value.trim() ? 'That does not look like an xAI API key. Keys start with "xai-".' : 'Paste your xAI API key first. You can make one at console.x.ai.');
			$('vtm-grok-key').focus();
			return;
		}
		run.move = move;
		run.plan = null;
		run.take = 0;
		run.costs = [];
		run.verdicts = [];
		run.lastVerdict = null;
		run.file = null;
		run.videoUrl = '';
		$('vtm-grok-card').hidden = true;
		await take(key, null);
	}

	async function retake() {
		const key = normalizeKey($('vtm-grok-key').value) || loadKey().key;
		if (!key || !run.plan) return;
		await take(key, retakePlan(run.plan, run.lastVerdict));
	}

	async function take(key, nextPlan) {
		run.busy = new AbortController();
		const { signal } = run.busy;
		const quality = $('vtm-grok-quality').value in VIDEO_MODELS ? $('vtm-grok-quality').value : 'full';
		$('vtm-grok-go').disabled = true;
		try {
			if (!nextPlan) {
				processing('Grok is planning the shot', `Writing a video prompt for "${run.move}" that a pose model can follow.`);
				const planned = await planShot(key, run.move, { signal });
				spend('Shot plan', planned.usd);
				run.plan = planned.plan;
			} else {
				run.plan = nextPlan;
			}
			run.take += 1;
			const label = run.take > 1 ? ` (take ${run.take})` : '';
			processing(`Grok Imagine is filming${label}`, `${run.plan.seconds} seconds of ${run.plan.name.toLowerCase()}, ${run.plan.view} view. This usually takes under a minute.`, 0);
			let film;
			try {
				film = await filmMove(key, run.plan, {
					quality,
					signal,
					onProgress: ({ percent }) =>
						processing(`Grok Imagine is filming${label}`, `${run.plan.seconds} seconds of ${run.plan.name.toLowerCase()}, ${run.plan.view} view. ${percent}% done.`, percent / 100),
				});
			} catch (err) {
				if (err?.usd) spend(`Video${label}`, err.usd);
				throw err;
			}
			spend(`Video${label}, ${film.seconds} s`, film.usd ?? estimateVideoUsd(quality, film.seconds));
			run.videoUrl = film.url;
			run.file = null;
			run.key = key;
			processing('Downloading the video', 'Bringing the clip into this page so the capture can read it.');
			run.file = await downloadVideo(film.url, run.plan.name, { signal });
			run.busy = null;
			renderCard();
			await captureClip();
		} catch (err) {
			if (err?.name === 'AbortError') {
				host.showEmpty();
				return;
			}
			host.showFailed(explain(err), run.videoUrl && !run.file ? 'The video did not reach this page' : undefined);
			showError(explain(err));
			if (run.costs.length) {
				$('vtm-grok-card').hidden = false;
				renderCard();
			}
			// The clip is paid for: when only its download failed, offer it again.
			if (run.videoUrl && !run.file && err?.code !== 'expired') {
				$('vtm-grok-recapture').hidden = false;
				$('vtm-grok-recapture').textContent = 'Download and capture this video';
				$('vtm-grok-verdict').replaceChildren(note('Grok made the video, but it did not reach this page. The link stays valid for a while: download it again at no cost.'));
				$('vtm-grok-retake').hidden = true;
			}
		} finally {
			run.busy = null;
			$('vtm-grok-go').disabled = false;
		}
	}

	// Capture the clip this run paid for. A capture that fails or is cancelled
	// keeps the clip: the card offers it again and as a download, at no cost.
	async function captureClip() {
		$('vtm-grok-recapture').hidden = true;
		if (!run.file) {
			if (!run.videoUrl) return;
			run.busy = new AbortController();
			try {
				processing('Downloading the video', 'Bringing the clip into this page so the capture can read it.');
				run.file = await downloadVideo(run.videoUrl, run.plan?.name, { signal: run.busy.signal });
			} catch (err) {
				if (err?.name === 'AbortError') host.showEmpty();
				else host.showFailed(explain(err), 'The video did not reach this page');
				$('vtm-grok-recapture').hidden = err?.code === 'expired';
				return;
			} finally {
				run.busy = null;
			}
			renderCard();
		}
		$('vtm-grok-recapture').textContent = 'Capture this video again';
		const ready = await host.captureFile(run.file);
		$('vtm-grok-card').hidden = false;
		if (!ready) {
			$('vtm-grok-recapture').hidden = false;
			$('vtm-grok-verdict').replaceChildren(note('The capture did not finish. Your Grok video is kept: capture it again, or save it.'));
			$('vtm-grok-retake').hidden = true;
			return;
		}
		if ($('vtm-grok-check').checked) await check(run.key);
	}

	function saveClip() {
		if (!run.file) return;
		const a = document.createElement('a');
		a.href = URL.createObjectURL(run.file);
		a.download = run.file.name;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
	}

	// ------------------------------------------------------------------ the check

	async function check(key) {
		const box = $('vtm-grok-verdict');
		box.replaceChildren(note('Grok is comparing the video with the animation…'));
		box.setAttribute('aria-busy', 'true');
		$('vtm-grok-retake').hidden = true;
		try {
			const { sheet, measured } = await contactSheet(host.current());
			const judged = await judgeCapture(key, sheet, run.move, measured);
			spend(run.take > 1 ? `Check (take ${run.take})` : 'Check', judged.usd);
			run.lastVerdict = judged.verdict;
			run.verdicts.push({ take: run.take, score: judged.verdict.score });
			renderVerdict(judged.verdict);
		} catch (err) {
			box.replaceChildren(note(`The check did not run: ${explain(err)} The animation above is ready to download either way.`));
			$('vtm-grok-retake').hidden = false;
			$('vtm-grok-retake').textContent = retakeLabel();
		} finally {
			box.removeAttribute('aria-busy');
		}
	}

	function retakeLabel() {
		const quality = $('vtm-grok-quality').value;
		return `Film another take (about ${formatUsd(estimateVideoUsd(quality, run.plan?.seconds ?? LIMITS.maxSeconds))})`;
	}

	function renderVerdict(verdict) {
		const ok = passes(verdict);
		const score = document.createElement('p');
		score.className = 'vtm-grok-score';
		score.dataset.pass = String(ok);
		score.append(Object.assign(document.createElement('strong'), { textContent: String(verdict.score) }), ` / 100, ${ok ? 'passes the check' : 'does not pass'}`);
		const parts = document.createElement('ul');
		parts.className = 'vtm-grok-parts';
		for (const p of verdict.parts) {
			const li = document.createElement('li');
			const bar = document.createElement('span');
			bar.className = 'vtm-grok-bar';
			bar.style.setProperty('--score', String(p.score / 10));
			li.title = p.note;
			li.append(Object.assign(document.createElement('span'), { textContent: PART_LABEL[p.part] }), bar, Object.assign(document.createElement('span'), { textContent: `${p.score}/10` }));
			parts.append(li);
		}
		const problems = document.createElement('ul');
		problems.className = 'vtm-grok-problems';
		for (const p of verdict.problems.slice(0, 6)) {
			const li = document.createElement('li');
			li.append(Object.assign(document.createElement('strong'), { textContent: `${KIND_LABEL[p.kind]}, ${PART_LABEL[p.part].toLowerCase()}: ` }), p.detail);
			problems.append(li);
		}
		const earlier = run.verdicts.filter((v) => v.take !== run.take);
		const history = earlier.length ? note(earlier.map((v) => `Take ${v.take} scored ${v.score}.`).join(' ')) : null;
		$('vtm-grok-verdict').replaceChildren(score, note(verdict.summary), parts, ...(verdict.problems.length ? [problems] : []), ...(history ? [history] : []));
		const retakeBtn = $('vtm-grok-retake');
		retakeBtn.hidden = ok && verdict.score >= 80;
		retakeBtn.textContent = retakeLabel();
		retakeBtn.classList.toggle('vtm-btn--primary', !ok);
	}

	function renderCard() {
		$('vtm-grok-title').textContent = run.plan ? `${run.plan.name}${run.take > 1 ? `, take ${run.take}` : ''}` : run.move;
		$('vtm-grok-prompt').textContent = run.plan?.prompt ?? '';
		$('vtm-grok-plan').hidden = !run.plan;
		$('vtm-grok-verdict').replaceChildren(...($('vtm-grok-check').checked ? [] : [note('The check is off, so Grok has not compared the video with the animation.')]));
		$('vtm-grok-retake').hidden = $('vtm-grok-check').checked || !run.plan;
		$('vtm-grok-retake').textContent = retakeLabel();
		$('vtm-grok-save').hidden = !run.file;
		renderCosts();
	}

	function note(text) {
		return Object.assign(document.createElement('p'), { className: 'vtm-note', textContent: text });
	}

	// ------------------------------------------------------------------ wiring

	const samples = $('vtm-grok-samples');
	for (const move of SAMPLE_MOVES) {
		const b = Object.assign(document.createElement('button'), { type: 'button', className: 'vtm-avatar-chip', textContent: move });
		b.addEventListener('click', () => {
			$('vtm-grok-move').value = move;
			$('vtm-grok-move').focus();
		});
		samples.append(b);
	}
	$('vtm-source-grok').addEventListener('submit', start);
	$('vtm-grok-retake').addEventListener('click', retake);
	$('vtm-grok-recapture').addEventListener('click', () => captureClip());
	$('vtm-grok-save').addEventListener('click', saveClip);
	$('vtm-grok-quality').addEventListener('change', costLine);
	$('vtm-grok-check').addEventListener('change', costLine);
	$('vtm-grok-remember').addEventListener('change', () => {
		const key = normalizeKey($('vtm-grok-key').value);
		if (key) saveKey(key, $('vtm-grok-remember').checked);
		syncKeyUi();
	});
	$('vtm-grok-forget').addEventListener('click', () => {
		forgetKey();
		$('vtm-grok-key').value = '';
		syncKeyUi();
		$('vtm-grok-key').focus();
	});
	$('vtm-grok-key').addEventListener('input', () => showError(''));
	syncKeyUi();
	costLine();

	return {
		/** A capture that did not come from Grok replaces the result, so the card goes. */
		clear() {
			$('vtm-grok-card').hidden = true;
		},
	};
}

// ---------------------------------------------------------------------------
// The contact sheet Grok judges: moments of the video next to the avatar
// ---------------------------------------------------------------------------

function seekVideo(video, t) {
	return new Promise((resolve, reject) => {
		const done = () => {
			video.removeEventListener('seeked', done);
			video.removeEventListener('error', fail);
			resolve();
		};
		const fail = () => {
			video.removeEventListener('seeked', done);
			reject(new Error('the video could not be read back'));
		};
		video.addEventListener('seeked', done);
		video.addEventListener('error', fail, { once: true });
		video.currentTime = t;
	});
}

function drawFit(ctx, source, sw, sh, x, y, w, h) {
	const s = Math.min(w / sw, h / sh);
	const dw = sw * s;
	const dh = sh * s;
	ctx.drawImage(source, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

async function contactSheet({ stage, capture, file, trimStart, trimEnd }) {
	if (!stage || !file) throw new Error('there is no capture on stage to check');
	const url = URL.createObjectURL(file);
	const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto', src: url });
	try {
		await new Promise((resolve, reject) => {
			video.addEventListener('loadeddata', resolve, { once: true });
			video.addEventListener('error', () => reject(new Error('the video could not be read back')), { once: true });
		});
		const cellW = 320;
		const cellH = 180;
		const gap = 8;
		const label = 20;
		const cols = 2;
		const rows = Math.ceil(SHEET_MOMENTS / cols);
		const pairW = cellW * 2 + gap;
		const canvas = document.createElement('canvas');
		canvas.width = cols * pairW + (cols - 1) * 16 + 16;
		canvas.height = rows * (cellH + label + gap) + 8;
		const ctx = canvas.getContext('2d');
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.font = '600 13px system-ui, sans-serif';

		stage.loop.stop();
		const span = Math.max(0.1, trimEnd - trimStart);
		for (let i = 0; i < SHEET_MOMENTS; i++) {
			const t = trimStart + ((i + 0.5) / SHEET_MOMENTS) * span;
			const col = i % cols;
			const row = Math.floor(i / cols);
			const x = 8 + col * (pairW + 16);
			const y = 4 + row * (cellH + label + gap);
			ctx.fillStyle = '#111111';
			ctx.fillText(`#${i + 1}  ${t.toFixed(2)} s   video | avatar`, x, y + 14);
			await seekVideo(video, Math.min(t, Math.max(0, video.duration - 0.05)));
			ctx.fillStyle = '#000000';
			ctx.fillRect(x, y + label, cellW, cellH);
			drawFit(ctx, video, video.videoWidth, video.videoHeight, x, y + label, cellW, cellH);
			stage.seek(t);
			stage.draw();
			ctx.fillStyle = '#e9e9e9';
			ctx.fillRect(x + cellW + gap, y + label, cellW, cellH);
			drawFit(ctx, stage.canvas, stage.canvas.width, stage.canvas.height, x + cellW + gap, y + label, cellW, cellH);
		}
		const sheet = await new Promise((resolve, reject) =>
			canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('the check image could not be made'))), 'image/jpeg', 0.88),
		);
		const seen = capture?.performers?.[0]?.seen;
		return {
			sheet,
			measured: { seen: Number.isFinite(seen) ? seen : 1, flagged: capture?.checks?.length ?? 0 },
		};
	} finally {
		stage.loop.start();
		video.removeAttribute('src');
		video.load();
		URL.revokeObjectURL(url);
	}
}

