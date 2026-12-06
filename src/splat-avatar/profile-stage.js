// The profile stage for a saved splat avatar: its avatar page and the page of
// every agent that wears it (both render through avatar-page.js renderShell).
//
// <model-viewer> draws only the GLB's proxy mesh and ignores the
// THREEWS_splat_avatar payload, so a person's scan showed up there as a grey
// stand-in body. <agent-3d> mounts the Spark splat body from the same GLB, the
// way the creator previews it, so these pages use it instead.

// The four canonical clips every rigged splat avatar plays (the creator's
// result buttons in pages/splat-avatar.html offer the same set).
export const SPLAT_PROFILE_CLIPS = [
	['idle', 'Idle'],
	['walk', 'Walk'],
	['wave', 'Wave'],
	['dance', 'Dance'],
];

const esc = (s) =>
	String(s ?? '').replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
	);

/** True for an avatar record saved by the splat avatar creator. */
export function isSplatAvatarRecord(record) {
	return record?.source_meta?.kind === 'splat_avatar';
}

/**
 * Stage markup for a splat avatar. The GLB goes in as body=, not src=: src
 * accepts only URLs ending in a model extension, and a private avatar's proxy
 * URL ends in /glb. The bar and thought-bubble ids match the model-viewer stage,
 * so the page's chat bubble and control bar code work on either.
 */
export function splatStageMarkup({ glbUrl, name }) {
	return `
		<div class="av-stage-loading" id="av-stage-loading" role="status">Loading 3D scan…</div>
		<agent-3d
			id="av-splat"
			class="av-splat"
			body="${esc(glbUrl)}"
			aria-label="${esc(name)}, a 3D scan avatar"
			camera-controls
			auto-rotate="false"
			clip="idle"
			kiosk
		></agent-3d>
		<div class="av-splat-thought" aria-live="polite">
			<div class="av-thought-bubble" id="av-thought-bubble">
				<div class="av-thought-content" id="av-thought-content"></div>
			</div>
		</div>
		<div class="av-anim-bar" id="av-anim-bar" role="group" aria-label="Animation">
			<button class="av-anim-toggle" id="av-anim-toggle" type="button" hidden aria-label="Pause animation" aria-pressed="true"></button>
			<div class="av-anim-clips" id="av-anim-clips"></div>
		</div>`;
}

/**
 * Wire the stage built by splatStageMarkup: load the <agent-3d> element, offer
 * the canonical clips, and turn its ready and error events into the stage's
 * loading note and control bar.
 */
export async function mountSplatStage({ element, bar, clipsHost, toggle, loading, loadElement }) {
	if (toggle) toggle.hidden = true;
	const say = (text) => {
		if (loading?.isConnected) loading.textContent = text;
	};

	const buttons = SPLAT_PROFILE_CLIPS.map(([clip, label]) => {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'av-anim-clip';
		btn.dataset.clip = clip;
		btn.textContent = label;
		btn.addEventListener('click', () => {
			element.playClip?.(clip, { userInitiated: true });
			press(clip);
		});
		return btn;
	});
	const press = (clip) => {
		for (const b of buttons) {
			const on = b.dataset.clip === clip;
			b.setAttribute('aria-pressed', String(on));
			b.classList.toggle('is-active', on);
		}
	};
	clipsHost.replaceChildren(...buttons);
	press('idle');

	element.addEventListener('agent:ready', () => {
		loading?.remove();
		bar.setAttribute('data-visible', '1');
	});
	element.addEventListener('agent:error', (ev) => {
		// A failed chat send also emits agent:error; only a load failure belongs here.
		if (ev.detail?.phase === 'send') return;
		const why = ev.detail?.error?.message;
		say(`Couldn't load this scan avatar${why ? ` (${why})` : ''}. Reload the page to try again.`);
	});

	try {
		await loadElement();
	} catch (err) {
		say(`Couldn't load the 3D viewer${err?.message ? ` (${err.message})` : ''}. Reload the page to try again.`);
	}
}
