// Forge — text / image / multi-view → 3D generator (browser client).
import { readCachedCatalog, writeCachedCatalog } from './forge-catalog-cache.js';
// The slot markup below always carries the on-device check overlay, and its
// hide-until-preparing rule lives here, so the stylesheet loads with the page
// rather than with the lazily imported review dialog.
import './forge-photo-prep/review.css';
import { ensureModelViewerOrFallback } from './shared/model-viewer-loader.js';
import { resizedImageUrl } from './shared/image-url.js';
import { skeletonHTML, errorStateHTML, ensureStateKitStyles } from './shared/state-kit.js';
import {
	sleepUntilVisibleOrElapsed,
	createHiddenClock,
	waitUntilVisible,
	fetchJobStatus,
	nextBackoff,
} from './shared/resilient-poll.js';
import {
	RESUME_WINDOW_MS,
	createInflightStore,
	createRunGate,
	keepsInflight,
	newIdempotencyKey,
	postGenerationOnce,
	stillBeingMadeError,
} from './forge-inflight.js';
import { showSharePanel } from './shared/share.js';
import { guardSketchFile } from './forge-studio/sketch-guard.js';
import { stampGlbAttribution } from './shared/glb-attribution.js';
import { attachViewerGuard, noteViewerModel, whenModelShown } from './forge-viewer/viewer-guard.js';
import { attachViewerControls, homePolarFor } from './forge-viewer/viewer-controls.js';
import { exportFileName, prepareGlbDownload } from './forge-export-files.js';
import {
	t as ft,
	plural as fplural,
	formatNumber,
	formatSeconds,
	formatUsd,
	formatPercent,
	generateLabelText,
	onLocaleChange,
} from './forge-i18n.js';
import { modelMenuButton } from './model-menu.js';
import {
	primeTierPass,
	attachTierPass,
	getTierPass,
	getAccess,
	onGate,
	trackUpgradeConverted,
} from './three-access.js';
import { injectFestivePresets } from './shared/festive-presets.js';
import { renderLock, lockStateFromAccess } from './three-lock.js';
// The pay modal (src/forge-pay.js) loads when someone pays: payThenGenerate.
import { forgetPaidProof } from './shared/forge-paid-proofs.js';
import { renderQuote, ensureKept } from './forge-keep.js';
import { startForgeWallet, getConnectedWalletAddress } from './forge-wallet-lazy.js';
import { generateForgePrompt } from './forge-prompt-gen.js';
import { directorEnabled } from './forge-director-pref.js';
import { createForgeTimeline } from './forge-timeline.js';
import { createLaneTimings, describeRange, describeWait, announceFor, formatClock } from './forge-eta.js';
import { createWaitClock } from './forge-wait-clock.js';
import { createTabTitle } from './forge-tab-title.js';
import { announcePolite } from './forge-sr.js';
import { createCompare } from './forge-compare.js';
import { capturePosterFrame } from './forge-poster-frame.js';
import { initForgeDestinationPicker, rememberForgeDestination, storedForgeDestination } from './shared/forge-destination-picker.js';
import { openedFromShare } from './shared/share-beacon.js';
import { generateWithModly, modlyHasTiers, modlyTierParams } from './modly-local.js';
import { createModlyPanel, hostedFallbackFor, promoteModlyGlb, saveModlyResultToLibrary } from './forge-modly.js';
import {
	BROWSER_ENGINE_ID,
	BROWSER_MODEL_NAME,
	browserDownloadText,
	browserErrorCopy,
	browserProblemText,
	browserProgress,
	createBrowserEngine,
} from './forge-browser-engine.js';
import { createCopyGate, modelToCopy, NEEDS_PUBLIC_COPY } from './forge-copy-gate.js';
import { fetchTerritory, applyRegionNote, regionButtonTitle } from './forge-region.js';
import { engineFromQuery } from './forge-engine-link.js';
import { pickFallbackEngine, engineChoicesFrom } from './forge-engine-fallback.js';
import { byokUseNote, mountByokKeyField } from './shared/byok-key-ui.js';
import { mountSeedField } from './forge-seed-field.js';
import {
	PAGE_DEFAULT_ENGINE,
	PAGE_DEFAULT_TIER,
	PAGE_DEFAULT_ASPECT,
	controlStateFor,
	honoredRequest,
	madeWithSummary,
} from './forge-control-state.js';
import { rememberFromResponse } from './shared/forge-manage-tokens.js';
import { signedInForUploads, accountState, renderUploadSignIn, renderCreateSignIn, uploadSignInUrl, UPLOAD_SIGN_IN_SHORT } from './shared/upload-sign-in.js';
import { sharedCreationMiss } from './forge-shared-miss.js';
import { showSignInAction, clearSignInAction } from './forge-sign-in-action.js';
import { forgeAuthHref, installSignInDraftCapture, saveSignInDraft, takeSignInDraft, restoredDraftNote } from './forge-sign-in-return.js';
import { promptFromQuery } from './forge-entry-handoff.js';
import { createThrottlePanel } from './forge-throttle.js';
import { createLocalOffer } from './forge-local-offer.js';
import { createRecoveryAction, emptyStageLabel, jobFromRecord, recoveryFor } from './forge-recovery.js';
import { readFreeStatus } from './forge-free-status.js';
import { forgeErrorFromResponse, forgeJobFailedError, announceForgeError, forgeErrorDescriptor } from './forge-errors.js';
import { normalizeForgeImage } from './shared/forge-image-normalize.js';
import { uploadForgePhoto } from './shared/forge-upload-client.js';
import { createLineWaiter } from './forge-line-wait.js';
import { submitRefusal } from './forge-submit-refusal.js';
import { installKeyboardInset, prefersNativeShare, shareNatively, applyViewerPoster } from './forge-mobile.js';
import { brandForgeMax, FORGE_MAX_TITLE } from './forge-max-mode.js';
ensureStateKitStyles();
//
// Drives /api/forge. Three paths share one polling loop:
//   • Text → 3D — POST a prompt; FLUX paints a reference image, then TRELLIS
//     reconstructs the mesh.
//   • Image / multi-view → 3D — the user adds 1–4 photos of one object from
//     different angles. Each photo is uploaded straight to object storage via a
//     presigned URL (/api/forge-upload), then their public URLs are POSTed as
//     image_urls. With >1 view the backend fuses them (multi-view conditioning)
//     and reports how many views it used + which backend handled it.
//   • Sketch → 3D — one drawing + a required prompt naming what it depicts,
//     generated by the self-host TripoSG scribble engine (path: 'sketch').
//     The mode tab only appears when the catalog reports that engine live.
//
// State transitions are driven by real API responses; the only timer is the
// honest elapsed counter. Nothing fakes progress.

const POLL_INTERVAL_MS = 2500;
// Ceiling for a single reconstruction run, in foreground time. The server is the
// authority on when a job is over: it fails a job that has not finished within
// FORGE_JOB_HARD_TTL_MINUTES and says why (api/_lib/forge-job-deadline.js), so
// the page waits at least that long rather than abandon a job the server is
// still allowed to finish. Queue wait does not count either (see pollUntilDone).
const MAX_POLL_MS = RESUME_WINDOW_MS;
// Flaky-network budget for the status poll. A phone on a train drops sockets,
// and an edge node answers the occasional 502: neither means the generation
// died, because all real job state lives server-side. The poll absorbs
// transport failures with exponential backoff for as long as the run budget
// lasts, and wakes the moment the device is back online. After the grace
// window below the notice says plainly that the connection is down, but the
// poll never gives up on the job because of it.
const POLL_MAX_BACKOFF_MS = 20_000;
const POLL_TRANSPORT_GRACE_MS = 90_000;
// A tab that has been in the background this long stops polling entirely and
// asks again the moment it is shown. Nobody is watching it, and the server
// finishes the job and files it in the gallery whether or not a page asks.
const POLL_HIDDEN_PAUSE_MS = 60_000;
// One slot per reference view the server accepts (api/forge.js MAX_VIEWS = 6).
// MAX_VIEWS is derived from the labels so the slot grid, the pips, the "N of M
// views" copy, and the fill logic can never disagree about how many exist.
// Read through viewLabel(i): each entry resolves in the reader's language at
// the moment it is shown.
const VIEW_LABELS = [
	() => ft('forge.ui.view_front', 'Front'),
	() => ft('forge.ui.view_back', 'Back'),
	() => ft('forge.ui.view_left', 'Left'),
	() => ft('forge.ui.view_right', 'Right'),
	() => ft('forge.ui.view_top', 'Top'),
	() => ft('forge.ui.view_three_quarter', '3/4'),
];
const viewLabel = (i) => VIEW_LABELS[i]?.() ?? '';
const MAX_VIEWS = VIEW_LABELS.length;

const els = {
	form: document.getElementById('composer'),
	prompt: document.getElementById('prompt'),
	aspect: document.getElementById('aspect'),
	generate: document.getElementById('generate'),
	// Looked up on every read: the translation pass replaces the button's markup,
	// so a node captured once at load would be a detached copy in every locale
	// but English (tests/forge-i18n-coverage.test.js).
	get generateLabel() {
		return document.getElementById('generate-label');
	},
	examples: document.getElementById('examples'),
	stage: document.getElementById('stage'),
	modeSwitch: document.getElementById('mode-switch'),
	textPane: document.getElementById('text-pane'),
	imagePane: document.getElementById('image-pane'),
	// Your GPU (Modly) lane: the connect panel in the photos tab, the
	// "Feel free to leave" line it must hide (a local run stops with the tab),
	// and the explicit save row under a local result.
	modlyPanel: document.getElementById('modly-panel'),
	genLeaveHint: document.querySelector('#state-generating .gen-leave-hint'),
	modlySave: document.getElementById('modly-save'),
	modlySaveText: document.getElementById('modly-save-text'),
	modlySaveBtn: document.getElementById('modly-save-btn'),
	modlySaveSkip: document.getElementById('modly-save-skip'),
	browserUse: document.getElementById('browser-engine-use'),
	browserNote: document.getElementById('browser-engine-note'),
	viewsGrid: document.getElementById('views-grid'),
	fileInput: document.getElementById('view-file-input'),
	imagePrompt: document.getElementById('image-prompt'),
	sketchPane: document.getElementById('sketch-pane'),
	sketchGrid: document.getElementById('sketch-grid'),
	sketchFileInput: document.getElementById('sketch-file-input'),
	drawSketchBtn: document.getElementById('draw-sketch-btn'),
	sketchGuardNote: document.getElementById('sketch-guard-note'),
	sketchPrompt: document.getElementById('sketch-prompt'),
	states: {
		empty: document.getElementById('state-empty'),
		generating: document.getElementById('state-generating'),
		result: document.getElementById('state-result'),
		error: document.getElementById('state-error'),
		unconfigured: document.getElementById('state-unconfigured'),
	},
	genPreview: document.getElementById('gen-preview'),
	genMeta: document.getElementById('gen-meta'),
	genNote: document.getElementById('gen-note'),
	genProgress: document.getElementById('gen-progress'),
	genProgressFill: document.getElementById('gen-progress-fill'),
	// Named stage timeline + the cold-start warming card. Both are rendered by
	// src/forge-timeline.js from real /api/forge signals only.
	genStages: document.getElementById('gen-stages'),
	genWarming: document.getElementById('gen-warming'),
	cancel: document.getElementById('cancel'),
	viewer: document.getElementById('viewer'),
	viewerShell: document.getElementById('viewer-shell'),
	cinema: document.getElementById('cinema'),
	resultLabel: document.getElementById('result-label'),
	resultCreator: document.getElementById('result-creator'),
	resultViews: document.getElementById('result-views'),
	resultQuality: document.getElementById('result-quality'),
	resultMade: document.getElementById('result-made'),
	resultQualityRetry: document.getElementById('result-quality-retry'),
	verdict: document.getElementById('verdict'),
	download: document.getElementById('download'),
	quote: document.getElementById('forge-quote'),
	materialize: document.getElementById('materialize-it'),
	printIt: document.getElementById('print-it'),
	again: document.getElementById('again'),
	refine: document.getElementById('refine'),
	refineLabel: document.getElementById('refine-label'),
	retry: document.getElementById('retry'),
	errorLanes: document.getElementById('error-lanes'),
	viewsCounter: document.getElementById('views-counter'),
	viewsCounterText: document.getElementById('views-counter-text'),
	viewsPips: document.getElementById('views-pips'),
	pixal3dPanel: document.getElementById('pixal3d-panel'),
	pixal3dFillSides: document.getElementById('pixal3d-fill-sides'),
	// Inside the translated sketch hint: looked up on read for the same reason.
	get sketchReqTag() {
		return document.getElementById('sketch-req-tag');
	},
	generateAnyway: document.getElementById('generate-anyway'),
	refineLocally: document.getElementById('refine-locally'),
	errorTitle: document.getElementById('error-title'),
	errorMessage: document.getElementById('error-message'),
	emptyStarters: document.getElementById('empty-starters'),
	rollForge: document.getElementById('roll-forge'),
	forgeShareBtn: document.getElementById('forge-share-btn'),
	segmentBtn: document.getElementById('forge-segment-btn'),
	openInComposer: document.getElementById('open-in-composer'),
	irlBtn: document.getElementById('forge-irl-btn'),
	categoryPicker: document.getElementById('forge-category-picker'),
	destinationPicker: document.getElementById('forge-destination-picker'),
	destinationStatus: document.getElementById('forge-destination-status'),
	savedChip: document.getElementById('result-saved'),
	finishedAway: document.getElementById('result-away'),
	resultVisibility: document.getElementById('result-visibility'),
	creations: document.getElementById('creations'),
	creationsGrid: document.getElementById('creations-grid'),
	creationsCount: document.getElementById('creations-count'),
	// Quality tier + generation engine + BYOK key.
	tier: document.getElementById('tier'),
	tierNote: document.getElementById('forge-tier-note'),
	// Persistent inline hint under the Quality row — advertises that High is a
	// $THREE holder feature (toggled locked/unlocked by the live access read).
	holderNote: document.getElementById('fq-holder-note'),
	engine: document.getElementById('engine'),
	byokRow: document.getElementById('byok-row'),
	byokLabel: document.getElementById('byok-label'),
	byokHint: document.getElementById('byok-hint'),
	providerKey: document.getElementById('provider-key'),
	estimate: document.getElementById('estimate'),
	// Holder free-quota perk line + the Forge-local wallet-connect chip (Part A).
	perkRow: document.getElementById('forge-perk-row'),
	perkLine: document.getElementById('forge-perk-line'),
	connectBtn: document.getElementById('connect-wallet-btn'),
};

let aspectRatio = PAGE_DEFAULT_ASPECT;
let elapsedTimer = null;
// The running wait's two clocks (time since the click, time on the GPU lane; see
// src/forge-wait-clock.js), and a handle to repaint the meter on demand.
const waitClock = createWaitClock();
let elapsedRetick = null;
let pollAbort = false;
let mode = 'text'; // 'text' | 'image' | 'sketch' — input mode (prompt vs photos vs drawing)
let lastJob = null; // { prompt, imageUrls, seed }: for retry and refine

// Every user-initiated generation is stamped with a random seed, which then
// rides along on every replay of that same job (Refine, Retry, an automatic
// lane hop, "Generate anyway"). It is what makes Refine actually refine.
//
// Without it, bumping a draft to Standard re-ran the text lane from scratch: a
// NEW reference image off the same prompt, and therefore a different object.
// The user asked for "this model, better" and got "another model, better",
// which is the one thing a refine must never do. /api/forge threads the seed
// through the reference-image stage as well as reconstruction (api/forge.js
// seedReferenceImage), so replaying it reproduces the same subject and the tier
// bump is the only variable that moved.
//
// A fresh submit always mints a new one, so "Make another" on the same prompt
// still explores instead of returning the identical model.
const SEED_MAX = 2 ** 32 - 1;
function mintSeed() {
	if (globalThis.crypto?.getRandomValues) {
		return globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
	}
	return Math.floor(Math.random() * SEED_MAX);
}
// The seed field (src/forge-seed-field.js): empty mints a fresh seed per submit
// as above; a typed seed locks every submit to it. Junk is refused before any
// request (or payment) goes out.
const seedField = mountSeedField({
	input: document.getElementById('forge-seed'),
	msg: document.getElementById('forge-seed-msg'),
});
// Automatic engine hops taken for the current submission (lane_failed → switch
// to the first suggested backup and re-run). Budget of 1 per user submit; the
// server's own poll-time failover already walked the async lanes before this.
let autoLaneHops = 0;
let currentCreationId = null;
// The rows currently rendered in "Your creations", kept so a delete can drop
// one card in place (count, compare state, empty state) without a refetch.
let galleryCreations = [];
// The quality tier the on-screen result was produced at — drives the "Refine"
// affordance, which re-runs the same job exactly one tier higher.
let currentResultTier = null;
// The GLB currently shown in the viewer (set on every result). Lets the
// rate-limit state know a model exists to refine locally as a fallback.
let lastShownGlb = '';
// Your GPU lane. `modly` is the connect panel (src/forge-modly.js); `localRun`
// is the generation in flight on the user's machine, whose real percent and
// step text drive the meter; `localResult` is the local model on screen.
let modly = null;
let localRun = null;
let localResult = null;
// The "This browser" engine (src/forge-browser-engine.js), and whether the
// visitor picked it: the choice outlives a trip to another tab.
let browserEngine = null;
let browserChosen = false;
let browserReasonAsked = false; // pressed on a device that cannot run it
// Asks before a model that is only on this computer gets a copy on three.ws.
let copyGate = null;

// Quality tiers, lowest → highest. Refine walks one step up this ladder.
const TIER_ORDER = ['draft', 'standard', 'high'];
const TIER_LABELS = {
	get draft() {
		return ft('forge.draft', 'Draft');
	},
	get standard() {
		return ft('forge.standard', 'Standard');
	},
	get high() {
		return ft('forge.ui.tier_high', 'High');
	},
};
function nextTierAfter(tier) {
	const i = TIER_ORDER.indexOf(tier);
	return i >= 0 && i < TIER_ORDER.length - 1 ? TIER_ORDER[i + 1] : null;
}

// Generation route + quality. `genPath` is the task's image|geometry axis;
// `genBackend` names the provider; both come from the selected engine button.
// The catalog (tiers + backends + cost/time matrix) is fetched once on load.
let catalog = null;
// Live backend health (/api/forge?health) — probed upstream auth/quota, not
// just env presence. Null until the probe returns; the buttons render
// optimistically from the catalog and tighten when health lands.
let health = null;
// Engines the server refuses for this visitor's region (GET /api/forge?territory,
// plus any lane a region_restricted 403 named). Disabled in the picker.
let restrictedEngines = new Set();
// Whether the server resolved this visitor's country: true, false, or null when
// it did not say. Decides how the region note is worded (never asserts a region
// it did not resolve).
let territoryResolved = null;
let selectedTier = PAGE_DEFAULT_TIER;
// What the composer submits before the catalog has rendered an engine button:
// no backend, so the server's own default lane serves it.
const DEFAULT_ENGINE = PAGE_DEFAULT_ENGINE;
let selectedEngine = { ...DEFAULT_ENGINE };
// Once the user deliberately picks an engine we stop auto-selecting the
// catalog's per-tier default (e.g. the free NVIDIA lane on draft) under them.
let userPickedEngine = false;
// BYOK key held only in memory for this session — sent per request, never stored
// by the page. Signed-in users can instead save it server-side in Account.
let providerKey = '';

// Cinema mode — distraction-free fullscreen turntable for recording/sharing.
// Toggled by the result-bar button or F; Esc always exits. Rotation slows so
// the loop reads as deliberate, not busy.
let cinemaOn = false;
function setCinema(on) {
	if (!els.cinema || on === cinemaOn) return;
	cinemaOn = on;
	els.states.result.classList.toggle('is-cinema', on);
	document.body.classList.toggle('forge-cinema', on);
	els.cinema.setAttribute('aria-pressed', String(on));
	els.viewer.setAttribute('rotation-per-second', on ? '10deg' : '18deg');
}

// Inline key glyph appended to BYOK engine buttons. Stroke = currentColor so it
// tracks the button's text color through hover/selected/disabled states.
const ENGINE_KEY_SVG =
	'<svg class="eng-key" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3 21 2"/><path d="m15 7 3 3"/><path d="m18 4 3 3"/></svg>';

// Inline "FREE" pill appended to zero-cost engine buttons (catalog `free:true`).
// The free lanes are named by engine like every other button; this pill, not
// the label, is what marks them free, so two free lanes never both read "Free".
const engineFreePill = () => `<span class="eng-free" aria-hidden="true">${ft('forge.ui.free_badge', 'FREE')}</span>`;

// Short engine labels for the picker buttons, keyed by backend id. Free lanes
// carry the FREE pill above, so they are labelled by engine name like the rest.
const ENGINE_LABELS = {
	nvidia: 'NVIDIA',
	huggingface: 'Hunyuan3D',
	get trellis() {
		return ft('forge.ui.engine_fast', 'Fast');
	},
	trellis2: 'TRELLIS.2',
	trellis_selfhost: 'TRELLIS',
	modly: 'Modly TripoSG',
	modly_hunyuan: 'Modly Hunyuan',
	meshy: 'Meshy',
	tripo: 'Tripo',
	rodin: 'Rodin',
	stability: 'Stability',
	replicate_byok: 'Replicate',
	hunyuan3d: 'Hunyuan3D',
	get browser() {
		return ft('forge.ui.engine_browser', 'This browser');
	},
	triposg: 'TripoSG',
	// Pixal3D fuses every reference photo pixel-aligned instead of hallucinating
	// unseen sides from one view: "Match my photo" is what that buys the user,
	// not the vendor name.
	get pixal3d() {
		return ft('forge.ui.engine_pixal3d', 'Match my photo');
	},
	// AniGen hands back a GLB that already carries a skeleton and skin weights:
	// the result is drivable immediately, no separate rigging call needed.
	get anigen() {
		return ft('forge.ui.engine_anigen', 'Rig on generate');
	},
	// PartCrafter decodes named, separable part meshes in one pass instead of
	// one fused shape: the result opens directly in Restyle Studio's part picker.
	get partcrafter() {
		return ft('forge.ui.engine_partcrafter', 'Editable parts');
	},
};

// Where to mint a key per BYOK provider, keyed by the backend's `byok` name.
// Mirrors the canonical registry in api/_lib/provider-keys.js (BYOK_PROVIDERS)
// and the Account key manager (dashboard-next/pages/account.js) — keep in sync.
const KEY_HINTS = {
	meshy: { label: 'Meshy AI', url: 'https://www.meshy.ai/settings/api' },
	tripo: { label: 'Tripo AI', url: 'https://platform.tripo3d.ai/api-keys' },
	rodin: { label: 'Rodin (Hyper3D)', url: 'https://developer.hyper3d.ai' },
	stability: { label: 'Stability AI', url: 'https://platform.stability.ai/account/keys' },
	replicate: { label: 'Replicate', url: 'https://replicate.com/account/api-tokens' },
};

// One entry per reference-view slot. `state` drives the slot's rendered region;
// `url` is the durable public URL (what we send); `objectUrl` is the local
// preview blob, revoked when the slot is cleared.
const slots = VIEW_LABELS.map(() => ({
	state: 'empty',
	url: null,
	objectUrl: null,
	errorMsg: '',
}));

// 'local' is a photo added for the "This browser" engine: ready to build from,
// and never uploaded. It holds the photo (`file`) and its cutout.
const hasPhoto = (s) => s.state === 'uploaded' || s.state === 'uploading' || s.state === 'preparing' || s.state === 'local';
const photoReady = (s) => s.state === 'uploaded' || s.state === 'local';

// Most engines fuse up to MAX_VIEWS (6). Pixal3D's "Match my photo" lane caps
// at 4 (its worker only knows front/back/left/right, slots 0-3, the same
// four labels this grid already uses first) and the catalog is the only
// source of that number, never a hardcoded second constant here.
function activeMaxImages() {
	// The in-browser engine builds from one photo.
	if (selectedEngine.browser) return 1;
	const b = catalog?.backends?.find((x) => x.id === selectedEngine.backend);
	const declared = Number(b?.max_images) > 0 ? Number(b.max_images) : MAX_VIEWS;
	// Never exceed the slot grid itself: a backend can only tighten the cap,
	// not widen it past the array nextFreeAfter/firstFreeSlot scan.
	return Math.min(declared, MAX_VIEWS);
}

function slotEnabled(i) {
	return i < activeMaxImages();
}

// Drop every slot beyond the active engine's cap so a switch from a 6-view
// engine to Pixal3D never silently ships a 400 for photos the user can still
// see sitting in the grid.
function pruneSlotsOverCap() {
	// The in-browser engine reads one photo, but dropping the others here would
	// make a look at it cost the visitor their photos: they wait, dimmed.
	if (selectedEngine.browser) return;
	const cap = activeMaxImages();
	for (let i = cap; i < slots.length; i++) {
		if (slots[i].state !== 'empty') clearSlot(i);
	}
}

// File picker target: the slot index the picker was opened for, or null to fill
// from the first free slot.
let pickerTarget = null;

// Sketch mode input — one drawing, same lifecycle as a view slot.
const sketch = { state: 'empty', url: null, objectUrl: null, errorMsg: '' };

// Stable handle for this browser, sent on every request as the x-forge-client
// header and hashed on the server. Making a model needs an account, which owns
// it. This id also scopes the gallery, so models made in this browser before the
// account requirement still show up here.
const CLIENT_ID = (() => {
	const KEY = 'forge:cid';
	try {
		let id = localStorage.getItem(KEY);
		if (!id) {
			id =
				crypto?.randomUUID?.() ||
				`c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
			localStorage.setItem(KEY, id);
		}
		return id;
	} catch {
		// Private mode / storage blocked — fall back to an ephemeral per-load id.
		return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
	}
})();

// `x-witness: handled` tells the session recorder (packages/witness) that this
// page renders a designed state for every status /api/forge can answer with: a
// rate limit, a lane failure, a storage outage. Without it the recorder counts
// each of those as an unhandled failure and the companion interrupts with
// "something just broke, want to report it?" ON TOP of the recovery buttons the
// page is already showing, which at 320px literally covered Try again. The call
// is still recorded, it just stops triggering that offer.
const CLIENT_HEADERS = { 'x-forge-client': CLIENT_ID, 'x-witness': 'handled' };

// Leave-the-page continuity (src/forge-inflight.js). The generation is
// recorded BEFORE its POST goes out, with the exact request and the
// Idempotency-Key it is sent under, and gains its job id when the POST answers.
// A reload, a closed and reopened tab, or a second tab asking for the same
// thing resends that request under that key, and the server answers with the
// first job instead of starting another; once the job id is known, returning to
// /forge inside RESUME_WINDOW_MS simply polls it again. Cleared on completion,
// a terminal failure, or cancel. Even a user who never comes back is covered:
// the server-side finalizer (api/cron/forge-finalize.js) completes the row into
// their gallery and notifies signed-in creators.
const inflightStore = createInflightStore();
// One generation per tab at a time, whatever the input: a double click, a held
// Enter key, the pay-then-generate flow, or a resume on load.
const runGate = createRunGate();

function saveInflight(job, label) {
	inflightStore.attachJob(job, { label });
}

function readInflight() {
	return inflightStore.read();
}

function clearInflight() {
	inflightStore.clear();
}

const REDUCED_MOTION =
	typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
// Chrome applies the reduced motion preference to CSS scrolling but not to a
// script's behavior:'smooth', so every scroll the page starts reads this.
const SCROLL_BEHAVIOR = REDUCED_MOTION ? 'auto' : 'smooth';

function showState(name) {
	// The 3D viewer only exists in the generating/result states, and the CDN
	// bundle is 955 KB, so it is fetched the first time the page heads there
	// rather than on arrival (see the head of pages/forge.html). Fire and
	// forget: #viewer reads its attributes when the element finally upgrades,
	// and the loader has its own CDN failover and error state.
	if (name === 'generating' || name === 'result') {
		ensureModelViewerOrFallback(els.states.result || document);
	}
	for (const [key, node] of Object.entries(els.states)) {
		node.classList.toggle('is-hidden', key !== name);
	}
	tabTitle.show(name, els.errorTitle?.textContent);
	// Leaving the result state always leaves cinema mode with it.
	if (name !== 'result' && cinemaOn) setCinema(false);
}

// Bring the stage (the panel that holds the timeline, the viewer and the error
// states) into view when the page has just switched what it is showing there.
//
// On a wide screen the composer and the stage sit side by side and the stage is
// already on screen, so scrolling would be a pointless jolt. Below the layout's
// breakpoint they stack, and the stage starts a full viewport BELOW the Generate
// button: pressing Generate on a phone used to leave the user staring at the
// engine picker while the whole live timeline played out off-screen. So: scroll
// only when the stage genuinely is not in view, and respect a reduced-motion
// preference by jumping instead of animating.
function revealStage() {
	const el = els.stage;
	if (!el || typeof el.getBoundingClientRect !== 'function') return;
	const rect = el.getBoundingClientRect();
	const viewport = window.innerHeight || document.documentElement.clientHeight || 0;
	if (!viewport) return;
	// "In view" means its top edge is inside the upper two thirds of the window,
	// which is where a side-by-side stage always is and a stacked one never is.
	if (rect.top >= 0 && rect.top < viewport * 0.66) return;
	const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
	el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
}

// Human label for a backend id, from the short-label map or the live catalog.
function engineLabel(id) {
	if (!id) return ft('forge.ui.engine_fallback_label', 'the engine');
	if (isModlyEngine(id)) return modlyEngineLabel(id);
	if (id === BROWSER_ENGINE_ID) return ft('forge.ui.engine_browser', 'This browser');
	return ENGINE_LABELS[id] || catalog?.backends?.find((b) => b.id === id)?.label || id;
}

// The generation stage timeline. It owns the reference preview, the named
// stages, and the cold-start warming card inside #state-generating; every
// transition it renders comes from a real /api/forge response (see the module
// header for the signal→stage map).
const timeline = createForgeTimeline({
	list: els.genStages,
	preview: els.genPreview,
	warming: els.genWarming,
	engineLabel,
});

// The waiting line in front of the image step (src/forge-line-wait.js): holds
// this person's place while the shared step is saturated and hands back on
// their turn. Checks in with the same identity the submit carries.
const lineWaiter = createLineWaiter({
	panel: els.states.generating,
	headers: () => ({ ...CLIENT_HEADERS }),
});

// Side-by-side compare over the creations gallery. It stays dormant until the
// gallery holds two models with a GLB, so a first-time visitor never sees a
// control that cannot do anything.
const compare = createCompare({ engineLabel, clientHeaders: CLIENT_HEADERS, onChoose: (c) => (openCreation(c), els.viewer) });

// Lane-switch notice in the generating panel: makes a mid-flight engine
// failover (server poll-time redispatch, or the client's own automatic retry
// hop) visible instead of silent. Empty text hides the line.
function setLaneNote(text) {
	if (!els.genNote) return;
	els.genNote.textContent = text || '';
	els.genNote.classList.toggle('is-hidden', !text);
}

// Set by the automatic lane-hop retry just before it re-runs the job, consumed
// by run() when it resets the generating panel, so the notice survives the
// panel reset that a re-run performs.
let pendingLaneNote = '';

// Measured lane timings (p50 and p95 of finished jobs) from the public
// /api/nvidia/stats endpoint. They replace the catalog's hand-set ETA wherever a
// lane has enough history; when the request fails the catalog figure is used and
// worded as an estimate. Loaded once the catalog is, and again on every
// generation (the cache makes that free), so a visible estimate line repaints
// when the numbers land.
const laneTimings = createLaneTimings();
laneTimings.onChange(() => updateEstimate());

// The tab title follows the generation: running with the real elapsed clock,
// then done or stopped. See src/forge-tab-title.js.
const tabTitle = createTabTitle(document);

// The typical end-to-end time for the current engine+tier, straight from the
// catalog's real estimate matrix (estimateEtaSeconds). Null when no catalog or
// estimate exists — the meter then runs indeterminate rather than inventing a
// duration. Only the fallback: a measured lane timing wins (see describeWait).
function currentEtaSeconds() {
	// Once the job is accepted the server's own estimate wins: it names the lane
	// that actually ran and widens for a cold worker, which the catalog matrix
	// (always warm, always the requested lane) cannot know.
	const served = timeline.etaSeconds();
	if (Number(served) > 0) return Number(served);
	return warmEtaFor(selectedEngine.backend, selectedEngine.path, selectedTier);
}

// The catalog's warm estimate for a lane. Also the baseline the cold-start
// budget is measured against: (server ETA for a cold job) - (this) is the real
// boot allowance the warming card counts down.
function warmEtaFor(backendId, path, tierId) {
	if (!catalog) return null;
	const backend = catalog.backends?.find((b) => b.id === backendId);
	const est = (backend?.estimates?.[path] || []).find((e) => e.tier === tierId);
	return Number(est?.eta_seconds) > 0 ? Number(est.eta_seconds) : null;
}

function setProgress(pct) {
	if (!els.genProgress) return;
	const clamped = Math.max(0, Math.min(100, pct));
	if (els.genProgressFill) els.genProgressFill.style.width = `${clamped}%`;
	els.genProgress.setAttribute('aria-valuenow', String(Math.round(clamped)));
}

// The wait has no percentage the server can stand behind: the workers report
// queued and running, nothing in between. So while a job runs the bar is an
// indeterminate "working" indicator (a progressbar with no aria-valuenow), and
// the only way it ever shows a value is the finished GLB (100) or a local
// engine that reports a real percent.
function setIndeterminate(on) {
	if (!els.genProgress) return;
	els.genProgress.dataset.indeterminate = String(on);
	if (on) els.genProgress.removeAttribute('aria-valuenow');
}

// What the wait meter last told a screen reader, so only a change is spoken.
let waitPhase;
// A cold worker's measured boot: the lane seconds at which this job's cold flag
// first cleared, so the build after it is judged against the lane range on its
// own (see describeWait's bootS).
let waitWasCold = false;
let waitBootS = 0;

// `resumed` ({ waitedS, onLane }) backdates the clocks for a generation picked
// up again, so the elapsed line stays honest about how long it has really run.
function startElapsed(resumed = null) {
	if (resumed) waitClock.resume(resumed.waitedS, { onLane: resumed.onLane });
	else waitClock.start();
	stopElapsed();
	waitPhase = undefined;
	waitWasCold = false;
	waitBootS = 0;
	laneTimings.load();
	// Reset the meter to a clean running state for this job.
	if (els.genProgress) {
		els.genProgress.dataset.done = 'false';
		els.genProgress.dataset.over = 'false';
	}
	setIndeterminate(true);
	const tick = () => {
		const s = waitClock.totalS();
		tabTitle.running(s);
		// A run on the user's own GPU reports a real percent and step, so the
		// meter shows exactly that instead of an estimate.
		if (localRun) {
			timeline.tick(s);
			paintLocalProgress(s);
			return;
		}
		// The lane range and the boot allowance are both measured from when the job
		// reached its lane, so they are judged on the lane clock, never on the time
		// the director and the reference image took before it.
		const lane = waitClock.laneS();
		const cold = timeline.isCold();
		if (cold) waitWasCold = true;
		else if (waitWasCold && !waitBootS && lane !== null) waitBootS = lane;
		timeline.tick(lane ?? 0);
		// The range comes from what the serving lane actually did (measured p50 and
		// p95), re-read every tick because the lane can change under a failover.
		// With no measurement it falls back to the server's own ETA for the job,
		// worded as an estimate. Nothing here moves the bar: it only travels.
		const wait = describeWait({
			elapsedS: lane,
			timing: laneTimings.timing(timeline.backend()),
			catalogEtaS: currentEtaSeconds(),
			cold,
			coldAllowanceS: timeline.coldSeconds(),
			bootS: waitBootS,
		});
		setIndeterminate(true);
		if (els.genProgress) els.genProgress.dataset.over = String(wait.over);
		const say = announceFor(wait.phase, waitPhase);
		waitPhase = wait.phase;
		if (say) announcePolite(say);
		const elapsed = ft('forge.ui.elapsed_html', 'Elapsed <strong>{{time}}</strong>', { time: formatClock(s) });
		els.genMeta.innerHTML = wait.text ? `${elapsed} · ${wait.text}` : elapsed;
	};
	tick();
	elapsedRetick = tick;
	elapsedTimer = window.setInterval(tick, 1000);
}

// Fold the server's age of this job into the meter. `elapsed_seconds` on every
// non-terminal poll frame is measured from the creation row, which exists only
// once the lane accepted the job, so it anchors the lane clock; the Elapsed
// readout is only ever pushed forward by it (src/forge-wait-clock.js).
function anchorElapsed(serverElapsedS, { laneChanged = false } = {}) {
	if (!elapsedTimer) return;
	if (waitClock.anchor(serverElapsedS, { laneChanged })) elapsedRetick?.();
}

// Snap the meter to a finished, successful state — the only path to 100%.
function markProgressDone() {
	if (els.genProgress) {
		els.genProgress.dataset.indeterminate = 'false';
		els.genProgress.dataset.over = 'false';
		els.genProgress.dataset.done = 'true';
		setProgress(100);
	}
	// The model is finished: say so in the tab title and, politely, to a screen
	// reader. This is the one path every successful generation goes through.
	tabTitle.done();
	announcePolite(ft('forge.ui.model_ready_announce', 'Your model is ready.'));
}

function stopElapsed() {
	elapsedRetick = null;
	if (elapsedTimer) {
		window.clearInterval(elapsedTimer);
		elapsedTimer = null;
	}
}

// ── Pre-submit progress watch ────────────────────────────────────────────────
// POST /api/forge is ONE long request: the art-director pass, the reference-view
// synthesis and (on the fusing lane) the turnaround views all complete inside
// it. Without a second channel the stage list could only report "art-directing
// your prompt" for that whole window, and the reference image the user is really
// waiting to watch appear arrived at the very END of it, with the job id.
//
// So the server records a crumb the moment each of those milestones genuinely
// finishes (api/_lib/forge-progress.js), keyed by a trace id this browser mints,
// and this poll reads them while the POST is still open. Every transition it
// causes is still a real server signal, never a timer. It is also completely
// optional: a poll that answers with nothing (no Redis, a different instance, an
// older deployment) leaves the panel behaving exactly as it did before.
const PROGRESS_POLL_MS = 2500;
let progressWatch = null;

function mintProgressId() {
	const raw =
		typeof crypto?.randomUUID === 'function'
			? crypto.randomUUID()
			: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
	// The server accepts 16-64 url-safe characters; a UUID with its dashes removed
	// sits comfortably inside that and stays a single token in a query string.
	return raw.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 48);
}

function stopProgressWatch() {
	if (!progressWatch) return;
	progressWatch.stopped = true;
	window.clearTimeout(progressWatch.timer);
	try {
		progressWatch.controller?.abort();
	} catch {
		// An already-settled fetch has nothing to abort.
	}
	progressWatch = null;
}

function startProgressWatch(traceId) {
	stopProgressWatch();
	if (!traceId) return;
	const watch = { stopped: false, timer: 0, controller: null };
	progressWatch = watch;
	const poll = async () => {
		if (watch.stopped) return;
		watch.controller = typeof AbortController === 'function' ? new AbortController() : null;
		try {
			const res = await fetch(`/api/forge?progress=${encodeURIComponent(traceId)}`, {
				headers: CLIENT_HEADERS,
				signal: watch.controller?.signal,
			});
			if (!watch.stopped && res.ok) {
				const data = await res.json().catch(() => null);
				if (Array.isArray(data?.progress) && data.progress.length) timeline.applyProgress(data.progress);
			} else if (!res.ok && res.status !== 429) {
				// This deployment does not serve the progress channel (or refused the
				// trace). One answer is enough to know that: keep polling and we would
				// just fill the console with the same failure for the whole request.
				stopProgressWatch();
				return;
			}
		} catch {
			// A dropped progress poll is invisible on purpose: the submit response
			// carries every one of these facts a moment later regardless.
		}
		if (watch.stopped) return;
		watch.timer = window.setTimeout(poll, PROGRESS_POLL_MS);
	};
	watch.timer = window.setTimeout(poll, PROGRESS_POLL_MS);
}

function setBusy(busy) {
	els.generate.dataset.busy = busy ? '1' : '0';
	els.generate.disabled = busy;
	els.generateLabel.textContent = busy ? ft('forge.ui.forging', 'Forging…') : generateLabelText();
	// When returning to idle, re-assert the High-tier $THREE gate (if active) so a
	// finished/cancelled job doesn't leave the Generate button enabled for a tier
	// the user can't use.
	if (!busy) applyHighGate();
}

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}


// Mode switching --------------------------------------------------------------

function setMode(next) {
	if (next !== 'text' && next !== 'image' && next !== 'sketch') return;
	mode = next;
	els.textPane.classList.toggle('is-hidden', mode !== 'text');
	els.imagePane.classList.toggle('is-hidden', mode !== 'image');
	els.sketchPane?.classList.toggle('is-hidden', mode !== 'sketch');
	els.examples.classList.toggle('is-hidden', mode !== 'text');
	// Both engines on the visitor's computer build from a photo, never a drawing.
	els.modlyPanel?.classList.toggle('is-hidden', mode === 'sketch');
	if (els.modlyPanel) els.modlyPanel.dataset.tab = mode;
	// Leaving the photos tab leaves the in-browser engine behind: the tier's own
	// default takes over there, and the choice is put back on return.
	if (mode !== 'image' && selectedEngine.browser) userPickedEngine = false;
	for (const b of els.modeSwitch.querySelectorAll('button')) {
		const sel = b.dataset.mode === mode;
		b.setAttribute('aria-selected', String(sel));
		// Roving tabindex: only the active tab is in the tab order; the rest are
		// reached with the arrow keys (see the keydown handler), per the ARIA
		// tabs pattern.
		b.tabIndex = sel ? 0 : -1;
	}
	// Sketch serves through its own engine set (TripoSG) — rebuild the selector
	// so each mode only offers engines that can actually take its input.
	refreshEnginePicker();
	if (mode === 'image' && browserChosen) selectBrowserButton();
	reflectBrowserPanel();
	updateAspectVisibility();
	const emptyLabel = els.states.empty?.querySelector('.forge-empty-label');
	if (emptyLabel) {
		const { key, text } = emptyStageLabel(mode);
		emptyLabel.dataset.i18n = key;
		emptyLabel.textContent = text;
	}
	// The estimate caption is tab-aware (text → "renders a preview"; photos →
	// "builds from your reference photos"), so refresh it when the tab changes
	// even if the selected engine stays put.
	updateEstimate();
	if (mode === 'text') els.prompt.focus();
	if (mode === 'sketch' && sketch.state === 'empty') sketchSlotEl()?.focus();
}

// Aspect ratio only shapes the synthesized reference image — irrelevant when
// the user supplies their own photos OR uses the geometry-first path (which
// never paints an intermediate image).
function updateAspectVisibility() {
	const state = controlStateFor({ backend: selectedEngine.backend, label: engineLabel(selectedEngine.backend), mode });
	els.aspect?.classList.toggle('is-hidden', !(state.aspectVisible && selectedEngine.path === 'image'));
	applyLaneControls(state);
}

// Lock what the selected engine cannot honor, with the reason the API would
// give, so the composer never builds a request the API refuses
// (src/forge-control-state.js holds the rules, api/_lib/forge-controls.js the record).
function applyLaneControls(state) {
	const tooHeavy = (tier) => Boolean(selectedEngine.browser) && !browserEngine.tiers.includes(tier);
	const unavailable = (tier) => (state.tierLocked && tier !== PAGE_DEFAULT_TIER) || tooHeavy(tier);
	for (const b of els.tier?.querySelectorAll('button[data-tier]') || []) b.disabled = unavailable(b.dataset.tier);
	if (els.tierNote) {
		const reason = tooHeavy('high')
			? ft('forge.ui.browser_high_memory', 'High needs a computer with 8 GB of memory or more.')
			: state.tierReason;
		els.tierNote.hidden = !reason;
		els.tierNote.textContent = reason;
	}
	if (unavailable(selectedTier)) selectTier(PAGE_DEFAULT_TIER);
	seedField.setDisabled(state.seedReason);
	if (els.imagePrompt) els.imagePrompt.placeholder = state.guidancePlaceholder;
}

// Quality tier + engine ------------------------------------------------------

// Fetch the tier/backend/cost catalog once, then build the engine selector from
// the backends that are live (platform-configured) or BYOK (always selectable).
async function loadCatalog() {
	// Repeat visit: paint the lanes from the last-seen catalog on this frame so
	// the composer is already its settled height when the live answer lands.
	const cached = readCachedCatalog();
	if (cached) {
		catalog = cached;
		buildEngineButtons();
	}
	const cachedJson = cached ? JSON.stringify(cached) : null;
	let live = null;
	try {
		const res = await fetch('/api/forge?catalog=1', { headers: CLIENT_HEADERS });
		live = await res.json().catch(() => null);
	} catch {
		live = null;
	}
	if (live && Array.isArray(live.backends)) {
		writeCachedCatalog(live);
		catalog = live;
	} else if (!cached) {
		catalog = null;
	}
	if (!catalog || !Array.isArray(catalog.backends)) {
		// No catalog (older deploy, or the API is down): hide the controls, unless
		// an engine on the visitor's own computer can still serve this tab.
		refreshEnginePicker();
		return;
	}
	if (!cached || cachedJson !== JSON.stringify(catalog)) buildEngineButtons();
	laneTimings.load();
	selectTier(selectedTier);
	applyEngineDeepLink();
	revealSketchMode();
	loadHealth();
	loadTerritory();
}

// ?engine=<lane id> picks that engine once the live catalog has built the
// buttons (see src/forge-engine-link.js). A lane this deployment does not offer
// leaves the tier default in place rather than selecting a dead engine.
let engineDeepLinkApplied = false;
function applyEngineDeepLink() {
	if (engineDeepLinkApplied) return;
	engineDeepLinkApplied = true;
	const wanted = engineFromQuery(location.search);
	if (wanted) selectEngineByBackend(wanted);
}

// Ask which engines this visitor's region excludes, so the picker disables them
// up front instead of letting a Generate click end in a 403.
async function loadTerritory() {
	const { restricted, resolved } = await fetchTerritory(CLIENT_HEADERS);
	for (const id of restricted) restrictedEngines.add(id);
	territoryResolved = resolved;
	if (restrictedEngines.size) updateEngineAvailability();
}

// Sketch→3D needs the self-host TripoSG worker — the tab stays hidden unless
// the catalog reports that engine configured, so there is no dead mode on
// deployments without it.
function revealSketchMode() {
	const tab = els.modeSwitch?.querySelector('button[data-mode="sketch"]');
	if (!tab) return;
	const live = catalog.backends.some((b) => b.paths?.includes('sketch') && b.configured);
	tab.hidden = !live;
	if (live) buildSketchSlot();
}

// Live-probe the backends in the background, then tighten the engine buttons:
// a lane whose upstream is down gets disabled with the real reason instead of
// failing after the user has already typed a prompt and clicked Generate.
// On failure, retries twice (at 30s then 60s) before giving up.
let healthRetryCount = 0;
async function loadHealth() {
	try {
		const res = await fetch('/api/forge?health=1', { headers: CLIENT_HEADERS });
		const body = await res.json().catch(() => null);
		health = body && body.backends ? body : null;
	} catch {
		health = null;
	}
	if (health) {
		healthRetryCount = 0;
		updateEngineAvailability();
	} else if (healthRetryCount < 2) {
		healthRetryCount += 1;
		setTimeout(loadHealth, healthRetryCount * 30_000);
	}
}

function buildEngineButtons() {
	if (!els.engine) return;
	// Each mode offers only the engines that take its input: sketch mode shows
	// the sketch-path engines (TripoSG); text/photo modes hide sketch-only ones.
	const usable = (catalog?.backends || []).filter((b) => {
		if (!(b.configured || b.byok)) return false;
		const sketchOnly = Array.isArray(b.paths) && b.paths.every((p) => p === 'sketch');
		return mode === 'sketch' ? b.paths.includes('sketch') : !sketchOnly;
	});
	els.engine.innerHTML = '';
	for (const b of usable) {
		// Each backend exposes the geometry-first path when it supports it; the
		// image-intermediate engines (TRELLIS, Hunyuan3D) keep the image path.
		const path =
			mode === 'sketch' ? 'sketch' : b.paths.includes('geometry') ? 'geometry' : 'image';
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.dataset.engine = b.id;
		btn.dataset.path = path;
		btn.dataset.backend = b.id;
		btn.dataset.byok = b.byok || '';
		btn.dataset.housekey = String(Boolean(b.house_key_available));
		btn.dataset.free = String(Boolean(b.free));
		btn.dataset.poly = String(Boolean(b.poly_control));
		// Text-only engines (the free NVIDIA TRELLIS preview) can't take photos;
		// updateEngineAvailability() disables them while reference views are set.
		btn.dataset.userimages = String(b.user_images !== false);
		// BYOK engines carry a small key glyph so the picker shows at a glance
		// which lanes run on the user's own API key vs the free/included ones.
		const short = ENGINE_LABELS[b.id] || b.label;
		btn.innerHTML = `<span class="eng-label">${short}</span> ${b.free ? engineFreePill() : ''}${b.byok && !b.house_key_available ? ENGINE_KEY_SVG : ''}`;
		const keyNote = b.house_key_available
			? ` · ${ft('forge.ui.engine_key_included', 'included, or bring your own key')}`
			: b.byok
				? ` · ${ft('forge.ui.engine_key_own', 'uses your own {{name}} key', { name: KEY_HINTS[b.byok]?.label || b.byok })}`
				: '';
		const freeNote = b.free ? ` · ${ft('forge.ui.engine_free_note', 'free, no API key')}` : '';
		btn.title = `${b.label}: ${b.blurb}${freeNote}${keyNote}`;
		// aria-label survives the dynamic title rewrites in updateEngineAvailability.
		btn.setAttribute('aria-label', `${short}${freeNote}${keyNote}`);
		btn.setAttribute('aria-pressed', String(b.id === selectedEngine.backend));
		els.engine.appendChild(btn);
	}
	const localIds = appendModlyEngineButtons();
	if (browserUsable()) localIds.push(BROWSER_ENGINE_ID);
	// Catalog loaded but no lane can serve this mode (every backend unconfigured,
	// non-BYOK, or sketch-only in a text/photo tab) — say so rather than leave a
	// blank pill. The catalog-missing case is handled separately in loadCatalog().
	if (!usable.length && !localIds.length) {
		const note = document.createElement('span');
		note.className = 'engine-empty';
		note.setAttribute('role', 'status');
		note.textContent = ft('forge.ui.no_engine', 'No engine available for this input yet. Try another tab or refresh.');
		els.engine.appendChild(note);
	}
	appendBrowserEngineButton();
	// If the previously-selected engine isn't usable, fall back to the first
	// hosted one. Building on the visitor's own card is only ever their choice.
	if (!usable.some((b) => b.id === selectedEngine.backend) && !localIds.includes(selectedEngine.backend)) {
		const first = els.engine.querySelector('button:not([data-browser])');
		if (first) selectEngine(first, true);
	}
	updateEngineAvailability();
}

// Keep the engine buttons honest about the current input mode, and keep the
// selection on the catalog's per-tier default until the user picks one.
//   • With reference photos attached, text-only engines are disabled (the free
//     NVIDIA TRELLIS preview rejects user images) and a selected one bounces to
//     the default photo engine.
//   • With no photos and no explicit user choice, the tier's default engine is
//     applied — which is what routes draft prompts onto the free lane.
function updateEngineAvailability() {
	if (!els.engine || !catalog) return;
	const hasPhotos = slots.some(hasPhoto);
	let bounceTo = null;
	for (const btn of els.engine.querySelectorAll('button:not([data-browser])')) {
		const textOnly = btn.dataset.userimages === 'false';
		const b = catalog.backends?.find((x) => x.id === btn.dataset.backend);
		// Live health beats the catalog's env-presence flag: a lane whose
		// upstream auth/billing probe failed is disabled with the real reason.
		const lane = health?.backends?.[btn.dataset.backend];
		const laneDown = Boolean(lane && (lane.status === 'down' || lane.status === 'unconfigured'));
		const laneBusy = lane && lane.status === 'degraded';
		// Boolean-coerce: before health loads, `lane` is undefined and a raw
		// `(false) || undefined` would write aria-disabled="undefined" — an
		// invalid ARIA token value (axe aria-valid-attr-value, WCAG 4.1.2).
		const regionBlocked = restrictedEngines.has(btn.dataset.backend);
		const blocked = Boolean((textOnly && hasPhotos) || laneDown || regionBlocked);
		btn.disabled = blocked;
		btn.setAttribute('aria-disabled', String(blocked));
		btn.dataset.health = lane ? lane.status : '';
		if (regionBlocked) {
			btn.title = regionButtonTitle(b?.label || btn.dataset.backend, territoryResolved);
		} else if (laneDown) {
			btn.title = ft('forge.ui.engine_down_title', '{{engine}} is temporarily unavailable: {{reason}}', {
				engine: b?.label || btn.dataset.backend,
				reason: lane.message,
			});
		} else if (blocked) {
			btn.title = ft(
				'forge.ui.engine_text_only_title',
				'This engine generates from text prompts only. Clear the reference views to use it.',
			);
		} else if (b) {
			btn.title = laneBusy
				? ft('forge.ui.engine_busy_title', '{{engine}} is busy right now: {{reason}}', {
						engine: b.label,
						reason: lane.message,
					})
				: `${b.label}: ${b.blurb}`;
		}
		if (blocked && btn.dataset.backend === selectedEngine.backend) bounceTo = true;
	}
	applyRegionNote({
		note: document.getElementById('engine-region-note'),
		picker: els.engine,
		restricted: restrictedEngines,
		resolved: territoryResolved,
	});
	const defaultId =
		catalog.default_backend_for_tier?.[selectedTier]?.[selectedEngine.path] ?? null;
	if (bounceTo) {
		// Forced move: the selected engine can't serve this input. Prefer the
		// standing photo default, then a free lane, and never a BYOK engine that
		// would ask for the user's own key while a free one can run.
		const fallbackId = pickFallbackEngine(engineChoicesFrom(els.engine.querySelectorAll('button:not([data-browser])')), {
			preferId: catalog.default_backend?.image || null,
		});
		const target = fallbackId && els.engine.querySelector(`button[data-backend="${fallbackId}"]`);
		if (target) selectEngine(target);
	} else if (
		!userPickedEngine &&
		!hasPhotos &&
		defaultId &&
		defaultId !== selectedEngine.backend
	) {
		const target = els.engine.querySelector(
			`button[data-backend="${defaultId}"]:not(:disabled)`,
		);
		if (target) selectEngine(target);
	}
}

// Flip the engine picker to a backend by id (used by the lane-failover retry
// affordances, so a switch is always VISIBLE in the composer — never silent).
// Returns false when that engine has no live button on this deployment.
function selectEngineByBackend(backendId) {
	if (backendId === BROWSER_ENGINE_ID) return chooseBrowserEngine();
	const btn = els.engine?.querySelector(`button[data-backend="${backendId}"]:not(:disabled)`);
	if (!btn) return false;
	userPickedEngine = true;
	browserChosen = false;
	selectEngine(btn);
	return true;
}

function selectEngine(btn, silent) {
	if (!btn) return;
	selectedEngine = {
		id: btn.dataset.engine,
		path: btn.dataset.path,
		backend: btn.dataset.backend,
		byok: btn.dataset.byok || null,
		houseKeyAvailable: btn.dataset.housekey === 'true',
		polyControl: btn.dataset.poly === 'true',
		modly: btn.dataset.modly === '1',
		browser: btn.dataset.browser === '1',
		modelId: btn.dataset.modelId || null,
	};
	if (selectedEngine.browser) browserChosen = true;
	reflectLocalTiers();
	// Lets the page's CSS drop what does not apply to the in-browser engine (the
	// account note, the seed and the multi-view hint) and show its own hint.
	document.documentElement.dataset.forgeEngine = selectedEngine.browser ? BROWSER_ENGINE_ID : '';
	reflectBrowserPanel();
	for (const b of els.engine.querySelectorAll('button')) {
		b.setAttribute('aria-pressed', String(b === btn));
	}
	updateByokRow();
	updateAspectVisibility();
	if (!silent) updateEstimate();
	// The engine decides whether High is $THREE-gated (platform) or exempt (BYOK), so
	// re-evaluate the lock whenever the engine changes under High. Reuses the cached
	// access verdict — no extra round-trip, no loading flash.
	if (selectedTier === 'high') reflectHighAccess('high', { silent: true });
	// A switch to a tighter-capped engine (Pixal3D: 4) drops any photos sitting
	// in the slots it can't use, then every slot repaints against the new cap:
	// enabled/disabled state, the pips denominator, and the fill-sides toggle.
	pruneSlotsOverCap();
	for (let i = 0; i < slots.length; i++) renderSlot(i);
}

// On the user's own GPU the tiers move the model's own quality settings, free at
// every level, so the $THREE lock and its note stand down. A model with nothing
// to move gets no row rather than a control that does nothing.
function reflectLocalTiers() {
	const local = runsOnThisComputer();
	const model = selectedEngine.modly ? modly?.modelById(selectedEngine.modelId) : null;
	els.tier?.classList.toggle('is-hidden', Boolean(selectedEngine.modly) && !modlyHasTiers(model?.paramsSchema));
	const row = document.getElementById('forge-quality');
	if (!row || row.hasAttribute('data-local') === local) return;
	row.toggleAttribute('data-local', local);
	const high = els.tier?.querySelector('button[data-tier="high"]');
	if (!high) return;
	if (local) {
		high.dataset.cloudTitle = high.title;
		high.title = ft('forge.ui.modly_high_title', 'High: the most detail this model can make. Slower, and needs the most graphics memory.');
		high.removeAttribute('aria-describedby');
	} else {
		high.title = high.dataset.cloudTitle || high.title;
		high.setAttribute('aria-describedby', 'fq-holder-note');
	}
}

// Show the key field for BYOK engines, with provider-specific hint + link. A
// house-key lane (Tripo, when the platform key is configured) shows the same
// field but as an optional override, since the job runs on platform credits
// when it's left blank.
function updateByokRow() {
	if (!els.byokRow) return;
	const byok = selectedEngine.byok;
	els.byokRow.classList.toggle('is-hidden', !byok);
	if (!byok) return;
	const hint = KEY_HINTS[byok];
	const name = hint?.label || byok;
	const link = hint
		? ` (<a href="${hint.url}" target="_blank" rel="noopener">${ft('forge.ui.byok_get_key', 'get a key')}</a>)`
		: '';
	if (selectedEngine.houseKeyAvailable) {
		els.byokLabel.textContent = ft('forge.ui.byok_label_optional', '{{name}} key (optional)', { name });
		els.providerKey.placeholder = ft(
			'forge.ui.byok_placeholder_optional',
			'Your own {{name}} API key, to use it instead of the included lane',
			{ name },
		);
		els.byokHint.innerHTML = `${ft(
			'forge.ui.byok_hint_included_html',
			'This engine is included, billed to your platform credits. Paste your own {{name}} key here to use it instead{{link}}.',
			{ name, link },
		)} ${byokUseNote(name)}`;
		return;
	}
	els.byokLabel.textContent = ft('forge.ui.byok_label', '{{name}} key', { name });
	els.providerKey.placeholder = ft('forge.ui.byok_placeholder', 'Your {{name}} API key', { name });
	els.byokHint.innerHTML =
		`${ft('forge.ui.byok_hint_own_html', 'This engine runs on your own {{name}} key{{link}}.', { name, link })} ${byokUseNote(name)} ` +
		ft(
			'forge.ui.byok_save_html',
			'Rather not retype it? Save it encrypted in <a href="/account">Account</a>, where you can also remove it.',
		);
}

function selectTier(tierId) {
	if (!['draft', 'standard', 'high'].includes(tierId)) return;
	if (tierId !== PAGE_DEFAULT_TIER && controlStateFor({ backend: selectedEngine.backend }).tierLocked) return;
	selectedTier = tierId;
	for (const b of els.tier.querySelectorAll('button')) {
		b.setAttribute('aria-pressed', String(b.dataset.tier === tierId));
	}
	// Tier changes can move the default engine (draft prefers the free lane).
	updateEngineAvailability();
	updateEstimate();
	reflectHighAccess(tierId);
}

// The High tier is a $THREE holder perk (gated server-side). When the user picks
// it, surface their access up front — a frosted lock with a Get $THREE path for
// non-holders (and the Generate button disabled for High), an "Unlocked" ribbon
// for holders (pass primed so their request clears the gate without a round-trip
// stall). Draft and Standard clear the lock (they're free, never gated). Degrades
// safely: if the access read fails we show a retry but DON'T trap the user — the
// server stays the final authority and a 403 falls back to the upsell modal.
let _accessHost = null;
let highLocked = false; // true → High is selected but the holder isn't eligible
let _highAccess = null; // last resolved forge.high access payload (for the gate modal)

// The only combination the server actually $THREE-gates: High tier on a PLATFORM-keyed
// backend. BYOK engines run on the caller's own vendor key, so the server exempts BYOK
// High (key-gated, not hold-gated), and so must the client, or a non-holder with their
// own Meshy/Tripo/Rodin key would be wrongly blocked from High. The one exception is a
// house-key lane (Tripo, when TRIPO_API_KEY is set): the server bills that the same as
// any other platform lane even though the backend is flagged `byok`, because the key
// running the job is ours, not the caller's, so the client gate must match (a caller
// who typed their own key still stays exempt; see updateByokRow's providerKey check
// below). Draft/Standard are never gated. Every client gate check keys on this.
function highTierNeedsPass() {
	if (selectedTier !== 'high' || runsOnThisComputer()) return false;
	if (!selectedEngine.byok) return true;
	return Boolean(selectedEngine.houseKeyAvailable) && !providerKey;
}

function accessHost() {
	if (_accessHost || !els.tier) return _accessHost;
	const host = document.createElement('div');
	host.className = 'fq-access';
	host.hidden = true;
	(els.estimate || els.tier).insertAdjacentElement('afterend', host);
	_accessHost = host;
	return host;
}

// Reflect the High-tier gate onto the Generate button: disabled + relabelled
// while High is selected and the user is ineligible. Only touches the button when
// not mid-job (setBusy owns the busy label).
function applyHighGate() {
	if (!els.generate || els.generate.dataset.busy === '1') return;
	const locked = highTierNeedsPass() && highLocked;
	els.generate.disabled = locked;
	els.generate.classList.toggle('is-gated', locked);
	if (els.generateLabel) {
		els.generateLabel.textContent = locked
			? ft('forge.ui.hold_three_for_high', 'Hold $THREE for High')
			: generateLabelText();
	}
}

async function reflectHighAccess(tierId, { silent = false } = {}) {
	const host = accessHost();
	if (!host) return;
	if (tierId !== 'high') {
		highLocked = false;
		_highAccess = null;
		renderLock(host, { clear: true });
		// High isn't selected — let the persistent hint advertise it again.
		if (els.holderNote) els.holderNote.hidden = false;
		applyHighGate();
		return;
	}
	// High on a BYOK engine is server-exempt (the caller's own vendor key pays), so it's
	// never $THREE-gated here either: clear any lock, drop the holder note, and let the
	// BYOK key flow take over. This is the path that keeps BYOK High byte-for-byte free.
	if (!highTierNeedsPass()) {
		highLocked = false;
		renderLock(host, { clear: true });
		if (els.holderNote) els.holderNote.hidden = true;
		applyHighGate();
		return;
	}
	// Platform-keyed High — the real $THREE gate. The in-place lock panel takes over, so
	// the small persistent hint stands down to avoid stacking two "holder feature" notes.
	if (els.holderNote) els.holderNote.hidden = true;
	// Re-evaluating after an engine switch (silent) reuses the last resolved verdict so
	// the panel doesn't flash a loading state for a check we already made.
	let access = silent && _highAccess ? _highAccess : null;
	if (!access) {
		renderLock(host, { loading: true });
		const data = await getAccess('forge.high');
		// User moved off High, or switched to a BYOK engine, while we fetched.
		if (!highTierNeedsPass()) return;
		access = data?.access || null;
	}
	if (!access) {
		// Access read failed — show a retry, but don't lock (fail open; the server
		// enforces and a real holder isn't trapped behind a transient hiccup).
		_highAccess = null;
		highLocked = false;
		renderLock(host, { error: true, onRetry: () => reflectHighAccess('high') });
		applyHighGate();
		return;
	}
	_highAccess = access;
	highLocked = !access.eligible;
	renderLock(
		host,
		lockStateFromAccess(access, {
			getThreeUrl: '/three',
			onUseFree: () => selectTier('standard'),
			useFreeLabel: ft('forge.ui.use_standard_free', 'Use Standard (free)'),
			// Working Pay-per-use CTA: pay $THREE for one High generation in place.
			onPayPerUse: (pay) => payThenGenerate(pay),
		}),
	);
	applyHighGate();
	// Keep the persistent button pill + note in sync with the fresh verdict.
	applyHighAffordances(access);
	// Reflect the resolved hold in the cost line too — High flips to "Free" for a
	// holder without a reload.
	updateEstimate();
	if (access.eligible) primeTierPass();
}

// Small lock glyph for the High-tier button pill. Stroke = currentColor so it
// tracks the pill's locked (gold) / unlocked (green) tone.
const TIER_LOCK_SVG =
	'<svg class="tier-lock-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

// Paint the persistent High-tier affordances — the lock pill on the High button
// and the inline holder note under the Quality row — from a single-feature access
// payload (the `.access` from getAccess('forge.high'), or a 403 gate body, which
// both carry `eligible`/`required`/`held`). Holders get the quiet unlocked
// treatment; everyone else (and the null/unknown case) keeps the $THREE lock so
// High reads as the premium lane before it's ever selected. Purely cosmetic — the
// server stays the only authority on eligibility.
function applyHighAffordances(access) {
	const eligible = Boolean(access?.eligible);
	const state = eligible ? 'unlocked' : 'locked';
	const btn = els.tier?.querySelector('button[data-tier="high"]');
	if (btn) {
		btn.dataset.access = state;
		// Named by its visible text ("High $THREE", WCAG 2.5.3); the locked or
		// unlocked state is read from the holder note it is described by.
		btn.removeAttribute('aria-label');
		const pill = btn.querySelector('.tier-lock');
		if (pill) {
			pill.dataset.state = state;
			pill.title = eligible
				? ft('forge.ui.tier_unlocked_title', 'Unlocked: you hold $THREE')
				: ft('forge.ui.tier_locked_title', 'High quality is a $THREE holder feature');
			pill.innerHTML = eligible
				? '<span class="tier-lock-ico" aria-hidden="true">✓</span><span class="tier-lock-txt">$THREE</span>'
				: `${TIER_LOCK_SVG}<span class="tier-lock-txt">$THREE</span>`;
		}
	}
	const note = els.holderNote;
	if (note) {
		note.dataset.state = state;
		note.innerHTML = eligible
			? ft(
					'forge.ui.holder_unlocked_html',
					'<span class="fq-holder-ico" aria-hidden="true">◆</span> High quality is unlocked: you hold <a href="/three-token">$THREE</a>.',
				)
			: ft(
					'forge.high_quality_is_a_three_holder_feature',
					'<span class="fq-holder-ico" aria-hidden="true">◆</span> High quality is a <a href="/three-token">$THREE holder</a> feature: hold to unlock, or pay per generation.',
				);
	}
}

// One-time read on load: reflect the viewer's forge.high access onto the High
// button pill + the inline note so the holder gate is legible before the tier is
// even selected. Seeds the gate cache and primes the tier pass for real holders so
// their first High submit clears the server gate without an RPC stall.
async function reflectHighButtonAccess() {
	const data = await getAccess('forge.high');
	const access = data?.access || null;
	if (access) _highAccess = access;
	applyHighAffordances(access);
	if (access?.eligible) primeTierPass();
}

// $THREE holder free-generation multiplier by tier level — mirrors api/_lib/three-tier.js
// (rateMultiplier), which the free lane applies to a holder's quota via the tier pass.
const FREE_MULT_BY_LEVEL = { 1: 2, 2: 3, 3: 5, 4: 10 };

// The quiet holder line under Generate (Part A): a holder sees their active free-quota
// multiplier; everyone else sees a non-blocking upsell plus a reachable wallet-connect so
// a holder who hasn't connected can reveal their perk. Reads the shared, wallet-aware
// access matrix — never nags, never blocks the free base lane.
async function updatePerkLine() {
	if (!els.perkRow || !els.perkLine) return;
	const data = await getAccess();
	const level = Number(data?.tier?.level) || 0;
	const connected = Boolean(getConnectedWalletAddress());
	// The row already ships visible in its default state (see pages/forge.html);
	// this only has to correct it. Kept for the surfaces that clone this markup
	// with the row hidden.
	els.perkRow.hidden = false;
	if (level >= 1) {
		const mult = FREE_MULT_BY_LEVEL[level] || 1;
		els.perkLine.dataset.state = 'perk';
		els.perkLine.innerHTML = ft(
			'forge.ui.perk_holder_html',
			'<span class="fq-perk-ico" aria-hidden="true">⚡</span> Holder perk: <strong>{{mult}}× free quota</strong> · <a href="/three#tiers">your $THREE tier</a>',
			{ mult: formatNumber(mult) },
		);
		if (els.connectBtn) els.connectBtn.hidden = true;
	} else {
		els.perkLine.dataset.state = 'upsell';
		els.perkLine.innerHTML = `<a href="/three#tiers">${ft(
			'forge.ui.perk_upsell',
			'Hold $THREE for up to 10× free generations →',
		)}</a>`;
		// Offer connect only when there's no wallet in hand to read a tier from.
		if (els.connectBtn) els.connectBtn.hidden = connected;
	}
}

// The honest price for the current engine + tier, as a styled segment. The web
// gate charges only High tier (hold $THREE or pay per generation); Draft and
// Standard run free on the platform's rate-limited lanes; BYOK engines bill the
// caller's own provider key. `_highAccess.eligible` reflects a resolved $THREE
// hold, so a holder sees High as already unlocked.
function costSegment(backend, tierMeta) {
	const houseLane = backend.house_key_available && !providerKey;
	if (backend.byok && !houseLane) return ft('forge.ui.cost_own_key', 'billed to your own key');
	const free = `<span class="est-free">${ft('forge.ui.free_pill', 'Free')}</span>`;
	if (tierMeta.id === 'high') {
		return _highAccess?.eligible
			? `${free} · ${ft('forge.ui.cost_you_hold', 'you hold $THREE')}`
			: ft('forge.ui.cost_or_hold_html', '<span class="est-cost">{{price}}</span> or hold $THREE', {
					price: formatUsd(tierMeta.price_usdc),
				});
	}
	return free;
}

// Render the honest time/cost/poly estimate for the current engine + tier from
// the catalog. No fabricated numbers — everything comes from /api/forge?catalog.
function updateEstimate() {
	if (!els.estimate) return;
	if (selectedEngine.modly) {
		renderModlyEstimate();
		return;
	}
	if (selectedEngine.browser) {
		renderBrowserEstimate();
		return;
	}
	if (!catalog) return;
	const backend = catalog.backends.find((b) => b.id === selectedEngine.backend);
	const tierMeta = catalog.tiers.find((t) => t.id === selectedTier);
	if (!backend || !tierMeta) {
		els.estimate.textContent = '';
		return;
	}
	const est = (backend.estimates?.[selectedEngine.path] || []).find(
		(e) => e.tier === selectedTier,
	);
	// Holder-readable, not pipeline-internal: say how long it usually takes and
	// what the engine does, in plain words — and stay honest to the active tab.
	// On the "Describe it" (text) tab the image-path engines synthesize a preview
	// from the prompt first, so "builds from a reference image" would be wrong —
	// the user supplied no image. Only the photos tab builds from a real reference.
	const parts = [`<strong>${tierMeta.label}</strong>`, costSegment(backend, tierMeta)];
	const lane = backend.id === 'pixal3d' ? backend.health : null;
	if (lane?.gated) {
		parts.push(lane.reason);
	} else if (lane?.typical_seconds) {
		// Measured, not hoped for: the median of recent finished jobs, and the point
		// where the job moves to the standard engine so the wait has a ceiling.
		const typicalMin = Math.max(1, Math.round(lane.typical_seconds / 60));
		const capMin = Math.round(lane.allowance_seconds / 60);
		parts.push(
			ft('forge.ui.est_recent_runs', 'recent runs took ~{{typical}} min; after {{cap}} min it finishes on the standard engine', {
				typical: formatNumber(typicalMin),
				cap: formatNumber(capMin),
			}),
		);
	} else if (est?.eta_seconds) {
		// Measured p50 and p95 of the lane's finished jobs when it has enough
		// history, the catalog figure worded as an estimate when it does not.
		const range = describeRange({
			timing: laneTimings.timing(selectedEngine.backend),
			catalogEtaS: est.eta_seconds,
		});
		if (range) parts.push(range);
		if (lane)
			parts.push(
				ft('forge.ui.est_after_cap', 'after {{cap}} min it finishes on the standard engine', {
					cap: formatNumber(Math.round(lane.allowance_seconds / 60)),
				}),
			);
	}
	// Credits are a real charge only on metered lanes (BYOK or the paid High tier).
	// Never tack a credit figure onto a "Free" line — "Free · ~3 credits" reads as
	// a contradiction. costSegment() owns the cost word; this stays consistent with it.
	if (est?.credits != null && (backend.byok || tierMeta.id === 'high'))
		parts.push(fplural('forge.ui.est_credits', est.credits, '~{{count}} credit', '~{{count}} credits'));
	if (backend.poly_control) parts.push(polygonBudget(tierMeta.polycount));
	if (selectedEngine.path === 'geometry')
		parts.push(ft('forge.ui.est_path_geometry', 'shapes geometry straight from the prompt'));
	else if (selectedEngine.path === 'sketch')
		parts.push(ft('forge.ui.est_path_sketch', 'untextured geometry from your sketch'));
	else if (mode === 'image') parts.push(ft('forge.ui.est_path_image', 'builds from your reference photos'));
	else parts.push(ft('forge.ui.est_path_text', 'renders a preview image, then builds 3D'));
	els.estimate.innerHTML = parts.join(' · ');
	updateTierTitles();
	renderQuote(els.quote, {
		tier: selectedTier,
		path: selectedEngine.path,
		backend: selectedEngine.backend,
		images: mode === 'image',
		headers: CLIENT_HEADERS,
	});
}

// "up to 30,000 polygons" in the reader's language and number grouping.
function polygonBudget(count) {
	return fplural('forge.ui.est_polygons', Number(count), 'up to {{count}} polygon', 'up to {{count}} polygons');
}

// Stamp each tier button's tooltip with the catalog's real blurb, the typical
// time on the currently selected engine, and the polygon budget, so the
// quality/time tradeoff is legible before a tier is ever selected. The static
// HTML titles remain as the pre-catalog fallback.
function updateTierTitles() {
	if (!els.tier || !catalog) return;
	const backend = catalog.backends?.find((b) => b.id === selectedEngine.backend);
	for (const btn of els.tier.querySelectorAll('button[data-tier]')) {
		const t = catalog.tiers?.find((x) => x.id === btn.dataset.tier);
		if (!t) continue;
		const est = (backend?.estimates?.[selectedEngine.path] || []).find((e) => e.tier === t.id);
		const parts = [t.blurb];
		const range = est?.eta_seconds
			? describeRange({ timing: laneTimings.timing(backend.id), catalogEtaS: est.eta_seconds })
			: '';
		if (range) parts.push(ft('forge.ui.est_range_on', '{{range}} on {{engine}}', { range, engine: backend.label }));
		if (Number(t.polycount) > 0) parts.push(polygonBudget(t.polycount));
		btn.title = `${t.label}: ${parts.filter(Boolean).join(' · ')}`;
	}
}

// View slots ------------------------------------------------------------------

function buildSlots() {
	els.viewsGrid.innerHTML = '';
	slots.forEach((_, i) => {
		const slot = document.createElement('div');
		slot.className = 'view-slot';
		slot.dataset.index = String(i);
		slot.tabIndex = 0;
		slot.setAttribute('role', 'button');

		slot.innerHTML = `
			<div class="vs-empty">
				<span class="vs-icon" aria-hidden="true">＋</span>
				<span class="vs-label"></span>
			</div>
			<div class="vs-uploading">
				<div class="shimmer" aria-hidden="true"></div>
				<span class="vs-uploading-text"></span>
			</div>
			<img loading="lazy" decoding="async" class="vs-thumb" alt="" />
			<div class="vs-preparing" aria-hidden="true">
				<span class="vs-preparing-text"></span>
				<span class="vs-preparing-bar" data-indeterminate="true"><i></i></span>
			</div>
			<span class="vs-badge"></span>
			<button type="button" class="vs-remove">×</button>
			<div class="vs-error">
				<span class="vs-error-msg"></span>
				<button type="button" class="vs-retry"></button>
			</div>`;
		labelSlot(slot, i);

		// Remove (stop click from also re-opening the picker).
		slot.querySelector('.vs-remove').addEventListener('click', (e) => {
			e.stopPropagation();
			clearSlot(i);
		});
		// Retry re-sends the same photo when the upload can succeed on a second
		// try; after a refusal (not a photo, too small) it opens the picker.
		slot.querySelector('.vs-retry').addEventListener('click', (e) => {
			e.stopPropagation();
			if (slots[i].retry) slots[i].retry();
			else openPicker(i);
		});

		// Click empty/error → browse for this slot (never a slot past the active
		// engine's cap, Pixal3D only reads the first four).
		slot.addEventListener('click', () => {
			if (slotEnabled(i) && (slots[i].state === 'empty' || slots[i].state === 'error')) openPicker(i);
		});
		slot.addEventListener('keydown', (e) => {
			if (e.key === 'Enter' || e.key === ' ') {
				e.preventDefault();
				if (slotEnabled(i) && (slots[i].state === 'empty' || slots[i].state === 'error')) openPicker(i);
				return;
			}
			if (!photoReady(slots[i])) return;
			// Reorder and remove without a pointer: Alt+Arrow moves the photo one
			// place (the first place is the one a single-image engine reads), and
			// Delete removes it. Focus follows the photo.
			const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
			if (e.altKey && step) {
				e.preventDefault();
				const to = i + step;
				if (to < 0 || !slotEnabled(to) || slots[to].state === 'preparing') return;
				swapSlots(i, to);
				slotEl(to)?.focus();
			} else if (e.key === 'Delete' || e.key === 'Backspace') {
				e.preventDefault();
				clearSlot(i);
			}
		});

		// Drag to reorder (uploaded slots only).
		slot.addEventListener('dragstart', (e) => {
			if (!photoReady(slots[i])) {
				e.preventDefault();
				return;
			}
			e.dataTransfer.setData('application/x-forge-slot', String(i));
			e.dataTransfer.effectAllowed = 'move';
			slot.classList.add('dragging');
		});
		slot.addEventListener('dragend', () => slot.classList.remove('dragging'));

		// Drop target — accepts files OR a dragged thumbnail (reorder).
		slot.addEventListener('dragover', (e) => {
			e.preventDefault();
			e.dataTransfer.dropEffect = e.dataTransfer.types.includes('application/x-forge-slot')
				? 'move'
				: 'copy';
			slot.classList.add('drop-target');
		});
		slot.addEventListener('dragleave', () => slot.classList.remove('drop-target'));
		slot.addEventListener('drop', (e) => {
			e.preventDefault();
			slot.classList.remove('drop-target');
			if (!slotEnabled(i)) return;
			const from = e.dataTransfer.getData('application/x-forge-slot');
			if (from !== '') {
				swapSlots(Number(from), i);
			} else if (e.dataTransfer.files?.length) {
				handleFiles(i, e.dataTransfer.files);
			}
		});

		els.viewsGrid.appendChild(slot);
		renderSlot(i);
	});
}

function slotEl(i) {
	return els.viewsGrid.querySelector(`.view-slot[data-index="${i}"]`);
}

// One pip per possible reference view — filled as photos upload.
function buildViewsPips() {
	if (!els.viewsPips || els.viewsPips.childElementCount) return;
	for (let i = 0; i < MAX_VIEWS; i++) {
		const pip = document.createElement('i');
		pip.dataset.filled = 'false';
		els.viewsPips.appendChild(pip);
	}
}

// Live "N of 6 views" readout + pips. Teaches that more views sharpen the mesh,
// so users don't stop at a single photo thinking it's enough. The denominator
// tracks the selected engine's own cap (4 for Pixal3D, 6 otherwise); the pips
// grid is built once at MAX_VIEWS size, so pips past the active cap just hide.
// The slot's fixed copy, in the reader's language. Run when the slot is built
// and again on every language change; renderSlot() owns the state-dependent copy.
function labelSlot(slot, i) {
	const view = viewLabel(i);
	slot.querySelector('.vs-label').textContent = view;
	slot.querySelector('.vs-badge').textContent = view;
	slot.querySelector('.vs-uploading-text').textContent = ft('forge.ui.slot_uploading', 'Uploading…');
	slot.querySelector('.vs-preparing-text').textContent = ft('forge.ui.slot_checking', 'Checking photo…');
	slot.querySelector('.vs-error-msg').textContent = ft('forge.ui.slot_upload_failed', 'Upload failed');
	slot.querySelector('.vs-retry').textContent = ft('forge.ui.slot_retry', 'Retry');
	slot.querySelector('.vs-remove').setAttribute('aria-label', ft('forge.ui.slot_remove_arialabel', 'Remove {{view}} view', { view }));
}

function updateViewsCounter() {
	if (!els.viewsCounter || !els.viewsCounterText) return;
	const cap = activeMaxImages();
	const n = Math.min(cap, slots.filter(photoReady).length);
	const pips = els.viewsPips ? els.viewsPips.children : [];
	for (let i = 0; i < pips.length; i++) {
		pips[i].dataset.filled = String(i < n);
		pips[i].style.display = i < cap ? '' : 'none';
	}
	let tail;
	if (n === 0) tail = ft('forge.ui.views_tail_begin', 'add a photo to begin');
	else if (selectedEngine.browser) tail = ft('forge.ui.views_tail_browser', 'ready to build');
	else if (n < cap) tail = `<span class="vc-quality">${ft('forge.ui.views_tail_more', 'more views = sharper')}</span>`;
	else tail = `<span class="vc-quality">${ft('forge.ui.views_tail_full', 'full coverage')}</span>`;
	const count = fplural('forge.ui.views_count_html', cap, '<strong>{{n}}</strong> of {{count}} view', '<strong>{{n}}</strong> of {{count}} views', {
		n: formatNumber(n),
	});
	els.viewsCounterText.innerHTML = `${count} · ${tail}`;
}

function renderSlot(i) {
	const el = slotEl(i);
	if (!el) return;
	const s = slots[i];
	const enabled = slotEnabled(i);
	el.dataset.state = s.state;
	el.dataset.disabled = String(!enabled);
	el.tabIndex = enabled ? 0 : -1;
	el.draggable = photoReady(s);
	// Slot changes flip the input mode (prompt-only ↔ photo), which changes
	// which engines may serve — keep the selector honest in the same frame.
	updateEngineAvailability();
	updateViewsCounter();
	updatePixal3dPanel();
	if (selectedEngine.browser) updateEstimate();

	const img = el.querySelector('.vs-thumb');
	if (s.objectUrl) {
		img.src = s.objectUrl;
		img.alt = ft('forge.ui.view_alt', '{{view}} view', { view: viewLabel(i) });
	} else {
		img.removeAttribute('src');
		img.alt = '';
	}
	el.querySelector('.vs-error-msg').textContent = s.errorMsg || ft('forge.ui.slot_upload_failed', 'Upload failed');
	el.querySelector('.vs-retry').textContent =
		s.state === 'error' && !s.retry
			? ft('forge.ui.slot_choose_another', 'Choose another')
			: ft('forge.ui.slot_retry', 'Retry');
	if (s.state === 'preparing') {
		el.querySelector('.vs-preparing-text').textContent = s.progressText || ft('forge.ui.slot_checking', 'Checking photo…');
		const bar = el.querySelector('.vs-preparing-bar');
		bar.dataset.indeterminate = String(s.progress == null);
		bar.style.setProperty('--pp-progress', `${Math.round((s.progress || 0) * 100)}%`);
	}

	const view = viewLabel(i);
	const labels = {
		empty: () =>
			enabled
				? ft('forge.ui.view_aria_empty', '{{view}} view, empty, add a photo', { view })
				: ft('forge.ui.view_aria_unused', '{{view}} view, not used by {{engine}}', { view, engine: ENGINE_LABELS.pixal3d }),
		preparing: () =>
			ft('forge.ui.view_aria_preparing', '{{view}} view, {{status}}', {
				view,
				status: s.progressText || ft('forge.ui.view_checking_device', 'checking the photo on this device'),
			}),
		uploading: () => ft('forge.ui.view_aria_uploading', '{{view}} view, uploading', { view }),
		uploaded: () =>
			ft(
				'forge.ui.view_aria_uploaded',
				'{{view}} view, uploaded. Drag or press Alt with an arrow key to reorder, Delete to remove',
				{ view },
			),
		local: () =>
			ft(
				'forge.ui.view_aria_local',
				'{{view}} view, kept on this computer. Drag or press Alt with an arrow key to reorder, Delete to remove',
				{ view },
			),
		error: () => ft('forge.ui.view_aria_error', '{{view}} view, upload failed', { view }),
	};
	el.setAttribute('aria-label', labels[s.state]?.() || view);
}

// Shows/hides the "fill in the other sides" opt-in beneath the drop zone.
// Only Pixal3D offers it, and only while at most one photo is uploaded. The
// worker's MV-Adapter rung synthesizes the other three sides from a single
// reference, so it has nothing to do once a second photo narrows the job to
// plain multi-view fusion.
function updatePixal3dPanel() {
	if (!els.pixal3dPanel) return;
	const isPixal3d = selectedEngine.backend === 'pixal3d';
	els.pixal3dPanel.classList.toggle('is-hidden', !isPixal3d);
	if (!els.pixal3dFillSides) return;
	if (!isPixal3d) {
		els.pixal3dFillSides.checked = false;
		return;
	}
	const uploadedCount = slots.filter((s) => s.state === 'uploaded').length;
	const eligible = uploadedCount <= 1;
	els.pixal3dFillSides.disabled = !eligible;
	if (!eligible) els.pixal3dFillSides.checked = false;
}

function clearSlot(i) {
	const s = slots[i];
	// A photo removed mid-check stops the check, so its review never opens.
	s.skip?.abort();
	if (s.objectUrl) URL.revokeObjectURL(s.objectUrl);
	slots[i] = { state: 'empty', url: null, objectUrl: null, errorMsg: '' };
	renderSlot(i);
}

function swapSlots(a, b) {
	if (a === b) return;
	// A slot mid-check is bound to its index until the visitor answers the review.
	if (slots[a].state === 'preparing' || slots[b].state === 'preparing') return;
	const tmp = slots[a];
	slots[a] = slots[b];
	slots[b] = tmp;
	renderSlot(a);
	renderSlot(b);
}

function firstFreeSlot() {
	const cap = activeMaxImages();
	return slots.findIndex((s, i) => i < cap && (s.state === 'empty' || s.state === 'error'));
}

function nextFreeAfter(i) {
	const cap = activeMaxImages();
	for (let j = i + 1; j < cap; j++) {
		if (slots[j].state === 'empty' || slots[j].state === 'error') return j;
	}
	return -1;
}

function openPicker(index) {
	pickerTarget = index;
	els.fileInput.value = '';
	els.fileInput.click();
}

// Distribute dropped/picked files into slots, starting at `startIndex` (or the
// first free slot when null), filling free slots up to the active engine's cap.
// Every file goes through; uploadToSlot judges it by its bytes, so a HEIC the
// system labeled with no type is converted and a PDF named .jpg is refused there.
function handleFiles(startIndex, fileList) {
	const files = Array.from(fileList).filter(Boolean);
	if (!files.length) return;
	const cap = activeMaxImages();
	const busy = startIndex != null && (slots[startIndex]?.state === 'preparing' || slots[startIndex]?.state === 'uploading');
	let idx = startIndex == null || startIndex >= cap || busy ? firstFreeSlot() : startIndex;
	for (const file of files) {
		if (idx < 0 || idx >= cap) idx = firstFreeSlot();
		if (idx < 0) break; // all slots taken
		uploadToSlot(idx, file);
		idx = nextFreeAfter(idx);
	}
}

// Presign → PUT to object storage → public URL, shared by the view slots and
// the sketch uploader (src/shared/forge-upload-client.js, the same client Forge
// Studio uses). Resolves { ok: true, url } or { ok: false, message, detail,
// retryable }.
function presignAndPut(file) {
	return uploadForgePhoto(file, { headers: CLIENT_HEADERS, onSignIn: showUploadSignIn });
}

// Progress copy for the on-device check, from the worker's real events.
function photoPrepProgress(p) {
	if (p.stage === 'model' && p.total) {
		const text = p.cached
			? ft('forge.ui.photo_check_ready', 'Photo check ready')
			: ft('forge.ui.photo_check_loading_pct', 'Loading photo check {{pct}}', { pct: formatPercent(p.loaded / p.total) });
		return { text, progress: p.loaded / p.total };
	}
	if (p.stage === 'runtime') return { text: ft('forge.ui.photo_check_loading', 'Loading photo check…'), progress: null };
	if (p.stage === 'inference') return { text: ft('forge.ui.photo_check_finding', 'Finding the subject…'), progress: null };
	if (p.stage === 'encode') return { text: ft('forge.ui.photo_check_preparing', 'Preparing image…'), progress: null };
	if (p.stage === 'review') return { text: ft('forge.ui.photo_check_review', 'Waiting for your review'), progress: 1 };
	return { text: ft('forge.ui.slot_checking', 'Checking photo…'), progress: null };
}

function photoPrepNoteEl() {
	if (!els.photoPrepNote && els.viewsCounter) {
		els.photoPrepNote = document.createElement('p');
		els.photoPrepNote.className = 'photo-prep-note';
		els.photoPrepNote.setAttribute('role', 'status');
		els.viewsCounter.after(els.photoPrepNote);
	}
	return els.photoPrepNote || null;
}

function setPhotoPrepNote(text) {
	const el = photoPrepNoteEl();
	if (!el) return;
	// The same line carries the sign-in prompt; a plain note drops its styling.
	el.classList.remove('upload-sign-in');
	el.textContent = text;
}

// Photos need an account (api/forge-upload.js), as does generating.
function showUploadSignIn() {
	photoRefusedForSignIn = true;
	const el = photoPrepNoteEl();
	if (el) renderUploadSignIn(el, { sessionEnded: noteSignedOut() });
}

// Asked before the on-device photo check, so a signed-out visitor is not walked
// through background removal and review for a photo that cannot be uploaded.
async function requireUploadAccount() {
	if (await signedInForUploads()) return true;
	showUploadSignIn();
	return false;
}

// The on-device check (src/forge-photo-prep/): background removal, square crop
// and quality warnings, reviewed by the visitor before any byte is uploaded.
// Resolves with the file to upload, or null when the visitor took it back.
async function photoPrepGate(index, file, objectUrl) {
	// Aborted by "Use original photo" on a slow check, or by removing the photo.
	const skip = new AbortController();
	slots[index] = { state: 'preparing', url: null, objectUrl, errorMsg: '', progressText: ft('forge.ui.photo_check_waiting', 'Waiting to check…'), progress: null, skip };
	renderSlot(index);
	const onProgress = (p) => {
		if (slots[index].objectUrl !== objectUrl) return;
		const { text, progress } = photoPrepProgress(p);
		slots[index] = { ...slots[index], progressText: text, progress };
		renderSlot(index);
	};
	let outcome;
	let withdrawOffer = () => {};
	try {
		const { reviewPhoto, offerOriginal } = await import('./forge-photo-prep/review.js');
		const onSlow = () => {
			if (slots[index].objectUrl === objectUrl) withdrawOffer = offerOriginal(slotEl(index), () => skip.abort());
		};
		outcome = await reviewPhoto(file, { viewLabel: viewLabel(index), onProgress, onSlow, signal: skip.signal });
	} catch (err) {
		console.warn('[forge] photo check unavailable:', err);
		outcome = {
			action: 'fallback',
			file,
			note: ft('forge.ui.photo_check_unavailable', 'The photo check could not load, so your photo uploads as before.'),
		};
	}
	withdrawOffer();
	if (slots[index].objectUrl !== objectUrl) return null; // removed while checking
	if (outcome.action === 'retake' || outcome.action === 'cancel') {
		clearSlot(index);
		if (outcome.action === 'retake') openPicker(index);
		return null;
	}
	// A fallback or a skip says in one line why the original went as it is.
	setPhotoPrepNote(outcome.note || '');
	return outcome.file;
}

// Upload one file into a slot: read and, when needed, convert it on the device
// (src/shared/forge-image-normalize.js: HEIC, AVIF, GIF, sideways and oversize
// photos become an upright JPEG or WebP under 8 MB; a photo that already works
// is passed through untouched), then the on-device check and review, then
// presign → PUT to object storage → record the public URL. The slot moves
// empty/error → preparing → uploading → uploaded|error, each a real, designed
// state. The local blob preview shows as soon as the photo is readable.
async function uploadToSlot(index, file) {
	if (selectedEngine.browser) {
		await keepOnDevice(index, file);
		return;
	}
	const original = file;
	if (!(await requireUploadAccount())) {
		setSlotError(index, UPLOAD_SIGN_IN_SHORT, () => uploadToSlot(index, original));
		return;
	}

	const prev = slots[index];
	if (prev.objectUrl) URL.revokeObjectURL(prev.objectUrl);
	const reading = {};
	slots[index] = { state: 'preparing', url: null, objectUrl: null, errorMsg: '', progressText: ft('forge.ui.photo_reading', 'Reading photo…'), progress: null, reading };
	renderSlot(index);
	const ready = await normalizeForgeImage(file);
	if (slots[index].reading !== reading) return; // removed or replaced while reading
	if (!ready.ok) {
		slots[index] = { state: 'error', url: null, objectUrl: null, errorMsg: ready.short };
		renderSlot(index);
		setPhotoPrepNote(ready.message);
		return;
	}
	file = ready.file;
	let objectUrl = URL.createObjectURL(file);
	const picked = await photoPrepGate(index, file, objectUrl);
	if (!picked) return;
	if (picked !== file) {
		URL.revokeObjectURL(objectUrl);
		objectUrl = URL.createObjectURL(picked);
		file = picked;
	}
	if (ready.note)
		setPhotoPrepNote(
			[
				els.photoPrepNote?.textContent,
				ft('forge.ui.photo_note', '{{view}} photo: {{note}}', { view: viewLabel(index), note: ready.note }),
			]
				.filter(Boolean)
				.join(' '),
		);
	await putToSlot(index, file, objectUrl);
}

// A photo added while "This browser" is the engine: read and cut out here, held
// in memory, sent nowhere. No account is asked for, since nothing is stored.
async function keepOnDevice(index, file) {
	const prev = slots[index];
	if (prev.objectUrl) URL.revokeObjectURL(prev.objectUrl);
	const reading = {};
	const skip = new AbortController();
	const current = () => slots[index].reading === reading;
	const show = (patch) => {
		if (!current()) return;
		slots[index] = { ...slots[index], ...patch };
		renderSlot(index);
	};
	slots[index] = { state: 'preparing', url: null, objectUrl: null, errorMsg: '', progressText: ft('forge.ui.photo_reading', 'Reading photo…'), progress: null, reading, skip };
	renderSlot(index);
	setPhotoPrepNote('');
	const ready = await normalizeForgeImage(file);
	if (!current()) return;
	if (!ready.ok) {
		slots[index] = { state: 'error', url: null, objectUrl: null, errorMsg: ready.short };
		renderSlot(index);
		setPhotoPrepNote(ready.message);
		return;
	}
	const original = URL.createObjectURL(ready.file);
	show({ objectUrl: original, progressText: browserProgress({ stage: 'photo' }).step });
	try {
		const cutout = await browserEngine.cutOut(ready.file, { signal: skip.signal });
		if (!current()) return;
		URL.revokeObjectURL(original);
		slots[index] = { state: 'local', url: null, objectUrl: URL.createObjectURL(cutout), errorMsg: '', file: ready.file, cutout };
		renderSlot(index);
		if (ready.note) setPhotoPrepNote(ready.note);
	} catch (err) {
		if (!current()) return;
		console.warn('[forge] on-device cutout failed:', err);
		const copy = browserErrorCopy(err?.code || 'prep_timeout');
		const anotherPhoto = err?.code === 'no_subject';
		setSlotError(index, copy.title, anotherPhoto ? null : () => uploadToSlot(index, ready.file));
		setPhotoPrepNote(copy.message);
	}
}

// Photos added for "This browser" were never uploaded. A hosted engine needs
// them, so pressing Generate on one sends them through the same check, review
// and upload as any other photo. Resolves true once every one of them is up.
let sendingHeldPhotos = false;
const holdsPhotos = () => mode === 'image' && slots.some((s) => s.state === 'local');
async function sendHeldPhotos() {
	if (sendingHeldPhotos) return false;
	sendingHeldPhotos = true;
	try {
		if (!(await requireUploadAccount())) return false;
		const held = slots.map((s, i) => (s.state === 'local' ? i : -1)).filter((i) => i >= 0);
		for (const i of held) {
			if (slots[i].state === 'local') await uploadToSlot(i, slots[i].file);
		}
		return held.every((i) => slots[i].state === 'uploaded');
	} finally {
		sendingHeldPhotos = false;
	}
}

// The upload leg alone, so Retry re-sends the photo already prepared and
// reviewed instead of walking the person through the check again.
async function putToSlot(index, file, objectUrl) {
	slots[index] = { state: 'uploading', url: null, objectUrl, errorMsg: '' };
	renderSlot(index);

	const up = await presignAndPut(file);
	if (slots[index].objectUrl !== objectUrl) return; // removed while uploading
	if (!up.ok) {
		setSlotError(index, up.message, up.retryable ? () => putToSlot(index, file, objectUrl) : null);
		if (up.detail && up.detail !== up.message) setPhotoPrepNote(up.detail);
		return;
	}
	// Success — keep the local blob preview, remember the public URL.
	slots[index] = { state: 'uploaded', url: up.url, objectUrl, errorMsg: '' };
	renderSlot(index);
}

// `retry`, when given, is what the tile's Retry button does (re-send the same
// photo); without it Retry opens the picker.
function setSlotError(index, message, retry = null) {
	const s = slots[index];
	// Keep any local preview so the user sees what failed.
	slots[index] = {
		state: 'error',
		url: null,
		objectUrl: s.objectUrl || null,
		errorMsg: message,
		retry,
	};
	renderSlot(index);
}

function uploadedUrls() {
	return slots.filter((s) => s.state === 'uploaded' && s.url).map((s) => s.url);
}

// Sketch slot ------------------------------------------------------------------
// One drawing, built from the same .view-slot kit as the photo slots so every
// state (empty / uploading / uploaded / error) is already designed.

function sketchSlotEl() {
	return els.sketchGrid?.querySelector('.view-slot') || null;
}

function buildSketchSlot() {
	if (!els.sketchGrid || els.sketchGrid.childElementCount) return;
	const slot = document.createElement('div');
	slot.className = 'view-slot';
	slot.tabIndex = 0;
	slot.setAttribute('role', 'button');
	slot.innerHTML = `
		<div class="vs-empty">
			<span class="vs-icon" aria-hidden="true">✎</span>
			<span class="vs-label"></span>
		</div>
		<div class="vs-uploading">
			<div class="shimmer" aria-hidden="true"></div>
			<span class="vs-uploading-text"></span>
		</div>
		<img loading="lazy" decoding="async" class="vs-thumb" alt="" />
		<span class="vs-badge"></span>
		<button type="button" class="vs-remove">×</button>
		<div class="vs-error">
			<span class="vs-error-msg"></span>
			<button type="button" class="vs-retry"></button>
		</div>`;

	slot.querySelector('.vs-remove').addEventListener('click', (e) => {
		e.stopPropagation();
		clearSketch();
	});
	slot.querySelector('.vs-retry').addEventListener('click', (e) => {
		e.stopPropagation();
		if (sketch.state === 'error' && sketch.retry) sketch.retry();
		else openSketchPicker();
	});
	slot.addEventListener('click', () => {
		if (sketch.state === 'empty' || sketch.state === 'error') openSketchPicker();
	});
	slot.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			if (sketch.state === 'empty' || sketch.state === 'error') openSketchPicker();
		}
	});
	slot.addEventListener('dragover', (e) => {
		e.preventDefault();
		e.dataTransfer.dropEffect = 'copy';
		slot.classList.add('drop-target');
	});
	slot.addEventListener('dragleave', () => slot.classList.remove('drop-target'));
	slot.addEventListener('drop', (e) => {
		e.preventDefault();
		slot.classList.remove('drop-target');
		const file = e.dataTransfer.files?.[0];
		if (file) uploadSketch(file);
	});

	els.sketchGrid.appendChild(slot);
	renderSketchSlot();
}

function openSketchPicker() {
	if (!els.sketchFileInput) return;
	els.sketchFileInput.value = '';
	els.sketchFileInput.click();
}

function renderSketchSlot() {
	const el = sketchSlotEl();
	if (!el) return;
	el.dataset.state = sketch.state;
	// The slot's fixed labels are written here, not in its markup, so a
	// language switch (onLocaleChange re-runs this) rewrites them too.
	const name = ft('forge.ui.sketch_aria', 'Sketch');
	el.querySelector('.vs-label').textContent = name;
	el.querySelector('.vs-badge').textContent = name;
	el.querySelector('.vs-uploading-text').textContent = ft('forge.ui.slot_uploading', 'Uploading…');
	el.querySelector('.vs-retry').textContent = ft('forge.ui.slot_retry', 'Retry');
	el.querySelector('.vs-remove').setAttribute('aria-label', ft('forge.ui.sketch_remove_arialabel', 'Remove sketch'));
	const img = el.querySelector('.vs-thumb');
	if (sketch.objectUrl) {
		img.src = sketch.objectUrl;
		img.alt = ft('forge.ui.sketch_alt', 'Your sketch');
	} else {
		img.removeAttribute('src');
		img.alt = '';
	}
	el.querySelector('.vs-error-msg').textContent = sketch.errorMsg || ft('forge.ui.slot_upload_failed', 'Upload failed');
	const labels = {
		empty: () => ft('forge.ui.sketch_aria_empty', 'Sketch, empty, add a drawing'),
		uploading: () => ft('forge.ui.sketch_aria_uploading', 'Sketch, uploading'),
		uploaded: () => ft('forge.ui.sketch_aria_uploaded', 'Sketch, uploaded'),
		error: () => ft('forge.ui.sketch_aria_error', 'Sketch, upload failed'),
	};
	el.setAttribute('aria-label', labels[sketch.state]?.() || ft('forge.ui.sketch_aria', 'Sketch'));
}

function clearSketch() {
	if (sketch.objectUrl) URL.revokeObjectURL(sketch.objectUrl);
	Object.assign(sketch, { state: 'empty', url: null, objectUrl: null, errorMsg: '', retry: null });
	setSketchGuardNote('');
	renderSketchSlot();
}

async function uploadSketch(file) {
	// Same intake as the photo slots: judged by its bytes, converted when the
	// lane could not read it as is, refused with a reason otherwise.
	const ready = await normalizeForgeImage(file);
	if (!ready.ok) {
		if (sketch.objectUrl) URL.revokeObjectURL(sketch.objectUrl);
		Object.assign(sketch, { state: 'error', url: null, objectUrl: null, errorMsg: ready.short, retry: null });
		renderSketchSlot();
		setSketchGuardNote(ready.message);
		return;
	}
	file = ready.file;
	// A blank page, a dot or a scribble over the whole frame gives the sketch
	// model nothing to build from. Say so here, before the file reaches storage
	// and before a generation slot is spent on it.
	const out = await guardSketchFile(file, sendSketch);
	if (out && out.ok === false && out.code) {
		if (sketch.objectUrl) URL.revokeObjectURL(sketch.objectUrl);
		Object.assign(sketch, {
			state: 'error',
			url: null,
			objectUrl: null,
			errorMsg: ft('forge.ui.sketch_unclear', 'Draw a clearer outline'),
		});
		renderSketchSlot();
		setSketchGuardNote(out.message);
	}
}

async function sendSketch(file) {
	if (!(await requireUploadAccount())) {
		Object.assign(sketch, { state: 'error', url: null, errorMsg: UPLOAD_SIGN_IN_SHORT, retry: () => sendSketch(file) });
		renderSketchSlot();
		return { ok: true };
	}
	if (sketch.objectUrl) URL.revokeObjectURL(sketch.objectUrl);
	Object.assign(sketch, {
		state: 'uploading',
		url: null,
		objectUrl: URL.createObjectURL(file),
		errorMsg: '',
		retry: null,
	});
	setSketchGuardNote('');
	renderSketchSlot();

	const up = await presignAndPut(file);
	if (up.ok) Object.assign(sketch, { state: 'uploaded', url: up.url, errorMsg: '' });
	else Object.assign(sketch, { state: 'error', url: null, errorMsg: up.message, retry: up.retryable ? () => sendSketch(file) : null });
	renderSketchSlot();
	return { ok: true };
}

function setSketchGuardNote(message) {
	const note = els.sketchGuardNote;
	if (!note) return;
	note.textContent = message;
	note.classList.toggle('is-hidden', !message);
}

els.drawSketchBtn?.addEventListener('click', async () => {
	const { openSketchCanvas } = await import('./forge-studio/sketch-canvas.js');
	const file = await openSketchCanvas();
	if (file) uploadSketch(file);
});

function firstPreviewUrl() {
	const s = slots.find((x) => x.state === 'uploaded' && (x.objectUrl || x.url));
	return s ? s.objectUrl || s.url : null;
}

// Job submission --------------------------------------------------------------

// Headers for a forge request, including the BYOK provider key (geometry path)
// when the user has entered one. The key rides a header, never the URL.
function forgeHeaders(extra) {
	const h = { ...CLIENT_HEADERS, ...extra };
	if (providerKey) h['x-forge-provider-key'] = providerKey;
	// Carry the holder's $THREE tier pass so an eligible holder clears the High-tier
	// gate (and gets their free-lane multiplier). No-op for anonymous users — the
	// request simply proceeds at the base entitlement.
	attachTierPass(h);
	return h;
}

// The request body for one generation, built from the composer's inputs. Kept
// separate from the POST so the page can record the exact request (and join a
// live record of the same one) before anything is sent.
function composeJobBody({ prompt, imageUrls, skipValidation, payment, seed, progressId }) {
	const base = { path: selectedEngine.path, tier: selectedTier, backend: selectedEngine.backend };
	const body =
		Array.isArray(imageUrls) && imageUrls.length
			? { image_urls: imageUrls, prompt: prompt || undefined, ...base }
			// Granite art-director pass (server-side, fail-soft): rewrites the raw
			// prompt into a richer single-subject spec with per-part PBR materials
			// and photoreal cues before it drives the reference image. Text-to-3D
			// only — the director rewrites a prompt, and an image submission has
			// none to rewrite.
			// The page's art-director switch (src/forge-director-pref.js) turns it off.
			: { prompt, aspect_ratio: aspectRatio, director: directorEnabled(), ...base };
	// Match my photo (Pixal3D): tag each uploaded view with the slot it actually
	// sits in (Front/Back/Left/Right → front/back/left/right), so a user who
	// drag-reordered or skipped a slot still gets the label they placed the
	// photo under, not a blind 0/1/2/3 guess. One photo + the opt-in asks the
	// worker to synthesize the other three sides instead (MV-Adapter).
	if (selectedEngine.backend === 'pixal3d' && Array.isArray(imageUrls) && imageUrls.length) {
		const pixal3dLabels = catalog?.backends?.find((b) => b.id === 'pixal3d')?.view_labels;
		if (Array.isArray(pixal3dLabels)) {
			const uploadedSlotIndexes = slots
				.map((s, i) => (s.state === 'uploaded' && s.url ? i : -1))
				.filter((i) => i >= 0);
			body.view_labels = uploadedSlotIndexes.map((i) => pixal3dLabels[i] ?? null);
		}
		if (imageUrls.length === 1 && els.pixal3dFillSides?.checked) body.fill_other_sides = true;
	}
	// What this maker said they are building for, remembered from an earlier
	// model. Absent until they answer once; the server ignores an unknown value.
	const destination = storedForgeDestination();
	if (destination) body.destination = destination;
	// Share funnel: this visit began at a shared creation's "make your own"
	// button (/forge?from=share). Remembered for the tab so the first
	// generation is attributed even after the query string is gone.
	if (cameFromShare()) body.source = 'share';
	// Reproducibility: see mintSeed(). Absent on a job replayed from the gallery,
	// where the original seed was never recorded, so that path stays as it was.
	if (Number.isInteger(seed)) body.seed = seed;
	// Trace id for the pre-submit progress channel (see startProgressWatch). The
	// server crumbs each finished milestone against it while this request is still
	// open. Purely additive: omit it and the response is identical.
	if (progressId) body.progress_id = progressId;
	// Caller already saw the vision warning and chose to proceed (Consumer 1).
	if (skipValidation) body.skip_validation = true;
	// Pay-per-use proof: a non-holder who paid $THREE for this High generation
	// presents the settled payment so the server's gate is satisfied per use.
	if (payment?.paymentId && payment?.refId) {
		body.payment_id = payment.paymentId;
		body.ref_id = payment.refId;
	}
	return honoredRequest(body);
}

// Notes are functions, not constants: a constant would be read once at load,
// before the reader's catalog arrives, and stay English.
const joiningNote = () =>
	ft(
		'forge.ui.joining_note',
		'This request is already being started, by another tab or an earlier visit. Waiting for that generation instead of starting a second one.',
	);

// Send one generation request. `idempotencyKey` is the key recorded with it:
// a duplicate under the same key collects the first job rather than making one.
async function startJob(body, idempotencyKey) {
	// Platform-keyed High is the $THREE-gated combination — mint/refresh the holder's tier
	// pass and AWAIT it so forgeHeaders attaches a fresh, RPC-free proof on this very
	// request. An eligible holder then clears the server gate even if a live on-chain read
	// would hiccup, and even when they submit faster than the background primeTierPass()
	// could finish. An eligible *connected* wallet (no signed-in account) signs once here to
	// prove ownership — interactive only when eligible so a non-holder is never popped a
	// signature; a signed-in holder still mints silently via their session. No-op for
	// anonymous callers, the free tiers, and BYOK High (server-exempt — no pass needed).
	if (highTierNeedsPass()) await getTierPass({ interactive: Boolean(_highAccess?.eligible) });

	const { res, data } = await postGenerationOnce({
		url: '/api/forge',
		body,
		key: idempotencyKey,
		headers: forgeHeaders(),
		onWaiting: () => setLaneNote(joiningNote()),
		isCancelled: () => pollAbort,
	});
	// What a refusal means is read once for both composers
	// (src/forge-submit-refusal.js), so /forge and /forge-studio say the same.
	const refusal = submitRefusal(res.status, data, res.headers);
	if (refusal) {
		// A region-excluded engine: remember it so the picker disables it.
		if (refusal.regionRestricted && refusal.backend) restrictedEngines.add(refusal.backend);
		throw refusal;
	}
	return data;
}

const queueNote = () =>
	ft(
		'forge.ui.queue_note',
		'The engine is finishing earlier jobs. Yours is queued and will run at full quality, nothing is downgraded.',
	);
const patchyNetworkNote = () =>
	ft('forge.ui.patchy_network_note', 'Your connection dropped. Still holding this generation, it keeps running on the server.');
const offlineNote = () =>
	ft(
		'forge.ui.offline_note',
		'You are offline. Your model is still being made on the server, and this page picks it back up as soon as you are connected.',
	);

// `stats.finishedAway` comes back true when the job turned out to be done on
// the first status check after the user was gone (a resumed visit, or a tab
// that sat in the background), so the result can say it finished meanwhile.
async function pollUntilDone(jobId, stats = {}) {
	const hidden = createHiddenClock();
	// Foreground time only: a backgrounded tab must not burn the run budget.
	const runNow = () => performance.now() - hidden.hiddenMs();
	let deadline = runNow() + MAX_POLL_MS;
	// Queue-state tracking: when the engine reports the job is waiting for a GPU
	// (healthy but busy, one generation per instance), say so instead of showing
	// a silent spinner that reads as a hang. Restored when the job starts running.
	// A short grace (a few polls) filters out dispatch latency: every job passes
	// through "queued" for a beat even when a GPU is free.
	let queuedPolls = 0;
	let inQueue = false;
	// Flaky-network state: when the first transport failure lands, back off
	// exponentially and tell the user the job is safe rather than killing it.
	let backoffMs = POLL_INTERVAL_MS;
	let offlineSince = 0;
	let firstAfterAway = Boolean(stats.resumed);
	try {
		return await runPollLoop();
	} finally {
		hidden.stop();
	}

	async function runPollLoop() {
		while (!pollAbort && runNow() < deadline) {
			await sleepUntilVisibleOrElapsed(backoffMs);
			if (pollAbort) return null;
			// Nobody has looked at this tab for a while: stop asking the server and
			// ask again the moment the tab is shown. The hidden time never counts
			// against the run budget (runNow is foreground-only).
			if (hidden.hiddenStreakMs() >= POLL_HIDDEN_PAUSE_MS) {
				await waitUntilVisible();
				if (pollAbort) return null;
				firstAfterAway = true;
			}

			let data;
			try {
				data = await fetchJobStatus(`/api/forge?job=${encodeURIComponent(jobId)}`, {
					headers: forgeHeaders(),
				});
			} catch (err) {
				if (err?.kind !== 'transport') throw err;
				if (!offlineSince) offlineSince = runNow();
				// The job is alive on the server whatever the network is doing, so a
				// long outage only changes what the notice says. The poll keeps
				// backing off, wakes the moment the device is online again, and
				// picks the job back up.
				setLaneNote(runNow() - offlineSince > POLL_TRANSPORT_GRACE_MS ? offlineNote() : patchyNetworkNote());
				backoffMs = nextBackoff(backoffMs, POLL_MAX_BACKOFF_MS);
				continue;
			}
			if (offlineSince) {
				// Back online: drop the patchy-network notice and restore whatever the
				// job state itself has to say.
				offlineSince = 0;
				backoffMs = POLL_INTERVAL_MS;
				setLaneNote(inQueue ? queueNote() : '');
			}
			if (data.error === 'unconfigured') {
				const e = forgeErrorFromResponse(503, { ...data, error: 'unconfigured' });
				e.kind = 'unconfigured';
				throw e;
			}
			// A malformed or missing handle can never resolve: fail immediately
			// instead of spinning out the full run budget on a stale resume.
			if (data.error === 'invalid_job' || data.error === 'missing_job') {
				throw forgeErrorFromResponse(404, data);
			}
			// The server's elapsed is the JOB's age, measured from the row's
			// created_at; the local meter only knows when THIS tab started counting.
			// Those agree for a job submitted here and diverge for every other case:
			// a resumed session, a coalesced job that joined work already in flight,
			// or a failover successor. Re-anchor the meter to the server's figure so
			// the elapsed readout and the cold-start countdown describe the
			// generation rather than the tab, while the 1s tick keeps them moving
			// smoothly between polls.
			// One place folds the poll into the stage timeline: queued vs running, the
			// lane a poll-time failover moved to, and a reference view that only
			// becomes visible now (coalesced job, resumed session, failover successor).
			// A lane change means a new, younger job row, the one case where the lane
			// clock may go back.
			const laneBefore = timeline.backend();
			timeline.applyPoll(data);
			anchorElapsed(data.elapsed_seconds, { laneChanged: timeline.backend() !== laneBefore });
			if (data.status === 'done' && data.glb_url) {
				stats.finishedAway = firstAfterAway;
				return data;
			}
			firstAfterAway = false;
			if (data.status === 'failed') {
				// The server names the configured lanes that can still serve a fresh
				// retry of this request (retry_backends), carry them so the catch can
				// auto-hop to a backup engine instead of dead-ending.
				const e = forgeJobFailedError(data.error, 'generation_failed');
				if (data.retryable && Array.isArray(data.retry_backends) && data.retry_backends.length) {
					e.kind = 'lane_failed';
					e.retryBackends = data.retry_backends;
				}
				throw e;
			}
			if (data.status === 'queued') {
				// Time spent in line must not consume the run budget: a queued job is
				// alive and will get the full window once a GPU picks it up.
				deadline = runNow() + MAX_POLL_MS;
				queuedPolls += 1;
				// A cold worker has its own designed state in the timeline; the queue
				// notice is for a warm lane that is simply busy, so it never doubles up.
				if (!inQueue && queuedPolls >= 3 && !timeline.isCold()) {
					inQueue = true;
					setLaneNote(queueNote());
				}
			}
			if (data.status === 'running') {
				queuedPolls = 0;
				if (inQueue) {
					inQueue = false;
					setLaneNote('');
				}
				// Poll-time failover: the server moved this job onto a backup lane and
				// keeps it running under the same id. Surface the switch so the user
				// sees which engine is now serving, rather than a silent swap.
				if (data.failover_note) {
					setLaneNote(data.failover_note);
				} else if (data.failover_from && data.backend && data.backend !== data.failover_from) {
					// TripoSG is the last-resort photo lane and returns shape only, so
					// say so now rather than let an untextured result read as a bug.
					const shapeOnly =
						data.backend === 'triposg'
							? ` ${ft('forge.ui.failover_shape_only', 'It returns the shape without textures.')}`
							: '';
					const reason =
						data.failover_from === 'pixal3d'
							? ft('forge.ui.failover_reason_slow', '{{engine}} was taking too long.', { engine: engineLabel('pixal3d') })
							: ft('forge.ui.failover_reason_snag', '{{engine}} hit a snag.', { engine: engineLabel(data.failover_from) });
					const moved = ft(
						'forge.ui.failover_moved',
						'Your model is now being made with the standard engine ({{engine}}) from your original photo, no action needed.',
						{ engine: engineLabel(data.backend) },
					);
					setLaneNote(`${reason} ${moved}${shapeOnly}`);
				}
			}
		}
		if (pollAbort) return null;
		// The server had not called the job over when the page's own budget ran
		// out, so it is NOT reported as failed: the record is kept (keepsInflight),
		// the finalizer files the model in the gallery if it lands, and Try again
		// or a reload picks the same job back up instead of starting another.
		throw stillBeingMadeError();
	}
}

// Post the human verdict on a creation — the labeled half of the data flywheel.
function sendFeedback(payload) {
	if (!currentCreationId) return;
	fetch('/api/forge-feedback', {
		method: 'POST',
		headers: { 'content-type': 'application/json', ...CLIENT_HEADERS },
		body: JSON.stringify({ creation_id: currentCreationId, ...payload }),
		keepalive: true,
	}).catch(() => {});
}

function resetVerdict() {
	if (!els.verdict) return;
	for (const b of els.verdict.querySelectorAll('button')) {
		b.setAttribute('aria-pressed', 'false');
	}
}

// Whether this tab arrived from a shared link. The flag lives in sessionStorage
// (per tab, cleared on close) and is read back on later submits.
function cameFromShare() {
	try {
		if (openedFromShare()) sessionStorage.setItem('forge:from-share', '1');
		return sessionStorage.getItem('forge:from-share') === '1';
	} catch {
		return openedFromShare();
	}
}
cameFromShare();

// "Making this for" chips (src/shared/forge-destination-picker.js). The answer is
// written onto the model on screen and remembered for later generations.
const destinationPicker = initForgeDestinationPicker({
	picker: els.destinationPicker,
	status: els.destinationStatus,
	onChoose: (id) => sendFeedback({ destination: id }),
});

function resetCategoryPicker() {
	if (!els.categoryPicker) return;
	els.categoryPicker.querySelectorAll('.forge-cat-btn').forEach((b) => b.classList.remove('active'));
}

function sendCategory(modelCategory) {
	if (!currentCreationId) return;
	fetch('/api/forge-categorize', {
		method: 'POST',
		headers: { 'content-type': 'application/json', ...CLIENT_HEADERS },
		body: JSON.stringify({ creation_id: currentCreationId, model_category: modelCategory }),
		keepalive: true,
	}).catch(() => {});
}

// Poster capture — the visual half of every creation card. Image-intermediate
// engines store their flux reference image as the preview, but geometry-first
// and sketch lanes paint no image at all, so their gallery/showcase cards used
// to render as glyph placeholders. Once the finished mesh is standing in the
// viewer, render it onto a small studio-backdrop canvas and attach it to the
// creation row (POST /api/forge-poster — fill-only, owner-scoped, best-effort).
// The frame is read and encoded asynchronously (src/forge-poster-frame.js).
const postedPosters = new Set();

async function capturePoster(creationId) {
	if (!creationId || postedPosters.has(creationId) || !els.viewer?.toBlob) return;
	postedPosters.add(creationId);
	try {
		if (!els.viewer.loaded) {
			await new Promise((resolve) =>
				els.viewer.addEventListener('load', resolve, { once: true }),
			);
		}
		// Let the materialize entrance settle so the capture is a steady frame.
		await sleep(REDUCED_MOTION ? 300 : 1500);
		// A newer generation or an opened creation replaced the model — skip.
		if (currentCreationId !== creationId) return;
		const frame = await capturePosterFrame(els.viewer);
		if (!frame) return;
		const res = await fetch('/api/forge-poster', {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...CLIENT_HEADERS },
			body: JSON.stringify({ creation_id: creationId, image: frame }),
		});
		const data = await res.json().catch(() => ({}));
		// The card for this creation is already on screen with a placeholder —
		// refresh the strip so the new poster shows without a reload.
		if (data?.stored) loadGallery();
	} catch {
		// Best-effort: a missed poster never disturbs the result flow.
	}
}

// Render the provenance badge from job metadata: how the mesh was produced
// (engine + tier + path) plus any multi-view conditioning. Shows whatever is
// known — the geometry-first path has no reference views, the image path does.
function setViewsBadge(meta) {
	if (!els.resultViews) return;
	const parts = [];
	const used = Number(meta?.views_used);
	if (Number.isFinite(used) && used >= 1) {
		parts.push(`${used} ${used === 1 ? 'view' : 'views'}`);
		if (meta.multiview) parts.push('multi-view');
	}
	if (meta?.backend) parts.push(engineLabel(meta.backend));
	if (meta?.tier) parts.push(meta.tier);
	if (meta?.path === 'geometry') parts.push('geometry-first');
	if (meta?.path === 'sketch') parts.push('sketch→3D');
	if (meta?.rigged) parts.push('already rigged');
	if (parts.length === 0) {
		els.resultViews.classList.add('is-hidden');
		els.resultViews.textContent = '';
		return;
	}
	els.resultViews.textContent = parts.join(' · ');
	els.resultViews.classList.remove('is-hidden');
}

// Surface the automated quality signal the server attached to this generation.
// Two sources, in order of confidence:
//   • quality_gate: the vision-QA verdict (semantic: does it look like the
//     prompt). A pass with a numeric score reads "Verified NN%"; a fail that
//     nonetheless shipped (best-of retry kept the top roll) reads a low-band
//     warning so the user knows to regenerate.
//   • quality: the fast deterministic scorer (structural). Used only when no
//     vision verdict exists (the trusted fast-lane path), shown as a quiet
//     "Checked" so a good draft still gets a confidence cue without a score.
// Anything unscored (QA unavailable / older gallery model) shows nothing rather
// than a fabricated number.
function setQualityBadge(meta) {
	const el = els.resultQuality;
	if (!el) return;
	const hide = () => {
		el.classList.add('is-hidden');
		el.removeAttribute('data-band');
		el.textContent = '';
		el.title = ft('forge.ui.quality_title', 'Automated quality check');
	};
	setQualityRetryChip(meta?.quality_retry);
	const gate = meta?.quality_gate;
	// A real vision verdict: qa_available and a numeric score.
	if (gate && gate.qa_available !== false && Number.isFinite(Number(gate.score))) {
		const score = Math.round(Number(gate.score));
		if (gate.pass === true) {
			el.dataset.band = 'verified';
			el.textContent = ft('forge.ui.quality_verified', 'Verified {{score}}%', { score: formatNumber(score) });
			el.title = gate.reason
				? ft('forge.ui.quality_passed_reason', 'Quality check passed: {{reason}}', { reason: gate.reason })
				: ft('forge.ui.quality_passed', 'Passed the automated quality check');
		} else {
			el.dataset.band = 'low';
			el.textContent = ft('forge.ui.quality_low', 'Low {{score}}%', { score: formatNumber(score) });
			el.title = gate.reason
				? ft('forge.ui.quality_low_reason', 'Below the quality bar: {{reason}}. Try Regenerate.', { reason: gate.reason })
				: ft('forge.ui.quality_low_generic', 'Below the automated quality bar: try Regenerate.');
		}
		el.classList.remove('is-hidden');
		return;
	}
	// No vision verdict: fall back to the fast structural scorer if it vouched.
	const q = meta?.quality;
	if (q && q.flag === 'ok') {
		el.removeAttribute('data-band');
		el.textContent = ft('forge.ui.quality_checked', 'Checked');
		el.title = ft('forge.ui.quality_fast', 'Passed the fast quality check');
		el.classList.remove('is-hidden');
		return;
	}
	hide();
}

// What the automatic quality retry did for this model (quality_retry on a done
// response from the synchronous lanes). The server writes the full sentence;
// the chip shows a short label and carries that sentence as its accessible name
// and tooltip, so a regenerated or kept-first model is never shown silently.
const QUALITY_RETRY_LABELS = {
	retry: () => ft('forge.ui.retry_regenerated', 'Regenerated once'),
	first: () => ft('forge.ui.retry_kept_first', 'Kept first of two'),
	busy: () => ft('forge.ui.retry_not_regenerated', 'Not regenerated'),
	allowance: () => ft('forge.ui.retry_not_regenerated', 'Not regenerated'),
	retry_failed: () => ft('forge.ui.retry_did_not_finish', 'Retry did not finish'),
};
function setQualityRetryChip(retry) {
	const el = els.resultQualityRetry;
	if (!el) return;
	const key = retry?.ran ? retry.kept : retry?.declined;
	const label = key ? QUALITY_RETRY_LABELS[key]?.() : null;
	const message = typeof retry?.message === 'string' ? retry.message : '';
	if (!label || !message) {
		el.classList.add('is-hidden');
		el.removeAttribute('data-kind');
		el.removeAttribute('aria-label');
		el.textContent = '';
		el.title = '';
		return;
	}
	el.dataset.kind = retry.ran ? 'ran' : 'declined';
	el.textContent = label;
	el.title = message;
	el.setAttribute('aria-label', `${label}. ${message}`);
	el.classList.remove('is-hidden');
}

// Materialize entrance — conceal the standing viewer, play the WebGL dissolve
// reveal over it (src/forge-reveal.js), then crossfade back and hand the
// final camera angle to model-viewer so the turntable continues seamlessly.
// Presentation only: any failure restores the viewer immediately.
let revealSeq = 0;
async function playMaterialize(glbUrl) {
	if (REDUCED_MOTION || !els.viewerShell) return;
	const seq = ++revealSeq;
	els.viewer.style.opacity = '0';
	try {
		const { playForgeReveal } = await import('./forge-reveal.js');
		const viewerLoaded = new Promise((resolve) => {
			if (els.viewer.loaded) return resolve();
			els.viewer.addEventListener('load', resolve, { once: true });
		});
		const end = await playForgeReveal({
			container: els.viewerShell,
			glbUrl,
			waitFor: viewerLoaded,
		});
		if (seq === revealSeq && end && Number.isFinite(end.azimuthDeg)) {
			els.viewer.cameraOrbit = `${end.azimuthDeg.toFixed(1)}deg ${homePolarFor(els.viewer, end.polarDeg).toFixed(1)}deg auto`;
		}
	} catch {
		// The standing viewer is the fallback — nothing to surface.
	} finally {
		if (seq === revealSeq) els.viewer.style.opacity = '1';
	}
}

// Show "Refine → <next tier>" only when a higher tier exists and the current
// result came from a job we can re-run (a prompt and/or reference images).
function updateRefineButton() {
	if (!els.refine) return;
	const next = nextTierAfter(currentResultTier);
	const reRunnable =
		lastJob &&
		(lastJob.prompt || (Array.isArray(lastJob.imageUrls) && lastJob.imageUrls.length));
	const tierLocked = controlStateFor({ backend: lastJob?.made?.backend }).tierLocked;
	const show = Boolean(next && reRunnable && !tierLocked);
	els.refine.classList.toggle('is-hidden', !show);
	if (show) {
		const tier = TIER_LABELS[next];
		els.refineLabel.textContent = ft('forge.ui.refine_to', 'Refine → {{tier}}', { tier });
		els.refine.title = lastJob.imageUrls?.length
			? ft('forge.ui.refine_title_reconstruction', 'Re-run this exact reconstruction at {{tier}} quality', { tier })
			: ft('forge.ui.refine_title_prompt', 'Re-run this exact prompt at {{tier}} quality', { tier });
	}
}

// The controls a run was made with, so the result can show them and Retry,
// Refine and Make another can put them back.
function selectionFor(cfg) {
	return {
		engineId: userPickedEngine ? selectedEngine.id : null,
		backend: selectedEngine.backend,
		tier: selectedTier,
		aspect: aspectRatio,
		seed: Number.isInteger(cfg.seed) ? cfg.seed : null,
		fromText: !(Array.isArray(cfg.imageUrls) && cfg.imageUrls.length),
	};
}

function restoreSelection(made, { tier = made?.tier } = {}) {
	if (tier && tier !== selectedTier) selectTier(tier);
	if (!made) return;
	if (made.engineId && made.engineId !== selectedEngine.id) {
		const btn = els.engine?.querySelector(`button[data-engine="${made.engineId}"]:not(:disabled)`);
		if (btn) {
			userPickedEngine = true;
			selectEngine(btn);
		}
	}
	if (made.fromText && made.aspect && made.aspect !== aspectRatio) {
		els.aspect?.querySelector(`button[data-aspect="${made.aspect}"]`)?.click();
	}
}

// One line under the result naming the options it was made with: the tier and
// engine that served it (from the server's answer), the reference shape and
// the seed this page sent, each only when that lane honored it.
function renderMadeWith(meta) {
	if (!els.resultMade) return;
	const made = lastJob?.made || null;
	const backend = meta?.backend || made?.backend || null;
	const tier = meta?.tier || made?.tier;
	const text = tier
		? madeWithSummary({
				tier,
				engineLabel: backend ? engineLabel(backend) : ft('forge.ui.engine_auto', 'Auto'),
				backend,
				aspect: made?.aspect,
				seed: made && (!made.backend || made.backend === backend) ? made.seed : null,
				fromText: made?.fromText,
			})
		: '';
	els.resultMade.textContent = text;
	els.resultMade.classList.toggle('is-hidden', !text);
}

// Point the cross-page result actions at this model. Also called when a local
// (Modly) result gains its public copy after it was first shown.
function linkResultTools(glbUrl) {
	// Deep-link the physical lane at THIS generation. A creation id is the
	// better handle (it carries the prompt and the creator through to the
	// print), but a model that has not been persisted yet still materializes
	// from its own URL, so the action is never dead.
	const handle = currentCreationId
		? `?creation=${encodeURIComponent(currentCreationId)}`
		: glbUrl && !glbUrl.startsWith('blob:')
			? `?glb=${encodeURIComponent(glbUrl)}`
			: '';
	if (els.printIt) {
		els.printIt.href = `/print${handle}`;
		// Someone who came to print gets that as the next step.
		const wanted = storedForgeDestination() === 'print';
		els.printIt.classList.toggle('btn--primary', wanted);
		els.printIt.classList.toggle('btn--ghost', !wanted);
	}
	if (els.materialize) {
		els.materialize.href = `/materialize${handle}`;
		els.materialize.hidden = false;
	}
	// Cross-link into Parts Studio with this exact model pre-loaded. A model that
	// is only in this tab has no address another page could open.
	const onPage = (path, param) => (glbUrl.startsWith('blob:') ? path : `${path}?${param}=${encodeURIComponent(glbUrl)}`);
	if (els.segmentBtn) els.segmentBtn.href = onPage('/segment', 'mesh');
	if (els.openInComposer) els.openInComposer.href = onPage('/compose', 'glb');
	if (els.irlBtn) els.irlBtn.href = onPage('/irl', 'avatar');
}

// The one image a fresh generation was rebuilt from, for surfaces that show it
// next to the model (Forge Reel's spec sheet). A photo the user uploaded is the
// input; a text prompt's painted view is the reference. Multi-view jobs and
// lanes with no reference image (geometry-first) return null: "one image in"
// must only ever be said when it is true.
function singleSourceImage(cfg, referenceUrls) {
	const uploaded = Array.isArray(cfg?.imageUrls) ? cfg.imageUrls : [];
	if (uploaded.length > 1) return null;
	const url = Array.isArray(referenceUrls) ? referenceUrls[0] : null;
	if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
	return { url, kind: uploaded.length === 1 ? 'photo' : 'reference' };
}

// A saved creation (gallery card or share link) keeps the image it was rebuilt
// from as preview_image_url: the uploaded photo in image mode, the painted
// reference on the text image path, nothing on a native text-to-3D lane. The
// record cannot tell a photo from a painted reference, so it is labelled as the
// reference image either way.
function savedSourceImage(c) {
	if (c?.multiview) return null;
	const url = c?.preview_image_url;
	return typeof url === 'string' && /^https?:\/\//i.test(url) ? { url, kind: 'reference' } : null;
}

// `glbUrl` is what the VIEWER loads and `downloadUrl` is what the Download
// button hands over. They differ for a re-opened creation that has a delivery
// variant (api/_lib/forge-store.js): the viewer takes the phone-sized meshopt +
// WebP build, the download always takes the full-resolution original. For a
// fresh generation there is only one URL and they are the same.
function showResult(glbUrl, label, meta, { autoSaved = false, downloadUrl = null, posterUrl = null, opened = false } = {}) {
	stopElapsed();
	// Every entry into the result state starts with no directed-prompt reveal:
	// only a fresh generation whose response carried one re-opens it (run()
	// dispatches it right after this). A gallery card or a share link has no
	// recorded rewrite, so it must not inherit the previous model's.
	document.dispatchEvent(
		new CustomEvent('forge:directed-prompt', { detail: { prompt: '', directedPrompt: null } }),
	);
	resetVerdict();
	resetCategoryPicker();
	if (els.categoryPicker) els.categoryPicker.hidden = false;
	destinationPicker.show();
	els.viewerShell?.classList.remove('has-load-error');
	// Show the load skeleton over the dark viewport until the GLB paints. The
	// persistent 'load'/'error' listeners below clear it.
	els.viewerShell?.classList.add('is-loading');
	// The viewer guard falls back to the original if the delivery variant will
	// not load, and shows the poster when 3D cannot be shown at all.
	noteViewerModel(els.viewer, { src: glbUrl, downloadUrl: downloadUrl || glbUrl, posterUrl });
	// The preview image paints while the GLB downloads (several MB on a phone
	// network), so the stage shows the creation at once instead of a blank veil.
	applyViewerPoster(els.viewer, els.viewerShell, posterUrl);
	els.viewer.setAttribute('src', glbUrl);
	els.viewer.setAttribute('alt', ft('forge.ui.viewer_alt_label', '3D model: {{label}}', { label }));
	// A turntable that never stops is exactly the motion prefers-reduced-motion
	// exists to silence, and it is the largest moving thing on the page. Drop it
	// for a reader who asked for less motion: camera-controls stays, so the model
	// is still fully inspectable by drag, pinch and arrow key, on their terms.
	if (REDUCED_MOTION) els.viewer.removeAttribute('auto-rotate');
	lastShownGlb = glbUrl;
	els.resultLabel.textContent = label;
	renderMadeWith(meta);
	// Real, opt-in attribution only: a byline + link to the creator's public
	// portfolio appears when this creation was forged while signed in
	// (meta.creatorUsername, set server-side). Anonymous generations — the
	// large majority — show no byline, never a fabricated one.
	if (els.resultCreator) {
		if (meta?.creatorUsername) {
			els.resultCreator.href = `/u/${encodeURIComponent(meta.creatorUsername)}`;
			els.resultCreator.textContent = ft('forge.ui.by_creator', 'by @{{name}}', { name: meta.creatorUsername });
			els.resultCreator.classList.remove('is-hidden');
		} else {
			els.resultCreator.classList.add('is-hidden');
		}
	}
	// Hide the saved chip by default; caller re-shows it for fresh generations.
	if (els.savedChip) els.savedChip.classList.add('is-hidden');
	// Same for "finished while you were away": only run() and resumeInflight()
	// know the model arrived while nobody was looking, and they re-show it.
	if (els.finishedAway) els.finishedAway.classList.add('is-hidden');
	// A fresh generation is this browser's own model: point at the model page,
	// where its maker decides who sees it (new models start unlisted) or deletes
	// it. Gallery reopens and share links never show it, since only the maker's
	// own fresh result is known to be theirs here.
	if (els.resultVisibility) {
		const own = autoSaved && currentCreationId;
		els.resultVisibility.classList.toggle('is-hidden', !own);
		if (own) els.resultVisibility.href = `/m/${encodeURIComponent(currentCreationId)}#mp-owner`;
	}
	setViewsBadge(meta);
	setQualityBadge(meta);
	if (autoSaved && els.savedChip) {
		// Re-trigger the animation by forcing a reflow.
		els.savedChip.classList.remove('is-hidden');
		void els.savedChip.offsetWidth;
		els.savedChip.style.animation = 'none';
		void els.savedChip.offsetWidth;
		els.savedChip.style.animation = '';
		// Hide after animation completes (3s).
		setTimeout(() => els.savedChip?.classList.add('is-hidden'), 3100);
	}
	linkResultTools(glbUrl);
	els.download.href = downloadUrl || glbUrl;
	// Carried to the download click handler below so the exported file's
	// metadata can name the exact engine (and, for Tripo, model version) that
	// produced it, deterministically rather than sniffed from the upstream GLB.
	els.download.dataset.engine = meta?.backend || '';
	els.download.dataset.engineVersion = meta?.engine_version || '';
	els.download.setAttribute(
		'download',
		exportFileName(label, 'glb'),
	);
	// Offer "Refine" when a higher tier exists and this job can be re-run. Use the
	// tier the result was actually produced at (meta), falling back to the current
	// selection for re-opened gallery models that don't carry tier metadata.
	currentResultTier = meta?.tier || selectedTier;
	updateRefineButton();
	showState('result');
	revealStage();
	// Manage focus across the async transition: land on the primary next action
	// (Download), but never steal focus from a user already working elsewhere,
	// e.g. a gallery card click or someone mid-typing a new prompt.
	const ax = document.activeElement;
	if (els.download && (!ax || ax === document.body || ax === els.generate)) {
		els.download.focus({ preventScroll: true });
	}
	playMaterialize(glbUrl);
	// Hand the live model to the Stylize panel (src/forge-stylize.js) so its
	// one-click geometric filters operate on the current source mesh.
	// creationId lets the slicer handoff address the creation directly instead
	// of parsing it out of a storage URL a lane may not have produced.
	document.dispatchEvent(
		new CustomEvent('forge:model-ready', {
			detail: {
				glbUrl,
				label,
				creationId: currentCreationId,
				engine: meta?.backend ? engineLabel(meta.backend) : null,
				source: meta?.source || null,
			},
		}),
	);
	// The done signal drives the confetti, the first-creation card and the
	// "what now?" card, so it waits until the model is actually on screen: a
	// file that 404s or arrives cut short gets the viewer's failure panel, not
	// a celebration over it.
	whenModelShown(els.viewer).then((shown) => {
		if (!shown) return;
		document.dispatchEvent(
			new CustomEvent('tws:feature-done', {
				// `opened`: a share link or gallery card, not a fresh generation.
				detail: { feature: 'forge', opened, model: { glbUrl, label } },
			}),
		);
	});
	if (els.forgeShareBtn) {
		els.forgeShareBtn.dataset.sharePrompt = label;
		// A share link opens a stored creation or rebuilds one from its prompt. A
		// model built here from a photo has neither, so there is nothing to link to.
		els.forgeShareBtn.hidden = meta?.backend === BROWSER_ENGINE_ID;
	}
	if (!meta?.local) hideLocalSave();
}

// Deterministic gradient from prompt text — same prompt → same colours.
function promptGradient(str) {
	let h = 0;
	for (let i = 0; i < (str || '').length; i++) h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
	const hue = Math.abs(h) % 360;
	return `linear-gradient(135deg,hsl(${hue},28%,14%) 0%,hsl(${(hue + 40) % 360},22%,10%) 100%)`;
}

function makeGradientThumb(prompt) {
	const ph = document.createElement('span');
	ph.className = 'thumb gradient-ph';
	ph.style.background = promptGradient(prompt);
	if (prompt) {
		const label = document.createElement('span');
		label.className = 'gradient-ph-text';
		label.textContent = prompt;
		ph.appendChild(label);
	}
	return ph;
}

// Load (or reload) the "Your creations" strip from durable storage.
async function loadGallery() {
	if (!els.creations) return;

	els.creations.classList.remove('is-hidden');
	els.creationsGrid.setAttribute('aria-busy', 'true');
	els.creationsGrid.innerHTML = skeletonHTML(4, 'card');

	let data;
	try {
		const res = await fetch('/api/forge-gallery?limit=24', { headers: CLIENT_HEADERS });
		data = await res.json().catch(() => ({}));
	} catch {
		els.creationsGrid.removeAttribute('aria-busy');
		els.creationsGrid.innerHTML = errorStateHTML({
			title: ft('forge.ui.gallery_load_failed_title', "Couldn't load your creations"),
			body: ft('forge.ui.gallery_load_failed_body', 'Check your connection. Your models are still saved.'),
		});
		const retry = els.creationsGrid.querySelector('[data-sk-retry]');
		if (retry) retry.textContent = ft('forge.ui.slot_retry', 'Retry');
		els.creationsGrid.querySelector('[data-sk-retry]')?.addEventListener('click', loadGallery);
		return;
	}

	els.creationsGrid.removeAttribute('aria-busy');
	const creations = Array.isArray(data?.creations) ? data.creations : [];
	if (!data?.enabled || creations.length === 0) {
		els.creations.classList.add('is-hidden');
		// An empty gallery must also drop any compare state left from a previous
		// load, or the toggle survives into a section the user cannot see.
		compare.setCreations([]);
		return;
	}
	els.creationsGrid.innerHTML = '';
	galleryCreations = creations;
	for (const c of creations) {
		const card = document.createElement('button');
		card.type = 'button';
		card.className = 'creation';
		card.title = c.prompt || ft('forge.ui.gallery_forged_model', 'Forged model');
		card.setAttribute(
			'aria-label',
			ft('forge.ui.gallery_open_arialabel', 'Open: {{name}}', {
				name: c.prompt || ft('forge.ui.gallery_forged_model_lower', 'forged model'),
			}),
		);
		if (c.id) card.dataset.creationId = c.id;

		if (c.preview_image_url) {
			const img = document.createElement('img');
			img.className = 'thumb';
			img.loading = 'lazy';
			img.decoding = 'async';
			img.alt = '';
			// The stored preview is a full-resolution render; the card box is a
			// few hundred pixels wide. Fetch it at the box's size (2x for retina).
			img.src = resizedImageUrl(c.preview_image_url, 480);
			img.onerror = () => {
				// Thumbnail URL broken — show gradient fallback.
				img.replaceWith(makeGradientThumb(c.prompt));
			};
			card.appendChild(img);
		} else {
			card.appendChild(makeGradientThumb(c.prompt));
		}

		if (c.outcome === 'accepted' || c.outcome === 'rejected') {
			const badge = document.createElement('span');
			badge.className = 'badge';
			badge.dataset.outcome = c.outcome;
			badge.textContent = c.outcome === 'accepted' ? '👍' : '👎';
			card.appendChild(badge);
		}

		// Surface multi-view provenance so the gallery reflects how each model
		// was conditioned.
		if (Number(c.views_used) > 1) {
			const mv = document.createElement('span');
			mv.className = 'badge';
			mv.style.left = '6px';
			mv.style.right = 'auto';
			mv.textContent = `${formatNumber(c.views_used)}×`;
			mv.title = fplural('forge.ui.ref_views', c.views_used, '{{count}} reference view', '{{count}} reference views');
			card.appendChild(mv);
		}

		// Engine · tier provenance, so the gallery reflects how each was made.
		if (c.backend || c.tier) {
			const prov = document.createElement('span');
			prov.className = 'badge';
			prov.style.left = '6px';
			prov.style.right = 'auto';
			prov.style.top = Number(c.views_used) > 1 ? '28px' : '6px';
			prov.textContent = [ENGINE_LABELS[c.backend] || c.backend, c.tier]
				.filter(Boolean)
				.join(' ');
			prov.title =
				`${c.path === 'geometry' ? ft('forge.ui.path_geometry', 'Geometry-first') : c.path === 'sketch' ? ft('forge.ui.path_sketch', 'Sketch to 3D') : ft('forge.ui.path_image', 'Image path')} · ${c.backend || ''}${c.engine_version ? ` ${c.engine_version}` : ''} · ${c.tier || ''}`.trim();
			card.appendChild(prov);
		}

		const meta = document.createElement('span');
		meta.className = 'meta';
		meta.textContent = c.prompt || 'Untitled';
		card.appendChild(meta);

		// In compare mode a click picks the card instead of opening it; compare
		// reports whether it consumed the click.
		card.addEventListener('click', () => {
			if (compare.handleCardClick(c)) return;
			openCreation(c);
		});

		// The card is itself a <button>, so the delete control lives beside it in
		// a positioning wrapper rather than nested inside (invalid HTML).
		const cell = document.createElement('div');
		cell.className = 'creation-wrap';
		cell.appendChild(card);
		if (c.id) cell.appendChild(makeDeleteButton(c, cell));
		if (c.id && c.glb_url) {
			const name = c.prompt || ft('forge.ui.gallery_forged_model', 'Forged model');
			const model = { creationId: c.id, href: `/m/${encodeURIComponent(c.id)}`, isPrivate: c.visibility === 'private' };
			cell.appendChild(modelMenuButton({ name, className: 'creation-del creation-menu' }, model));
		}
		els.creationsGrid.appendChild(cell);
	}
	els.creationsCount.textContent = savedCount(creations.length);
	els.creations.classList.remove('is-hidden');
	compare.setCreations(creations);
}

function savedCount(n) {
	return fplural('forge.ui.saved_count', n, '{{count}} saved', '{{count}} saved');
}

// Two-tap delete for a gallery card: the first tap arms a visible "Delete?"
// confirm state, the second (within 4s) permanently deletes the creation
// server-side (the stored model, its preview, and any uploaded reference
// photos) and drops the card in place. Blur, Escape, or the timeout disarms.
function makeDeleteButton(c, cell) {
	const del = document.createElement('button');
	del.type = 'button';
	del.className = 'creation-del';
	const restLabels = () => {
		del.textContent = '×';
		del.title = ft('forge.ui.delete_title', 'Delete this creation');
		del.setAttribute(
			'aria-label',
			ft('forge.ui.delete_arialabel', 'Delete: {{name}}', {
				name: c.prompt || ft('forge.ui.gallery_forged_model_lower', 'forged model'),
			}),
		);
	};
	restLabels();
	let armed = false;
	let disarmTimer = 0;
	const disarm = () => {
		armed = false;
		clearTimeout(disarmTimer);
		del.classList.remove('is-armed');
		restLabels();
	};
	del.addEventListener('blur', disarm);
	del.addEventListener('keydown', (e) => {
		if (e.key === 'Escape') disarm();
	});
	del.addEventListener('click', async (e) => {
		// The wrapper sits inside the card's click target visually; never let a
		// delete tap open (or compare-pick) the model underneath.
		e.stopPropagation();
		if (!armed) {
			armed = true;
			del.classList.add('is-armed');
			del.textContent = ft('forge.ui.delete_confirm', 'Delete?');
			del.title = ft('forge.ui.delete_confirm_title', 'Click again to permanently delete');
			del.setAttribute('aria-label', ft('forge.ui.delete_confirm_arialabel', 'Confirm permanent delete'));
			disarmTimer = setTimeout(disarm, 4000);
			return;
		}
		clearTimeout(disarmTimer);
		del.disabled = true;
		del.textContent = '…';
		let ok = false;
		try {
			const res = await fetch(`/api/forge-creation?id=${encodeURIComponent(c.id)}`, {
				method: 'DELETE',
				headers: CLIENT_HEADERS,
			});
			const body = await res.json().catch(() => ({}));
			// A 404 means the row is already gone (deleted from another tab); the
			// card should disappear either way.
			ok = (res.ok && body?.deleted === true) || res.status === 404;
		} catch {
			ok = false;
		}
		if (!ok) {
			del.disabled = false;
			disarm();
			del.title = ft('forge.ui.delete_failed', "Couldn't delete. Check your connection and try again.");
			return;
		}
		removeCreationFromGallery(c.id, cell);
	});
	return del;
}

// Drop a deleted creation's card in place: no refetch, no skeleton flash.
// Keeps the count, compare state, and empty state truthful, and clears the
// feedback handle so a verdict can't target the deleted row.
function removeCreationFromGallery(id, cell) {
	cell.remove();
	galleryCreations = galleryCreations.filter((x) => String(x.id) !== String(id));
	compare.setCreations(galleryCreations);
	if (els.creationsCount) els.creationsCount.textContent = savedCount(galleryCreations.length);
	if (galleryCreations.length === 0) els.creations.classList.add('is-hidden');
	if (String(currentCreationId) === String(id)) currentCreationId = null;
}

// Load a creation into the viewer — shared by gallery card clicks and the
// share-link path. `c` is a creation row from /api/forge-gallery or
// /api/forge-creation; both return the same shape.
function openCreation(c, { scroll = true } = {}) {
	currentCreationId = c.id;
	lastJob = { prompt: c.prompt || '', imageUrls: [] };
	showResult(
		c.web_glb_url || c.glb_url,
		c.prompt || ft('forge.ui.gallery_forged_model', 'Forged model'),
		{
			views_used: c.views_used,
			multiview: c.multiview,
			backend: c.backend,
			tier: c.tier,
			path: c.path,
			creatorUsername: c.creatorUsername || null,
			source: savedSourceImage(c),
		},
		{
			downloadUrl: c.glb_url,
			posterUrl: /^https?:\/\//i.test(c.preview_image_url || '') ? c.preview_image_url : null,
			opened: true,
		},
	);
	if (els.verdict) {
		for (const b of els.verdict.querySelectorAll('button')) {
			b.setAttribute('aria-pressed', String(b.dataset.outcome === c.outcome));
		}
	}
	if (scroll) els.stage.scrollIntoView({ behavior: SCROLL_BEHAVIOR, block: 'start' });
}

// Open a creation from a share link. The model belongs to whoever forged it, so
// it won't be in this browser's gallery — fetch it directly by id. If the card
// is already present (the owner re-opening their own share link), reuse it.
async function openSharedCreation(shareId) {
	const card = els.creationsGrid?.querySelector(`[data-creation-id="${shareId}"]`);
	if (card) {
		card.click();
		card.scrollIntoView({ behavior: SCROLL_BEHAVIOR, block: 'center' });
		return;
	}
	let creation = null;
	try {
		const res = await fetch(`/api/forge-creation?id=${encodeURIComponent(shareId)}`, {
			headers: CLIENT_HEADERS,
		});
		const data = await res.json().catch(() => ({}));
		creation = data?.creation || null;
	} catch {
		creation = null;
	}
	if (creation?.glb_url) {
		openCreation(creation);
		return;
	}
	// A private model answers only its maker. Signed out (a "your model is
	// ready" link opened on another device), the way to it is sign-in and back.
	const miss = sharedCreationMiss(await accountState(), location);
	showError(miss.message, { title: miss.title });
	if (miss.signIn && els.retry) {
		const action = showSignInAction(els.retry, miss.signIn);
		const ax = document.activeElement;
		if (!ax || ax === document.body || ax === els.retry) action.focus({ preventScroll: true });
	}
}

// `err` decides the main button (src/forge-recovery.js); `recover` names it outright.
function showError(message, { allowOverride = false, err = null, recover = null, title = ft('forge.ui.error_title', 'Generation failed') } = {}) {
	stopElapsed();
	// Freeze the timeline where it really got to and drop the warming card: the
	// job is over, so nothing may keep implying work is still happening.
	timeline.fail();
	stopRateLimitCountdown();
	if (els.errorTitle) els.errorTitle.textContent = title;
	els.errorMessage.classList.remove('upload-sign-in', 'upload-sign-in--panel');
	els.errorMessage.textContent = message;
	// Revealing the panel by class is not reliably announced; this is.
	announceForgeError(title, message);
	// The "Generate anyway" affordance only exists for the vision pre-check
	// rejection; every other error hides it so it can't leak across states.
	if (els.generateAnyway) els.generateAnyway.classList.toggle('is-hidden', !allowOverride);
	// The local-refine escape hatch belongs only to the rate-limit state.
	if (els.refineLocally) els.refineLocally.classList.add('is-hidden');
	// Lane-switch buttons belong only to the lane-failed state (showLaneFailed
	// re-reveals them after this reset).
	if (els.errorLanes) {
		els.errorLanes.classList.add('is-hidden');
		els.errorLanes.innerHTML = '';
		// showStorageDown relabels this group for its own contents; every other
		// state that reveals it fills it with engine switches, so reset the name.
		els.errorLanes.setAttribute('aria-label', ft('forge.ui.error_lanes_arialabel', 'Retry on another engine'));
	}
	if (els.retry) {
		els.retry.disabled = false;
		clearSignInAction(els.retry);
	}
	recovery.show(recover || recoveryFor(err, { canRetry: Boolean(lastJob) }), mode);
	showState('error');
	// A failure the user cannot see is a hang. On a stacked layout the stage sits
	// below the fold, so bring it up before moving focus into it.
	revealStage();
	// The async flow just landed on an error: put keyboard focus on the primary
	// recovery action, unless the user is already typing somewhere else.
	const ax = document.activeElement;
	if (els.retry && (!ax || ax === document.body || ax === els.generate)) {
		els.retry.focus({ preventScroll: true });
	}
}

// Making a model needs an account (api/forge.js answers 401 sign_in_required).
// The stage shows why, and a primary Sign in that returns here takes Retry's
// place, since Retry could only be refused again.
function showCreateSignIn() {
	const sessionEnded = noteSignedOut();
	showError('', {
		title: sessionEnded
			? ft('forge.ui.session_ended_title', 'Your session ended')
			: ft('forge.ui.sign_in_title', 'Sign in to make a 3D model'),
	});
	const link = renderCreateSignIn(els.errorMessage, { sessionEnded });
	const action = els.retry ? showSignInAction(els.retry, { href: link.href, label: link.textContent }) : link;
	const ax = document.activeElement;
	if (!ax || ax === document.body || ax === els.generate || ax === els.retry) action.focus({ preventScroll: true });
}

// ── Account note and sign-in round trip ─────────────────────────────────────
// Whether the visitor had a session when this page loaded. A 401 after that is a
// session that ended mid-visit, which the prompts say in those words.
let sessionWasSignedIn = false;
// A photo was turned away for want of an account. The file itself is never
// stored, so the restore note asks for it again.
let photoRefusedForSignIn = false;

async function initAccountNote() {
	for (const a of document.querySelectorAll('#forge-account-note a[data-auth]')) {
		a.href = forgeAuthHref(a.dataset.auth, location);
	}
	const state = await accountState();
	document.documentElement.dataset.forgeAccount = state;
	sessionWasSignedIn = state === 'in';
	try {
		if (state === 'in') localStorage.setItem('forge:signed-in', '1');
		else if (state === 'out') localStorage.removeItem('forge:signed-in');
	} catch {
		// Storage blocked: only the no-flash hint is lost.
	}
	// Editing tools report a refusal through the site-wide banner
	// (public/sign-in-watch.js), which reads this to say the session ended.
	if (sessionWasSignedIn) document.documentElement.dataset.sessionSignedIn = '1';
}

// The server just refused this visitor for want of a session. Show the account
// note with its sign-in links again, and return whether that session ended
// mid-visit (as opposed to never having existed).
function noteSignedOut() {
	document.documentElement.dataset.forgeAccount = 'out';
	try {
		localStorage.removeItem('forge:signed-in');
	} catch {
		// Storage blocked: nothing to forget.
	}
	const note = document.getElementById('forge-account-note');
	const text = document.getElementById('forge-account-note-text');
	if (sessionWasSignedIn && note && text) {
		note.dataset.state = 'ended';
		text.textContent = ft(
			'forge.ui.session_ended_note',
			'Your session ended. Sign in again to keep making models: your prompt and settings come back with you.',
		);
	}
	return sessionWasSignedIn;
}

// What the composer holds right now, saved when a sign-in link is followed.
function readComposerDraft() {
	return {
		prompt: els.prompt?.value || '',
		mode,
		tier: selectedTier,
		engineId: userPickedEngine ? selectedEngine.id : null,
		aspect: aspectRatio,
		hadPhotos: photoRefusedForSignIn || slots.some((s) => s.state !== 'empty') || sketch.state !== 'empty',
		creationId: lastShownGlb ? currentCreationId : null,
	};
}

// Put the saved composer back after the round trip, ready to generate in one
// click. A generation still in flight or a share link keeps the stage; the
// composer is restored either way.
async function restoreSignInDraft() {
	const draft = takeSignInDraft(globalThis.localStorage);
	if (!draft) return;
	const tab = document.getElementById(`tab-${draft.mode}`);
	if (draft.mode !== mode && tab && !tab.hidden) setMode(draft.mode);
	selectTier(draft.tier);
	if (draft.engineId) {
		const btn = els.engine?.querySelector(`button[data-engine="${draft.engineId}"]:not(:disabled)`);
		if (btn) {
			userPickedEngine = true;
			selectEngine(btn);
		}
	}
	els.aspect?.querySelector(`button[data-aspect="${draft.aspect}"]`)?.click();
	if (draft.prompt && els.prompt) {
		els.prompt.value = draft.prompt;
		els.prompt.dispatchEvent(new Event('input', { bubbles: true }));
	}
	const note = document.getElementById('forge-account-note');
	const text = document.getElementById('forge-account-note-text');
	if (note && text) {
		note.dataset.state = 'restored';
		text.textContent = restoredDraftNote(draft);
	}
	const stageBusy = Boolean(readInflight() || window.__forgeShareId);
	if (stageBusy) return;
	if (draft.creationId) await reopenCreation(draft.creationId);
	els.generate?.scrollIntoView({ block: 'center' });
	els.generate?.focus({ preventScroll: true });
}

// Reopen the model that was on screen when the visitor left to sign in, so an
// edit they were about to make is one click away again. Quiet on failure: the
// model is in their creations either way.
async function reopenCreation(id) {
	try {
		const res = await fetch(`/api/forge-creation?id=${encodeURIComponent(id)}`, { headers: CLIENT_HEADERS });
		const data = await res.json().catch(() => ({}));
		if (data?.creation?.glb_url) openCreation(data.creation, { scroll: false });
	} catch {
		// Offline or gone: the gallery still lists it.
	}
}

// Asked before the generating panel opens, so a signed-out visitor is never
// shown a timeline for a job the server will refuse.
async function requireCreateAccount() {
	if (await signedInForUploads()) return true;
	showCreateSignIn();
	return false;
}

// Every automatic backup lane is exhausted — the one moment the user may see
// an error, so it must not be a dead end. Alongside Try again, render a
// one-click button per remaining configured engine: clicking flips the picker
// (visible switch) and re-runs the same composer inputs, nothing re-entered.
function showLaneFailed(message, backends, { title = ft('forge.ui.lane_failed_title', 'Engine hit a snag'), err = null } = {}) {
	showError(message || ft('forge.ui.lane_failed', 'That engine hit a snag mid-generation.'), { title, err });
	if (!els.errorLanes || !lastJob) return;
	const buttons = (backends || []).filter((id) => ENGINE_LABELS[id] || catalog?.backends?.some((b) => b.id === id));
	if (!buttons.length) return;
	let lead = null;
	for (const id of buttons) {
		const info = catalog?.backends?.find((b) => b.id === id);
		const label = ENGINE_LABELS[id] || info?.label || id;
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'btn btn-ghost';
		btn.textContent = info?.free
			? ft('forge.ui.try_on_free', 'Try on {{engine}} (free)', { engine: label })
			: ft('forge.ui.try_on', 'Try on {{engine}}', { engine: label });
		btn.addEventListener('click', () => {
			if (!lastJob) return;
			// The picker flip is the affordance: the user sees exactly which engine
			// serves the retry. Fall back to a plain same-lane retry if the button
			// for that engine isn't live on this deployment.
			selectEngineByBackend(id);
			run(lastJob);
		});
		els.errorLanes.appendChild(btn);
		if (info?.free) lead ??= btn;
	}
	els.errorLanes.classList.remove('is-hidden');
	// Another free engine beats the one that just failed. A paid one stays a choice.
	if (lead) recovery.lead(lead);
}

// Object storage is rejecting us, so no lane can finish a generation: every one
// of them has to park a reference image or a finished mesh in the bucket. This
// is the one failure class where "try another engine" is a lie, so instead of
// offering it we tell the user plainly what broke, that it is ours and not
// theirs, and what still works right now: every model they already forged is
// served from the public CDN and opens, downloads and refines exactly as before.
// Retry stays, on the same live countdown as the quota state, because a fixed
// credential recovers within seconds without a redeploy.
function showStorageDown({ retryAfter = 60, message = '' } = {}) {
	stopElapsed();
	timeline.fail();
	stopRateLimitCountdown();
	if (els.generateAnyway) els.generateAnyway.classList.add('is-hidden');

	const canRefineLocally = Boolean(lastShownGlb && els.viewer.getAttribute('src'));
	if (els.refineLocally) els.refineLocally.classList.toggle('is-hidden', !canRefineLocally);

	if (els.errorTitle) els.errorTitle.textContent = ft('forge.ui.storage_down_title', 'Our storage is down, not your prompt');

	// The alternative that genuinely works while the bucket is unreachable. This
	// row is normally the engine-switch group, so it says what it holds now.
	if (els.errorLanes) {
		els.errorLanes.innerHTML = '';
		els.errorLanes.setAttribute('aria-label', ft('forge.ui.storage_works_arialabel', 'What still works while storage recovers'));
		const seeSaved = document.createElement('button');
		seeSaved.type = 'button';
		seeSaved.className = 'btn btn-ghost';
		seeSaved.textContent = ft('forge.ui.open_saved', 'Open a saved model');
		seeSaved.addEventListener('click', () => {
			els.creations?.scrollIntoView({ behavior: SCROLL_BEHAVIOR, block: 'start' });
			els.creationsGrid?.querySelector('button, [tabindex]')?.focus?.({ preventScroll: true });
		});
		els.errorLanes.appendChild(seeSaved);
		els.errorLanes.classList.remove('is-hidden');
	}

	let remaining = Math.max(1, Math.ceil(retryAfter));
	const base =
		message ||
		ft(
			'forge.ui.storage_paused',
			'3D generation is paused while our asset storage recovers. Nothing you did caused this and nothing was charged.',
		);
	const tail = canRefineLocally
		? ` ${ft('forge.ui.storage_refine_locally', 'Your current model is still here: refine it locally, no storage needed.')}`
		: '';
	const render = () => {
		const when =
			remaining > 0
				? ft('forge.ui.storage_retry_in', 'Retrying is available in {{time}}.', { time: formatSeconds(remaining) })
				: ft('forge.ui.storage_retry_now', 'You can try again now.');
		els.errorMessage.textContent = `${base} ${when}${tail}`;
	};
	if (els.retry) els.retry.disabled = remaining > 0;
	render();
	showState('error');
	revealStage();
	// Once, not on every countdown tick: #state-error has no live role.
	announceForgeError(els.errorTitle?.textContent || '', base);

	rateLimitTimer = setInterval(() => {
		remaining -= 1;
		if (remaining <= 0) {
			// Only the clock ends: the offer to build on this computer stays up.
			clearInterval(rateLimitTimer);
			rateLimitTimer = null;
			if (els.retry) els.retry.disabled = false;
		}
		render();
	}, 1000);
}

// Throttle state (src/forge-throttle.js): a wait is not a failure. The panel
// says which wait it is (a busy provider, our own pacing, the account limit or
// the paid daily cap), counts down the server's own number, retries a busy
// provider once by itself (cancellable) and keeps the prompt and settings. When
// a model is already on screen, local Refine needs no API and never throttles.
let rateLimitTimer = null;
const throttlePanel = createThrottlePanel({
	els: {
		panel: document.getElementById('state-error'),
		title: els.errorTitle,
		message: els.errorMessage,
		retry: els.retry,
		lanes: els.errorLanes,
		refineLocally: els.refineLocally,
	},
	onRetry: () => retryLastJob(),
	actions: {
		photo: () => {
			setMode('image');
			slotEl(0)?.focus();
		},
		free_engine: goToEnginePicker,
	},
	buttonClass: 'btn btn-ghost',
	primaryButtonClass: 'btn btn--primary',
	signInUrl: uploadSignInUrl(),
});
function stopRateLimitCountdown() {
	if (rateLimitTimer) {
		clearInterval(rateLimitTimer);
		rateLimitTimer = null;
	}
	throttlePanel.stop();
	localOffer.hide();
	recovery.reset();
}

function goToEnginePicker() {
	showState('empty');
	els.engine?.scrollIntoView({ behavior: SCROLL_BEHAVIOR, block: 'center' });
	els.engine?.querySelector('button:not([disabled])')?.focus({ preventScroll: true });
}

// The composer, on the input the failure asks the person to change.
function goToComposer() {
	showState('empty');
	const field = mode === 'image' ? slotEl(0) : mode === 'sketch' ? sketchSlotEl() : els.prompt;
	field?.scrollIntoView({ behavior: SCROLL_BEHAVIOR, block: 'center' });
	field?.focus({ preventScroll: true });
}

// What Try again becomes when the same request cannot succeed (src/forge-recovery.js).
const recovery = createRecoveryAction({
	retry: els.retry,
	lanes: els.errorLanes,
	primaryClass: 'btn--primary',
	secondaryClass: 'btn--ghost',
	onEdit: goToComposer,
	onEngine: goToEnginePicker,
	onReload: () => {
		saveSignInDraft(globalThis.localStorage, readComposerDraft());
		location.reload();
	},
});

// No free engine can take the job: "This browser" becomes the panel's primary
// button, above Try again and the engine switches (src/forge-local-offer.js).
const localOffer = createLocalOffer({
	host: document.getElementById('local-offer'),
	retry: els.retry,
	primaryClass: 'btn--primary',
	secondaryClass: 'btn--ghost',
	readStatus: readFreeStatus,
	describe: describeLocalOffer,
});

function describeLocalOffer() {
	const problem = browserEngine?.problem;
	if (problem) {
		// Another browser or a setting can still reach the card in this computer.
		return { able: problem === 'browser' || problem === 'webgpu' || problem === 'gpu', note: browserProblemText(problem) };
	}
	const parts = [
		localSourceSlot()
			? ft('forge.ui.local_offer_has_photo', 'Builds from your first photo, in this browser.')
			: ft('forge.ui.local_offer_add_photo', 'Builds from a photo, in this browser. You add one next.'),
	];
	const { savedBytes = 0, totalBytes = 0 } = browserEngine || {};
	if (totalBytes > savedBytes) {
		parts.push(
			ft('forge.ui.local_offer_download', 'The first build downloads {{mb}} MB.', {
				mb: formatNumber(Math.round((totalBytes - savedBytes) / 1e6)),
			}),
		);
	}
	return { note: parts.join(' ') };
}

function offerLocalFor(err) {
	// Still being made on the server: the way on is to pick it back up.
	if (keepsInflight(err)) return;
	// A drawing has its own engine, so its refusals say nothing about the free ones.
	localOffer
		.consider(mode === 'sketch' ? null : err, {
			input: mode === 'image' ? 'photo' : 'text',
			isFree: (id) => Boolean(catalog?.backends?.find((b) => b.id === id)?.free),
		})
		.then(() => recovery.yieldTo(document.getElementById('local-offer')));
}

async function showThrottle(throttle) {
	stopElapsed();
	timeline.fail();
	stopRateLimitCountdown();
	if (els.generateAnyway) els.generateAnyway.classList.add('is-hidden');
	const signedIn = await signedInForUploads();
	throttlePanel.show(throttle, {
		signedIn,
		canRefineLocally: Boolean(lastShownGlb && els.viewer.getAttribute('src')),
	});
	showState('error');
	revealStage();
	announceForgeError(els.errorTitle?.textContent || '', els.errorMessage?.textContent || '');
	throttlePanel.focus();
}

// Run a job (text or image/multi-view). `cfg` = { prompt, imageUrls }.
// `handoff` is set only by a run starting its own successor (the automatic lane
// hop); every other caller is refused while a generation is already running in
// this tab, which is what makes a double click or a held Enter key one job.
async function run(cfg, { handoff = false } = {}) {
	const gateToken = runGate.enter({ handoff });
	if (!gateToken) return;
	stopRateLimitCountdown();
	if (!(await requireCreateAccount())) {
		runGate.leave(gateToken);
		return;
	}
	// The same request is already live (another tab, or this one before a
	// reload) and has its job: show that generation rather than start a second.
	const joined = inflightStore.matching(composeJobBody(cfg));
	if (joined?.jobId) {
		lastJob = cfg;
		runGate.leave(gateToken);
		await resumeInflight({ note: joinedNote() });
		return;
	}
	// Capture before the single-use payment proof is stripped below — it tells the
	// upgrade-funnel conversion which path (pay-per-use vs. hold) closed the loop.
	const wasPaidGeneration = !!cfg.payment;
	lastJob = cfg;
	lastJob.made = selectionFor(cfg);
	seedField.noteUsed(cfg.seed);
	pollAbort = false;
	currentCreationId = null;
	setBusy(true);

	const isImage = Array.isArray(cfg.imageUrls) && cfg.imageUrls.length > 0;
	const isGeometry = selectedEngine.path === 'geometry';
	const isSketch = selectedEngine.path === 'sketch';

	// Open the timeline on what we genuinely know before the request goes out:
	// which input the run starts from, which lane was picked, and whether that
	// lane paints a reference view at all. Geometry-first engines and the free
	// NVIDIA NIM lane emit the mesh straight from the prompt, so they never get a
	// reference stage. Everything after this comes from the server's answers.
	timeline.begin({
		mode: isSketch ? 'sketch' : isImage ? 'image' : 'text',
		backend: selectedEngine.backend,
		viewCount: isImage ? cfg.imageUrls.length : 0,
		localPreviewUrl: isSketch ? sketch.objectUrl || sketch.url : isImage ? firstPreviewUrl() : null,
		usesReference: !isGeometry && selectedEngine.backend !== 'nvidia',
	});
	// A fresh panel starts with no lane notice, unless an automatic engine hop
	// queued one for this very re-run.
	setLaneNote(pendingLaneNote);
	pendingLaneNote = '';
	startElapsed();
	showState('generating');
	revealStage();

	const label = cfg.prompt || (isImage ? 'Multi-view reconstruction' : '');

	// Watch the server's pre-submit milestones for THIS submission while the POST
	// below is still open, so the director's rewrite and the reference view land
	// on the stage list the moment each one genuinely finishes, not at the end.
	// Recorded before it is sent: a reload or a closed tab during the POST resends
	// this exact request under this key and collects the job it started. A
	// request already being started elsewhere is joined under ITS key and body.
	const body = joined?.body || composeJobBody({ ...cfg, progressId: mintProgressId() });
	const idempotencyKey = joined?.key || newIdempotencyKey();
	if (!joined) inflightStore.beginSubmit({ key: idempotencyKey, body, label });
	startProgressWatch(body.progress_id);

	try {
		const job = await startJob(body, idempotencyKey);
		// Cancelled while the request was open: the job exists server-side and the
		// finalizer files it, but this page must not pick it back up.
		if (pollAbort) {
			clearInflight();
			return;
		}
		// The POST answered, so it now carries every fact the crumbs were standing
		// in for. Nothing left to watch.
		stopProgressWatch();
		// The job row exists from here: the lane clock starts now, and the first
		// poll's job age corrects it.
		waitClock.accepted();
		rememberFromResponse(job);
		if (job.creation_id) currentCreationId = job.creation_id;
		// The server routed this photo to the standard engine because "Match my photo"
		// is recovering. Say so now instead of letting the swap go unmentioned.
		// A sketch request the scribble engine could not take is being built from the
		// drawing as a picture; the server says so in its own words. The views note
		// (photos a one-image engine did not read, or photos the checks left out)
		// rides along, so the page never implies coverage nobody used.
		const laneNotice = [job.failover_note || job.lane_fallback?.reason, job.views_note]
			.filter(Boolean)
			.join(' ');
		if (laneNotice) setLaneNote(laneNotice);

		// Fold every real signal the submit response carries into the timeline: the
		// lane that actually ran, the art-directed prompt, the reference view (shown
		// the moment it exists), the honest ETA, and the cold-start flag. The warm
		// baseline is the catalog estimate for that same lane, so the warming card
		// counts down a real difference rather than an invented number.
		timeline.applySubmit(job, {
			warmEtaSeconds: warmEtaFor(job.backend || selectedEngine.backend, job.path || selectedEngine.path, job.tier || selectedTier),
		});

		// The free draft lane (NVIDIA NIM) completes synchronously — the POST
		// itself returns the finished model with a null job_id. Polling that
		// null id would loop on invalid_job until the timeout, losing a result
		// that already succeeded.
		const isAsync = !(job.status === 'done' && job.glb_url);
		if (isAsync) saveInflight(job, label);
		const pollStats = {};
		const done = !isAsync ? job : await pollUntilDone(job.job_id, pollStats);
		if (pollAbort || !done) return; // cancelled
		clearInflight();

		// A pay-per-use proof is single-use and now redeemed on the server — drop it
		// so a later Retry/Refine of this job never replays a spent payment. The pay
		// sheet remembers unspent proofs across reloads; tell it this one is spent.
		if (lastJob?.payment) forgetPaidProof(lastJob.payment.paymentId);
		if (lastJob) delete lastJob.payment;

		rememberFromResponse(done);
		if (done.creation_id) currentCreationId = done.creation_id;
		// The mesh is delivered; the remaining work (durable copy already done
		// server-side, viewer load here) is the finalizing stage.
		timeline.finalizing();
		markProgressDone();
		// Prefer the poll's recorded meta; fall back to the submit response.
		showResult(
			done.glb_url,
			label || ft('forge.ui.gallery_forged_model', 'Forged model'),
			{
				views_used: done.views_used ?? job.views_used,
				multiview: done.multiview ?? job.multiview,
				backend: done.backend ?? job.backend,
				tier: done.tier ?? job.tier,
				path: done.path ?? job.path,
				quality: done.quality ?? job.quality,
				quality_gate: done.quality_gate ?? job.quality_gate,
				quality_retry: done.quality_retry ?? job.quality_retry,
				rigged: done.rigged ?? job.rigged,
				source: singleSourceImage(cfg, done.reference_image_urls ?? job.reference_image_urls),
			},
			{ autoSaved: !!done.creation_id },
		);
		showFinishedAway(pollStats.finishedAway);
		timeline.complete();
		// What the model was actually asked for. Only the reference-image lanes run
		// the art director, so `directed_prompt` is absent on every other lane and
		// the reveal stays hidden rather than showing a reconstructed guess.
		document.dispatchEvent(
			new CustomEvent('forge:directed-prompt', {
				detail: {
					prompt: cfg.prompt || '',
					directedPrompt: done.directed_prompt ?? job.directed_prompt ?? null,
					model: done.text_to_image_model ?? job.text_to_image_model ?? null,
				},
			}),
		);
		loadGallery();
		// Geometry-first and sketch lanes have no reference image — render the
		// finished mesh itself as the creation's card visual.
		if (!(done.preview_image_url ?? job.preview_image_url)) {
			capturePoster(currentCreationId);
		}
		// Conversion: if this run followed an upgrade gate, the gated High lane just
		// produced a model — close the upgrade funnel. No-op unless a gate was shown
		// recently, and fires once per gate. Only the High tier is gated.
		if ((done.tier ?? job.tier) === 'high') {
			trackUpgradeConverted({
				feature: 'forge_high',
				path: wasPaidGeneration ? 'pay_per_use' : 'hold',
				usd: wasPaidGeneration ? Number(_highAccess?.pay_per_use?.usd) || undefined : undefined,
			});
		}
	} catch (err) {
		if (pollAbort) return;
		// Every catch path either terminates this job with a designed state or
		// re-runs (which writes a fresh inflight record), so the old record is
		// dead either way. The server-side finalizer still completes the row
		// into the gallery if the lane actually finished after our timeout.
		//
		// One exception: a connection we gave up waiting on. The generation is
		// still running server-side and the inflight record is the only handle
		// this browser has on it, so clearing it here is what used to make the
		// error's own "reopen /forge to pick it back up" a lie. Keep it and the
		// resume path in boot() picks the same job back up.
		if (!keepsInflight(err)) clearInflight();
		// This job is over on every branch below (a designed error state, a gate,
		// or an automatic lane hop that starts a fresh timeline of its own), so the
		// stage list stops here rather than sitting on a spinning row.
		timeline.fail();
		if (err.kind === 'sign_in') {
			showCreateSignIn();
			return;
		}
		if (err.kind === 'unconfigured') {
			stopElapsed();
			showState('unconfigured');
			return;
		}
		// Recoverable BYOK problems — reveal + focus the key field so the user can
		// fix it and hit Retry, rather than hitting a dead end.
		if (err.kind === 'needs_key' || err.kind === 'invalid_key') {
			stopElapsed();
			els.byokRow?.classList.remove('is-hidden');
			if (els.providerKey) {
				els.providerKey.setAttribute('aria-invalid', 'true');
				els.providerKey.focus();
			}
			showError(err.message, { title: err.title, err });
			return;
		}
		if (err.kind === 'credits') {
			stopElapsed();
			showError(err.message, { title: err.title, err });
			return;
		}
		// The reference photo failed the vision pre-check. Offer "Generate anyway"
		// so a confident user is never permanently blocked by a cautious verdict.
		if (err.kind === 'not_usable') {
			showError(err.message, { allowOverride: true, title: err.title, err });
			return;
		}
		// A place in line for the image step: show it, keep it, and resubmit the
		// moment it is this person's turn. A place that lapsed resubmits too, which
		// rejoins the line (or starts at once if it has emptied). The resubmit takes
		// the run gate over, so this run's cleanup leaves the new one busy.
		if (err.kind === 'queued') {
			stopProgressWatch();
			stopElapsed();
			tabTitle.idle();
			els.generateLabel.textContent = ft('forge.ui.in_line', 'In line…');
			const outcome = await lineWaiter.wait(err.line);
			if (outcome !== 'left' && !pollAbort && lastJob) run(lastJob, { handoff: true });
			return;
		}
		// Any wait: a busy provider, our pacing, the account limit or the daily cap.
		// Designed, recoverable state with a live countdown that says which one.
		if (err.kind === 'throttled') {
			await showThrottle(err.throttle);
			offerLocalFor(err);
			return;
		}
		// Object storage is refusing us. Designed, honest, and pointed at the thing
		// that still works, instead of a raw signing complaint from the store.
		if (err.kind === 'storage_down') {
			showStorageDown({ retryAfter: err.retryAfter, message: err.message });
			offerLocalFor(err);
			return;
		}
		// High-tier $THREE gate: open the designed upsell (Get $THREE / what you hold
		// vs. need — plus the working Pay-per-use CTA) and reset to the idle composer
		// so the user can switch tier, hold, or pay.
		if (err.kind === 'hold_required') {
			stopElapsed();
			showState('empty');
			// Reflect the server's verdict back onto the composer (lock the High
			// option + the button pill/note) before opening the upsell, so the gate is
			// felt in place too — not only in the modal.
			highLocked = true;
			_highAccess = err.gate || _highAccess;
			applyHighGate();
			applyHighAffordances(err.gate);
			onGate(err.gate, gateOpts());
			return;
		}
		// A lane died mid-generation and the server has no async lane left to
		// continue on itself — but it told us which configured engines can still
		// serve this request. Hop automatically once (visible: the picker flips)
		// so a backup kicks in with zero user action; if the hop also fails,
		// surface one-click engine switches. The user never dead-ends.
		if (err.kind === 'lane_failed' && Array.isArray(err.retryBackends) && err.retryBackends.length) {
			stopElapsed();
			if (lastJob && autoLaneHops < 1 && !err.offline) {
				const failedId = selectedEngine.backend;
				if (selectEngineByBackend(err.retryBackends[0])) {
					autoLaneHops += 1;
					// Queue the switch notice for the re-run's generating panel, so the
					// automatic hop is visible (picker flip + an in-panel line), never silent.
					const hop = { engine: engineLabel(failedId), backup: engineLabel(err.retryBackends[0]) };
					pendingLaneNote = !err.regionRestricted
						? ft('forge.ui.lane_hop_snag', '{{engine}} hit a snag. Retrying on {{backup}}, no action needed.', hop)
						: territoryResolved === true
							? ft(
									'forge.ui.lane_hop_region',
									'{{engine}} is not available in your region. Generating on {{backup}} instead, no action needed.',
									hop,
								)
							: ft(
									'forge.ui.lane_hop_region_unknown',
									'{{engine}} is off because we could not confirm your location. Generating on {{backup}} instead, no action needed.',
									hop,
								);
					if (err.regionRestricted) updateEngineAvailability();
					run(lastJob, { handoff: true });
					return;
				}
			}
			if (err.regionRestricted) updateEngineAvailability();
			showLaneFailed(err.message, err.retryBackends, { err, ...((err.offline || err.regionRestricted) && { title: err.title }) });
			offerLocalFor(err);
			return;
		}
		// Region-restricted with no alternative named: disable the engine and say
		// why, so the next Generate is not the same refusal.
		if (err.kind === 'region') {
			stopElapsed();
			updateEngineAvailability();
			showError(err.message, { title: err.title, err });
			offerLocalFor(err);
			return;
		}
		// A presented pay-per-use proof was already spent — drop the stale payment so
		// Retry doesn't replay it, and re-open the pay flow for a fresh generation.
		if (err.kind === 'payment_used') {
			stopElapsed();
			const spent = lastJob?.payment;
			if (spent) forgetPaidProof(spent.paymentId);
			if (lastJob) delete lastJob.payment;
			showState('empty');
			// A remembered proof the server had already taken: pay fresh once. A fresh
			// payment is never reused, so this cannot loop.
			if (spent?.reused) payThenGenerate({ usd: spent.usd });
			else showError(err.message, { title: err.title, err });
			return;
		}
		// The proof was rejected (bad/expired) before any model — drop it and surface
		// the gate's Pay-per-use path again so the user can pay cleanly.
		if (err.kind === 'payment_invalid') {
			stopElapsed();
			const spent = lastJob?.payment;
			if (spent) forgetPaidProof(spent.paymentId);
			if (lastJob) delete lastJob.payment;
			showState('empty');
			if (spent?.reused) payThenGenerate({ usd: spent.usd });
			else if (err.gate) onGate(err.gate, gateOpts());
			else showError(err.message, { title: err.title, err });
			return;
		}
		const failure = forgeErrorDescriptor(err, 'generation_failed');
		showError(failure.message, { title: failure.title, err });
		offerLocalFor(err);
	} finally {
		// Every exit from this job (delivered, cancelled, errored, gated) ends the
		// pre-submit watch, so a poll can never outlive the run that started it.
		stopProgressWatch();
		// Only the run that still holds the tab ends the busy state: a cancelled
		// run, or one that handed off to an automatic lane hop, leaves it alone.
		if (runGate.leave(gateToken)) setBusy(false);
	}
}

const joinedNote = () =>
	ft(
		'forge.ui.joined_note',
		'This exact request is already being made, in another tab or an earlier visit. Showing that generation here instead of starting a second one.',
	);

// Resend a recorded request. One that is only holding a place in the image-step
// line waits for its turn like a fresh submit does, then goes out again under a
// new key. Null when the person gave the place up.
async function startResumedJob(inflight) {
	let key = inflight.key;
	for (;;) {
		try {
			return await startJob(inflight.body, key);
		} catch (err) {
			if (err.kind !== 'queued' || pollAbort) throw err;
			stopElapsed();
			tabTitle.idle();
			els.generateLabel.textContent = ft('forge.ui.in_line', 'In line…');
			const outcome = await lineWaiter.wait(err.line);
			if (outcome === 'left' || pollAbort) return null;
			key = newIdempotencyKey();
			inflightStore.beginSubmit({ key, body: inflight.body, label: inflight.label });
			setBusy(true);
			startElapsed();
			showState('generating');
		}
	}
}

// The result arrived on the first look after the user was away (a reopened
// page, or a tab that sat in the background). Say so on the result itself, so
// a model that is simply there is never mistaken for a fresh, instant run.
function showFinishedAway(finishedAway) {
	if (els.finishedAway) els.finishedAway.classList.toggle('is-hidden', !finishedAway);
}

// Your GPU (Modly) -----------------------------------------------------------
// An opt-in lane that runs image-to-3D on the visitor's own graphics card
// through Modly (src/modly-local.js, src/forge-modly.js). Its models join the
// engine picker as `modly:<id>` engines, the run reports Modly's real percent
// and step text, and the finished GLB enters the same result path as a cloud
// generation once it has a public copy (rig, optimize and AR need a URL).

function isModlyEngine(id) {
	return typeof id === 'string' && id.startsWith('modly:');
}

function modlyEngineLabel(id) {
	const modelId = id.slice('modly:'.length);
	return ft('forge.ui.modly_engine_label', 'Your GPU ({{name}})', { name: modly?.modelById(modelId)?.name || modelId });
}

// Models that can serve the current tab: Modly takes a photo, so only the
// photos tab offers them.
function modlyReadyModels() {
	return mode === 'image' && modly ? modly.readyModels() : [];
}

function appendModlyEngineButtons() {
	const ids = [];
	for (const m of modlyReadyModels()) {
		const id = `modly:${m.id}`;
		const btn = document.createElement('button');
		btn.type = 'button';
		Object.assign(btn.dataset, {
			engine: id,
			path: 'modly',
			backend: id,
			byok: '',
			poly: 'false',
			userimages: 'true',
			modly: '1',
			modelId: m.id,
		});
		const name = document.createElement('span');
		name.className = 'eng-label';
		name.textContent = m.name;
		const pill = document.createElement('span');
		pill.className = 'eng-free eng-local';
		pill.setAttribute('aria-hidden', 'true');
		pill.textContent = ft('forge.ui.modly_pill', 'Your GPU, free');
		btn.append(name, ' ', pill);
		const vram = m.vramGb ? ` · ${modlyVram(m.vramGb)}` : '';
		btn.title = `${ft('forge.ui.modly_btn_title', '{{name}}: runs in Modly on your own graphics card, free', { name: m.name })}${vram}`;
		btn.setAttribute('aria-label', ft('forge.ui.modly_btn_arialabel', '{{name}}, runs on your GPU, free', { name: m.name }));
		btn.setAttribute('aria-pressed', String(id === selectedEngine.backend));
		els.engine.appendChild(btn);
		ids.push(id);
	}
	return ids;
}

// Rebuild the engine picker from whatever can serve right now: the cloud
// catalog, the connected Modly models, or both. With no catalog (an older
// deployment) the picker still appears for Modly alone.
function refreshEnginePicker() {
	if (!els.engine) return;
	if (!catalog) {
		const local = modlyReadyModels().length > 0 || browserUsable();
		els.engine.closest('#forge-quality')?.classList.toggle('is-hidden', !local);
		if (!local) {
			els.engine.innerHTML = '';
			if (runsOnThisComputer()) {
				selectedEngine = { ...DEFAULT_ENGINE };
				document.documentElement.dataset.forgeEngine = '';
				reflectLocalTiers();
			}
			return;
		}
	}
	buildEngineButtons();
}

function onModlyChange(state) {
	if (state.status === 'probing') return;
	if (state.status !== 'connected' && selectedEngine.modly) userPickedEngine = false;
	// The panel shows on the prompt tab too, and Modly builds from a photo.
	if (state.status === 'connected' && mode === 'text' && modly?.readyModels().length) {
		browserChosen = false;
		setMode('image');
	}
	refreshEnginePicker();
	// Connecting is an explicit opt-in, so a first connect puts a local model in
	// the selection. A Refresh keeps whichever Modly model was already picked.
	if (state.status === 'connected' && mode === 'image' && !selectedEngine.modly) {
		const btn = els.engine?.querySelector('button[data-modly="1"]:not(:disabled)');
		if (btn) {
			userPickedEngine = true;
			browserChosen = false;
			selectEngine(btn);
		}
	}
	updateEstimate();
}

// "needs about 8 GB of graphics memory", with the figure in the reader's digits.
function modlyVram(gb) {
	return ft('forge.ui.modly_vram', 'needs about {{gb}} GB of graphics memory', { gb: formatNumber(Number(gb)) });
}

function renderModlyEstimate() {
	const model = modly?.modelById(selectedEngine.modelId);
	const parts = [
		`<strong>${ft('forge.ui.modly_est_gpu', 'Your GPU')}</strong>`,
		`<span class="est-free">${ft('forge.ui.modly_est_free', 'Free')}</span>`,
		ft('forge.ui.modly_est_runs', 'runs in Modly on this computer'),
		ft('forge.ui.modly_est_first_photo', 'builds from your first photo'),
	];
	if (model?.vramGb) parts.push(modlyVram(model.vramGb));
	els.estimate.innerHTML = parts.join(' · ');
}

// "This browser" ---------------------------------------------------------------
// The same photo-to-3D the visitor can run at /forge-local, as an engine here
// (src/forge-browser-engine.js). It needs no account, and neither the photo nor
// the model leaves the computer until the visitor asks for something that needs
// a copy on three.ws (see the copy gate below).

function runsOnThisComputer() {
	return Boolean(selectedEngine.modly || selectedEngine.browser);
}

// It builds from a photo, so only the photos tab can run it.
function browserUsable() {
	return mode === 'image' && Boolean(browserEngine?.available);
}

// Shown in the prompt tab as well, where picking it opens the photos tab. Always
// drawn, so the picker keeps its height, and disabled with the reason on a
// device that cannot run it.
function appendBrowserEngineButton() {
	if (mode === 'sketch' || !browserEngine) return;
	const btn = document.createElement('button');
	btn.type = 'button';
	Object.assign(btn.dataset, {
		engine: BROWSER_ENGINE_ID,
		path: BROWSER_ENGINE_ID,
		backend: BROWSER_ENGINE_ID,
		byok: '',
		poly: 'false',
		userimages: 'true',
		browser: '1',
	});
	const name = document.createElement('span');
	name.className = 'eng-label';
	name.textContent = engineLabel(BROWSER_ENGINE_ID);
	const pill = document.createElement('span');
	pill.className = 'eng-free eng-local';
	pill.setAttribute('aria-hidden', 'true');
	pill.textContent = ft('forge.ui.modly_pill', 'Your GPU, free');
	btn.append(name, ' ', pill);
	const what = ft('forge.ui.browser_btn_title', 'This browser: builds from one photo on your own graphics card, free. The photo is not uploaded.');
	btn.setAttribute('aria-label', what);
	btn.title = browserEngine.problem ? browserProblemText(browserEngine.problem) : what;
	btn.disabled = !browserEngine.available;
	btn.setAttribute('aria-disabled', String(btn.disabled));
	btn.setAttribute('aria-pressed', String(selectedEngine.browser === true));
	els.engine.appendChild(btn);
}

function selectBrowserButton() {
	const btn = els.engine?.querySelector('button[data-browser]:not(:disabled)');
	if (!btn) return false;
	userPickedEngine = true;
	selectEngine(btn);
	return true;
}

/** The visitor asked to build in this browser, from the picker, the panel or a link. */
function chooseBrowserEngine() {
	if (!browserEngine?.available) return false;
	browserChosen = true;
	if (mode === 'image') refreshEnginePicker();
	else setMode('image');
	if (!selectBrowserButton()) return false;
	browserEngine.check();
	if (!slots.some(hasPhoto)) slotEl(0)?.focus({ preventScroll: true });
	return true;
}

// "Generate on your computer instead", from the status line or an error panel:
// build the photo already in the composer, or ask for one. False when this page
// cannot do it, and the link then opens /forge-local, which says what is needed.
function generateOnThisComputer() {
	if (localRun) return true;
	if (els.generate.dataset.busy === '1' || !chooseBrowserEngine()) return false;
	stopRateLimitCountdown();
	if (localSourceSlot()) {
		runInBrowser();
		return true;
	}
	if (els.states.result?.classList.contains('is-hidden')) showState('empty');
	pointAtFirstSlot();
	slotEl(0)?.scrollIntoView({ behavior: SCROLL_BEHAVIOR, block: 'center' });
	return true;
}

// The support answer or the saved download changed.
function onBrowserEngineChange() {
	if (browserEngine.problem && selectedEngine.browser) {
		browserChosen = false;
		userPickedEngine = false;
	}
	refreshEnginePicker();
	reflectBrowserPanel();
	updateAspectVisibility();
	updateEstimate();
	localOffer.render();
}

function reflectBrowserPanel() {
	if (!els.browserUse || !browserEngine) return;
	els.browserUse.setAttribute('aria-disabled', String(!browserEngine.available));
	els.browserUse.setAttribute('aria-pressed', String(selectedEngine.browser === true));
	if (!els.browserNote) return;
	const reason = browserProblemText(browserEngine.problem);
	// The check answers after the page has settled. In the prompt tab the reason
	// waits for a press, so it never pushes the controls below it down.
	els.browserNote.hidden = !reason || (mode === 'text' && !browserReasonAsked);
	els.browserNote.textContent = reason;
}

function renderBrowserEstimate() {
	const source = localSourceSlot();
	const parts = [
		`<strong>${ft('forge.ui.modly_est_gpu', 'Your GPU')}</strong>`,
		`<span class="est-free">${ft('forge.ui.modly_est_free', 'Free')}</span>`,
		ft('forge.ui.browser_est_runs', 'builds in this browser'),
	];
	// A photo that was already uploaded for a hosted engine is not described as
	// staying here.
	if (!source || source.slot.state === 'local' || source.slot.state === 'preparing') {
		parts.push(ft('forge.ui.browser_est_private', 'your photo is not uploaded'));
	}
	const download = browserDownloadText(browserEngine);
	if (download) parts.push(download);
	els.estimate.innerHTML = parts.join(' · ');
}

function paintLocalProgress(elapsedS) {
	const pending = localRun.state === 'pending';
	setIndeterminate(pending);
	if (els.genProgress) els.genProgress.dataset.over = 'false';
	if (!pending) setProgress(localRun.pct);
	els.genMeta.innerHTML = ft('forge.ui.elapsed_html', 'Elapsed <strong>{{time}}</strong>', {
		time: formatSeconds(elapsedS),
	});
	if (!pending) els.genMeta.append(` · ${formatNumber(localRun.pct)}%`);
	if (localRun.step) els.genMeta.append(` · ${localRun.step}`);
}

// The photo a local engine builds from: the first view the user added. Both take
// a single image, so extra views are named as unused rather than silently dropped.
function localSourceSlot() {
	const index = slots.findIndex((s) => hasPhoto(s) && s.objectUrl);
	return index < 0 ? null : { index, slot: slots[index] };
}

function modlyErrorCopy(err, modelName) {
	switch (err?.code) {
		case 'GENERATION_FAILED':
			return {
				title: ft('forge.ui.modly_failed_title', "{{name}} couldn't finish", { name: modelName }),
				message: ft('forge.ui.modly_failed_msg', "Modly reported: {{detail}} The full trace is in Modly's log.", {
					detail: err.message,
				}),
			};
		case 'CANCELLED':
			return {
				title: ft('forge.ui.modly_cancelled_title', 'Cancelled in Modly'),
				message: ft(
					'forge.ui.modly_cancelled_msg',
					'The generation was stopped from inside the Modly app. Press Try again to run it again.',
				),
			};
		case 'NOT_RUNNING':
		case 'BLOCKED':
		case 'TIMEOUT':
			return {
				title: ft('forge.ui.modly_stopped_title', 'Modly stopped answering'),
				message: ft('forge.ui.modly_stopped_msg', '{{detail}} Make sure Modly is still open, then press Try again.', {
					detail: err.message,
				}),
			};
		case 'UNKNOWN_MODEL':
			return {
				title: ft('forge.ui.modly_unknown_title', 'Model not available in Modly'),
				message: ft('forge.ui.modly_unknown_msg', '{{detail}} Press Refresh under "Use your GPU" to reload the model list.', {
					detail: err.message,
				}),
			};
		default:
			return {
				title: ft('forge.ui.modly_generic_title', 'Modly couldn’t finish'),
				message: err?.message || ft('forge.ui.modly_generic_msg', 'Modly could not finish this generation.'),
			};
	}
}

function pointAtFirstSlot() {
	const first = slotEl(0);
	first?.focus();
	first?.classList.add('drop-target');
	setTimeout(() => first?.classList.remove('drop-target'), 600);
}

// Open the generating panel for a run on this computer.
function beginLocalRun({ backend, step, previewUrl, note = '' }) {
	const controller = new AbortController();
	localRun = { controller, pct: 0, step, state: 'pending' };
	currentCreationId = null;
	pollAbort = false;
	setBusy(true);
	timeline.begin({
		mode: 'image',
		backend,
		viewCount: 1,
		localPreviewUrl: previewUrl,
		usesReference: false,
		local: true,
	});
	setLaneNote(note);
	// A local run lives in this tab: leaving the page would stop following it.
	if (els.genLeaveHint) els.genLeaveHint.hidden = true;
	startElapsed();
	showState('generating');
	revealStage();
	return controller;
}

// Put a finished local model on the stage. `result` is what the save row and the
// copy gate work from; without a publicUrl the model is only on this computer.
function showLocalResult(result, backend) {
	releaseLocalResult();
	localResult = result;
	showResult(
		result.publicUrl || result.objectUrl,
		result.label,
		{ backend, tier: result.tier, views_used: 1, local: true },
		{ downloadUrl: result.objectUrl },
	);
	timeline.complete();
	// Not a server-side creation: the creation-scoped feedback controls
	// (verdict, category, destination) would have nothing to write to.
	if (els.verdict) els.verdict.hidden = true;
	if (els.categoryPicker) els.categoryPicker.hidden = true;
	destinationPicker.hide();
	renderLocalSave();
}

function endLocalRun(controller) {
	if (localRun?.controller === controller) localRun = null;
	if (els.genLeaveHint) els.genLeaveHint.hidden = false;
	setBusy(false);
}

async function runModly(modelId) {
	if (localRun) return;
	stopRateLimitCountdown();
	lastJob = { modly: true, modelId };
	// A Retry after Modly restarted: look for it again before giving up.
	if (modly && modly.state.status !== 'connected') await modly.connect();
	const origin = modly?.state.status === 'connected' ? modly.state.origin : null;
	const model = origin ? modly.readyModels().find((m) => m.id === modelId) : null;
	if (!origin) {
		showError(
			ft(
				'forge.ui.modly_unreachable_here_msg',
				'Forge could not reach Modly on this computer. Start Modly, then press Try again. The "Use your GPU" panel shows what the browser saw.',
			),
			{ title: ft('forge.ui.modly_unreachable_title', 'Modly is not reachable') },
		);
		offerHostedFallback({ code: 'NOT_RUNNING' });
		return;
	}
	if (!model) {
		showError(
			ft(
				'forge.ui.modly_model_gone_msg',
				"{{model}} is no longer downloaded in Modly. Pick another engine, or download it again in Modly's Models page.",
				{ model: modelId },
			),
			{ title: ft('forge.ui.modly_unknown_title', 'Model not available in Modly'), recover: 'engine' },
		);
		offerHostedFallback({ code: 'UNKNOWN_MODEL' });
		return;
	}
	const source = localSourceSlot();
	if (!source) {
		pointAtFirstSlot();
		return;
	}
	let image;
	try {
		image = source.slot.file || (await (await fetch(source.slot.objectUrl)).blob());
	} catch {
		showError(ft('forge.ui.photo_unreadable_msg', 'Forge could not read your photo. Add it again, then press Try again.'), {
			title: ft('forge.ui.photo_unreadable_title', 'Photo unavailable'),
		});
		return;
	}

	const backend = `modly:${modelId}`;
	const tier = selectedTier;
	const controller = beginLocalRun({
		backend,
		step: ft('forge.ui.modly_step_sending', 'Sending your photo to Modly'),
		previewUrl: source.slot.objectUrl,
		note:
			slots.filter(hasPhoto).length > 1
				? ft('forge.ui.modly_single_view', 'Modly builds from a single photo, so only your {{view}} view is used.', {
						view: viewLabel(source.index),
					})
				: '',
	});

	const prompt = els.imagePrompt?.value.trim() || '';
	const label = prompt || ft('forge.ui.modly_model_label', '{{name}} model', { name: model.name });
	try {
		const result = await generateWithModly(origin, {
			image,
			modelId,
			params: modlyTierParams(model.paramsSchema, tier),
			signal: controller.signal,
			onStarted: () => timeline.applySubmit({ backend, status: 'queued' }),
			onProgress: (pct, step, state) => {
				if (localRun?.controller !== controller) return;
				Object.assign(localRun, { pct, step, state: state || localRun.state });
				if (state === 'done') {
					timeline.finalizing();
				} else {
					timeline.applyPoll({ status: state === 'running' ? 'running' : 'queued' });
					timeline.setStepText(step);
				}
				elapsedRetick?.();
			},
		});

		// The mesh is on this machine. Give it a public copy so every downstream
		// tool (rig, optimize, AR, embed, save) can fetch it like a cloud result.
		Object.assign(localRun, { pct: 100, step: ft('forge.ui.modly_step_copying', 'Copying the model to three.ws storage') });
		elapsedRetick?.();
		markProgressDone();
		const objectUrl = URL.createObjectURL(result.blob);
		let publicUrl = '';
		let storageError = '';
		try {
			publicUrl = await promoteModlyGlb(result.blob, { signal: controller.signal });
		} catch (err) {
			if (controller.signal.aborted) {
				URL.revokeObjectURL(objectUrl);
				throw err;
			}
			storageError = err?.message || ft('forge.ui.storage_unavailable', 'Storage is unavailable.');
		}

		showLocalResult(
			{ objectUrl, publicUrl, storageError, blob: result.blob, label, prompt, modelName: model.name, tier, tag: 'modly' },
			backend,
		);
	} catch (err) {
		const ours = controller.signal.aborted;
		if (ours) {
			// The person pressed Cancel; generateWithModly already told Modly to stop.
			stopElapsed();
			timeline.fail();
			showState('empty');
			modly?.notify(ft('forge.ui.modly_cancelled_notify', 'Cancelled. Modly stopped the generation.'));
			els.imagePrompt?.focus();
			return;
		}
		const copy = modlyErrorCopy(err, model.name);
		if (err?.code === 'GENERATION_FAILED' && tier !== 'draft' && modlyHasTiers(model.paramsSchema)) {
			copy.message += ` ${ft('forge.ui.modly_try_lower', 'If your graphics card ran out of memory, pick a lower quality and press Try again.')}`;
		}
		showError(copy.message, { title: copy.title });
		offerHostedFallback(err);
	} finally {
		endLocalRun(controller);
	}
}

// One photo to a GLB in this tab. The result is shown from memory and stays
// there: no copy is made on three.ws unless the visitor asks for one.
async function runInBrowser() {
	if (localRun) return;
	stopRateLimitCountdown();
	lastJob = { browser: true };
	const source = localSourceSlot();
	if (source?.slot.state === 'preparing') {
		els.generateLabel.textContent = ft('forge.ui.waiting_photo', 'Waiting for the photo…');
		setTimeout(() => {
			if (!els.generate.disabled) els.generateLabel.textContent = generateLabelText();
		}, 1600);
		return;
	}
	if (!source) {
		showState('empty');
		pointAtFirstSlot();
		return;
	}
	const problem = await browserEngine.check();
	if (problem) {
		showError(browserProblemText(problem), {
			title: ft('forge.ui.browser_unavailable_title', 'This computer cannot build it here'),
			recover: 'engine',
		});
		offerHostedFallback({ code: problem });
		return;
	}
	if (localRun) return;

	const tier = selectedTier;
	const controller = beginLocalRun({
		backend: BROWSER_ENGINE_ID,
		step: browserProgress({ stage: 'start' }).step,
		previewUrl: source.slot.objectUrl,
		note:
			slots.filter(hasPhoto).length > 1
				? ft('forge.ui.browser_single_view', 'This engine builds from a single photo, so only your {{view}} view is used.', {
						view: viewLabel(source.index),
					})
				: '',
	});
	timeline.applySubmit({ backend: BROWSER_ENGINE_ID, status: 'running' });
	const onProgress = (p) => {
		if (localRun?.controller !== controller) return;
		const { step, pct } = browserProgress(p);
		Object.assign(localRun, { step, pct: pct ?? 0, state: pct === null ? 'pending' : 'running' });
		timeline.setStepText(step);
		elapsedRetick?.();
	};
	const prompt = els.imagePrompt?.value.trim() || '';
	const label = prompt || ft('forge.ui.browser_model_label', 'Model from my photo');
	try {
		let { cutout } = source.slot;
		if (!cutout) {
			// Added for a hosted engine, so it has not been cut out here yet.
			onProgress({ stage: 'photo' });
			const photo = await (await fetch(source.slot.objectUrl)).blob();
			cutout = await browserEngine.cutOut(photo, { signal: controller.signal });
		}
		const { blob } = await browserEngine.build(cutout, { tier, signal: controller.signal, onProgress });
		markProgressDone();
		showLocalResult(
			{
				objectUrl: URL.createObjectURL(blob),
				publicUrl: '',
				storageError: '',
				kept: true,
				blob,
				label,
				prompt,
				modelName: BROWSER_MODEL_NAME,
				tier,
				tag: 'browser',
			},
			BROWSER_ENGINE_ID,
		);
	} catch (err) {
		if (controller.signal.aborted) {
			stopElapsed();
			timeline.fail();
			showState('empty');
			announcePolite(ft('forge.ui.browser_stopped', 'Stopped. Nothing was uploaded.'));
			els.imagePrompt?.focus();
			return;
		}
		console.error('[forge] in-browser build failed:', err);
		const copy = browserErrorCopy(err?.code, { lighter: tier !== 'draft' });
		showError(copy.message, { title: copy.title });
		offerHostedFallback(err);
	} finally {
		endLocalRun(controller);
	}
}

// A run on the user's own GPU failed. Beside Try again, offer the same photo on
// a hosted engine in one click. Never automatic: the person chose their own
// machine, so moving the work to our servers is their call, and the note says
// plainly where it will run.
function offerHostedFallback(err) {
	if (!els.errorLanes || !els.engine) return;
	const engines = [...els.engine.querySelectorAll('button')].map((btn) => ({
		backend: btn.dataset.backend,
		disabled: btn.disabled,
		modly: btn.dataset.modly === '1' || btn.dataset.browser === '1',
		byok: btn.dataset.byok || '',
		houseKey: btn.dataset.housekey === 'true',
	}));
	const target = hostedFallbackFor(err, engines, catalog?.default_backend?.image);
	if (!target) return;
	const info = catalog?.backends?.find((b) => b.id === target.backend);
	const label = ENGINE_LABELS[target.backend] || info?.label || target.backend;
	const btn = document.createElement('button');
	btn.type = 'button';
	btn.className = 'btn btn-ghost';
	btn.textContent = info?.free
		? ft('forge.ui.hosted_fallback_free', 'Make it on three.ws instead ({{engine}}, free)', { engine: label })
		: ft('forge.ui.hosted_fallback', 'Make it on three.ws instead ({{engine}})', { engine: label });
	btn.addEventListener('click', () => {
		if (!selectEngineByBackend(target.backend)) return;
		// The photo is checked and uploaded first, so the composer has to be in view.
		if (holdsPhotos()) showState('empty');
		submit();
	});
	const note = document.createElement('p');
	note.className = 'error-lanes__note';
	note.textContent = ft(
		'forge.ui.hosted_fallback_note',
		'{{engine}} runs on three.ws servers instead of your graphics card, using the same photo.',
		{ engine: label },
	);
	if (holdsPhotos()) note.textContent += ` ${ft('forge.ui.hosted_fallback_uploads', 'This uploads your photo.')}`;
	els.errorLanes.setAttribute('aria-label', ft('forge.ui.hosted_fallback_arialabel', 'Make this model on three.ws instead'));
	els.errorLanes.append(btn, note);
	els.errorLanes.classList.remove('is-hidden');
}

function releaseLocalResult() {
	copyGate?.forget();
	if (localResult?.objectUrl) URL.revokeObjectURL(localResult.objectUrl);
	localResult = null;
}

// Any non-local result replaces the local one: drop its save row and blob.
function hideLocalSave() {
	if (els.modlySave) els.modlySave.hidden = true;
	if (els.verdict) els.verdict.hidden = false;
	releaseLocalResult();
}

// The save row under a local result. `phase` is one of: ready, asking, saving,
// signin, saved, error. A model from the in-browser engine starts with no copy
// on three.ws, so its button makes that copy first and offers to save after.
function renderLocalSave(phase = 'ready', detail = {}) {
	if (!els.modlySave || !localResult) return;
	const r = localResult;
	const text = els.modlySaveText;
	const btn = els.modlySaveBtn;
	const copyFirst = !r.publicUrl && (r.kept || Boolean(copyGate?.waiting));
	els.modlySave.hidden = false;
	text.dataset.tone = phase === 'saved' ? 'ok' : phase === 'error' || phase === 'signin' ? 'error' : '';
	btn.hidden = phase === 'saved';
	btn.disabled = phase === 'saving';
	btn.setAttribute('aria-busy', String(phase === 'saving'));
	if (r.publicUrl) btn.textContent = ft('forge.ui.save_to_avatars', 'Save to my avatars');
	else if (copyFirst && copyGate?.waiting) btn.textContent = ft('forge.ui.browser_copy_continue', 'Copy and continue');
	else if (copyFirst) btn.textContent = ft('forge.ui.browser_copy', 'Copy to three.ws');
	else btn.textContent = ft('forge.ui.modly_upload_and_save', 'Upload and save');
	if (els.modlySaveSkip) els.modlySaveSkip.hidden = !(copyFirst && copyGate?.waiting && phase !== 'saving');
	const strong = (s) => {
		const el = document.createElement('strong');
		el.textContent = s;
		return el;
	};
	const link = (href, s) => {
		const a = document.createElement('a');
		a.href = href;
		a.textContent = s;
		// The model is only in this tab: leaving it to sign in would lose it.
		if (copyFirst) {
			a.target = '_blank';
			a.rel = 'noopener';
		}
		return a;
	};
	// A translated sentence keeps the link where its language puts it: the
	// {{link}} marker is split out and replaced by the anchor node.
	const withLink = (sentence, anchor) => {
		const [before, after = ''] = sentence.split('{{link}}');
		return [before, anchor, after].filter((part) => part !== '');
	};
	if (copyFirst) {
		text.replaceChildren(...copyRowText(phase, detail, { strong, link, withLink }));
	} else if (phase === 'saving') {
		text.replaceChildren(
			r.publicUrl
				? ft('forge.ui.modly_saving', 'Saving to your avatars…')
				: ft('forge.ui.modly_uploading_saving', 'Uploading, then saving to your avatars…'),
		);
	} else if (phase === 'saved') {
		text.replaceChildren(strong(ft('forge.ui.modly_saved', 'Saved to your avatars.')), ' ');
		if (detail.viewUrl) text.append(link(detail.viewUrl, ft('forge.ui.modly_open_it', 'Open it')));
	} else if (phase === 'signin') {
		text.replaceChildren(
			strong(ft('forge.ui.modly_signin_lead', 'Sign in to save it.')),
			' ',
			...withLink(
				ft(
					'forge.ui.modly_signin_rest',
					'{{link}} in a new tab if you want to keep this model on screen, then press Save again. Download works without an account.',
				),
				link(`/login?next=${encodeURIComponent('/forge')}`, ft('forge.ui.sign_in', 'Sign in')),
			),
		);
	} else if (phase === 'error') {
		text.replaceChildren(
			strong(ft('forge.ui.modly_not_saved', 'Not saved.')),
			` ${detail.message || ft('forge.ui.try_again_sentence', 'Try again.')}`,
		);
	} else if (r.publicUrl) {
		text.replaceChildren(
			ft(
				'forge.ui.modly_made_on_gpu',
				'Made on your GPU with {{name}}. It is not in Your creations: save it to your avatars to keep it in your library.',
				{ name: r.modelName },
			),
		);
	} else {
		text.replaceChildren(
			strong(ft('forge.ui.modly_local_only_lead', 'Only on this computer.')),
			` ${ft(
				'forge.ui.modly_local_only_rest',
				'Copying it to three.ws failed ({{error}}), so rigging, optimizing and saving need an upload first. Download keeps the GLB either way.',
				{ error: r.storageError },
			)}`,
		);
	}
}

// The row's words while the model has no copy on three.ws yet.
function copyRowText(phase, detail, { strong, link, withLink }) {
	switch (phase) {
		case 'saving':
			return [ft('forge.ui.browser_copying', 'Copying your model to three.ws…')];
		case 'signin':
			return [
				strong(ft('forge.ui.browser_copy_signin_lead', 'Sign in to copy it.')),
				' ',
				...withLink(
					ft(
						'forge.ui.browser_copy_signin_rest',
						'{{link}} opens in a new tab, so this model stays here. Then press the button again. Download works without an account.',
					),
					link(`/login?next=${encodeURIComponent('/forge')}`, ft('forge.ui.sign_in', 'Sign in')),
				),
			];
		case 'error':
			return [
				strong(ft('forge.ui.browser_not_copied', 'Not copied.')),
				` ${detail.message || ft('forge.ui.try_again_sentence', 'Try again.')}`,
			];
		case 'asking':
			return [
				strong(
					ft('forge.ui.browser_ask_lead', '{{tool}} needs a copy of this model on three.ws.', { tool: detail.tool }),
				),
				` ${ft('forge.ui.browser_ask_rest', 'Only the model is uploaded, not your photo.')}`,
			];
		default:
			return [
				strong(ft('forge.ui.modly_local_only_lead', 'Only on this computer.')),
				` ${ft(
					'forge.ui.browser_kept_rest',
					'Nothing was uploaded. Download it to keep it, or copy it to three.ws to rig, optimize, embed or view it in AR.',
				)}`,
			];
	}
}

// The model has a public address now: hand it to everything that needs one. The
// viewer keeps showing the copy in memory, so nothing on screen reloads.
function adoptPublicCopy(r) {
	linkResultTools(r.publicUrl);
	els.download.href = r.publicUrl;
	lastShownGlb = r.publicUrl;
	document.dispatchEvent(
		new CustomEvent('forge:model-ready', { detail: { glbUrl: r.publicUrl, label: r.label } }),
	);
}

// Upload the model on screen, with any edit made to it in this tab.
async function copyShownModel(r) {
	const shownUrl = els.viewer.getAttribute('src');
	const blob = await modelToCopy({ shownUrl, builtUrl: r.objectUrl, builtBlob: r.blob }).catch((err) => {
		throw new Error(ft('forge.ui.edited_model_unreadable', 'Your edited model could not be read. Try again.'), { cause: err });
	});
	return promoteModlyGlb(blob);
}

async function copyKeptResult(r) {
	renderLocalSave('saving');
	try {
		r.publicUrl = await copyShownModel(r);
	} catch (err) {
		if (localResult !== r) return;
		if (err?.status === 401) renderLocalSave('signin');
		else renderLocalSave('error', { message: err?.message });
		return;
	}
	if (localResult !== r) return;
	r.storageError = '';
	adoptPublicCopy(r);
	renderLocalSave();
	copyGate.resume();
}

async function saveLocalResult() {
	const r = localResult;
	if (!r) return;
	if (!r.publicUrl && (r.kept || copyGate?.waiting)) {
		await copyKeptResult(r);
		return;
	}
	renderLocalSave('saving');
	if (!r.publicUrl) {
		try {
			r.publicUrl = await copyShownModel(r);
			r.storageError = '';
		} catch (err) {
			r.storageError = err?.message || ft('forge.ui.storage_unavailable', 'Storage is unavailable.');
			renderLocalSave('error', {
				message: ft('forge.ui.upload_failed_detail', 'Upload failed: {{error}}', { error: r.storageError }),
			});
			return;
		}
		if (localResult !== r) return;
		adoptPublicCopy(r);
	}
	const out = await saveModlyResultToLibrary({
		glbUrl: r.publicUrl,
		name: r.label,
		sourcePrompt: r.prompt,
		modelName: r.modelName,
		madeIn: r.tag,
	});
	if (localResult !== r) return;
	if (out.ok) renderLocalSave('saved', { viewUrl: out.viewUrl });
	else if (out.status === 401) renderLocalSave('signin');
	else renderLocalSave('error', { message: out.message });
}

els.modlySaveBtn?.addEventListener('click', saveLocalResult);
els.modlySaveSkip?.addEventListener('click', () => {
	const control = copyGate.waiting;
	copyGate.forget();
	renderLocalSave();
	control?.focus();
});

copyGate = createCopyGate({
	root: els.states.result,
	selector: NEEDS_PUBLIC_COPY,
	isLocalOnly: () => Boolean(localResult && !localResult.publicUrl),
	ask: (control) => {
		renderLocalSave('asking', { tool: controlName(control) });
		els.modlySave.scrollIntoView({ behavior: REDUCED_MOTION ? 'auto' : 'smooth', block: 'center' });
		els.modlySaveBtn.focus({ preventScroll: true });
	},
});

function controlName(control) {
	return control.textContent.replace(/\s+/g, ' ').trim() || control.getAttribute('aria-label') || control.title;
}

modly = createModlyPanel({ root: els.modlyPanel, onChange: onModlyChange });
browserEngine = createBrowserEngine({ onChange: onBrowserEngineChange });

// Resume an in-flight generation persisted before a reload/navigation. The
// server holds all job state, so picking it back up is just polling the same
// job id; the panel restores in its mesh phase with an honest elapsed count.
async function resumeInflight({ note } = {}) {
	const inflight = readInflight();
	if (!inflight) return false;
	const gateToken = runGate.enter();
	if (!gateToken) return false;
	const path = inflight.path || inflight.body?.path || null;
	const backend = inflight.backend || inflight.body?.backend || null;

	pollAbort = false;
	currentCreationId = inflight.creationId || null;
	setBusy(true);
	// Restore the timeline in its mesh phase: the earlier stages provably
	// finished (the job exists, and the reference view was recorded with it), and
	// the next real poll refines the rest. A resumed job whose reference view was
	// never captured locally still gets it: the poll response carries it.
	timeline.resume({
		mode: path === 'sketch' ? 'sketch' : 'text',
		backend,
		referenceUrl: inflight.previewImageUrl || null,
		elapsedS: Math.max(0, Math.round((Date.now() - inflight.startedAt) / 1000)),
	});
	setLaneNote(note || ft('forge.ui.welcome_back_note', 'Welcome back. This generation kept running while you were away.'));
	startElapsed({ waitedS: (Date.now() - inflight.startedAt) / 1000, onLane: Boolean(inflight.jobId) });
	showState('generating');
	// A reload lands at the top of the page; on a phone the restored progress
	// panel sits a screen or more below the composer. Bring it into view.
	revealStage();

	const pollStats = { resumed: true };
	try {
		// Left before the POST answered: resend the recorded request under its
		// recorded key. The server answers with the job that request started (or
		// starts it, if the first send never arrived), never with a second job.
		let jobId = inflight.jobId;
		let done = null;
		if (!jobId) {
			const job = await startResumedJob(inflight);
			if (!job || pollAbort) return true;
			waitClock.accepted();
			rememberFromResponse(job);
			if (job.creation_id) currentCreationId = job.creation_id;
			if (job.status === 'done' && job.glb_url) {
				done = job;
				pollStats.finishedAway = true;
			} else {
				saveInflight(job, inflight.label);
				jobId = job.job_id;
			}
		}
		if (!done) done = await pollUntilDone(jobId, pollStats);
		if (pollAbort || !done) return true;
		clearInflight();
		rememberFromResponse(done);
		if (done.creation_id) currentCreationId = done.creation_id;
		timeline.finalizing();
		markProgressDone();
		// No directed-prompt reveal on a resumed job: the submit response is long
		// gone and the rewrite is not persisted with the creation, so showResult's
		// own reset leaves the panel hidden rather than showing a stale prompt.
		showResult(
			done.glb_url,
			inflight.label || ft('forge.ui.gallery_forged_model', 'Forged model'),
			{
				views_used: done.views_used,
				multiview: done.multiview,
				backend: done.backend ?? backend,
				tier: done.tier ?? inflight.tier ?? inflight.body?.tier,
				path: done.path ?? path,
				quality: done.quality,
				quality_gate: done.quality_gate,
				quality_retry: done.quality_retry,
				rigged: done.rigged,
			},
			{ autoSaved: !!done.creation_id },
		);
		showFinishedAway(pollStats.finishedAway);
		timeline.complete();
		loadGallery();
		if (!done.preview_image_url && !inflight.previewImageUrl) {
			capturePoster(currentCreationId);
		}
	} catch (err) {
		if (pollAbort) return true;
		// A job that may still be alive keeps its record for the next visit.
		if (!keepsInflight(err)) clearInflight();
		timeline.fail();
		stopElapsed();
		if (err.kind === 'sign_in') {
			showCreateSignIn();
			return true;
		}
		if (!keepsInflight(err)) adoptResumedJob(inflight);
		const failure = forgeErrorDescriptor(err, 'generation_failed');
		showError(failure.message, { title: failure.title, err });
		offerLocalFor(err);
	} finally {
		if (runGate.leave(gateToken)) setBusy(false);
	}
	return true;
}

// Gather + validate the active mode's composer inputs into a run cfg, or null
// when something's missing (focusing/flagging the offending field as a side
// effect, exactly as submit always has). Shared by the Generate button and the
// pay-per-use path so both build the job identically.
function collectComposerCfg() {
	if (mode === 'text') {
		const prompt = els.prompt.value.trim();
		if (prompt.length < 3) {
			els.prompt.focus();
			return null;
		}
		return { prompt, imageUrls: [] };
	}

	// Sketch mode — one drawing + a required prompt naming what it depicts.
	if (mode === 'sketch') {
		if (sketch.state === 'uploading') {
			els.generateLabel.textContent = ft('forge.ui.waiting_upload', 'Waiting for upload…');
			setTimeout(() => {
				if (!els.generate.disabled) els.generateLabel.textContent = generateLabelText();
			}, 1600);
			return null;
		}
		if (sketch.state !== 'uploaded' || !sketch.url) {
			const slot = sketchSlotEl();
			slot?.focus();
			slot?.classList.add('drop-target');
			setTimeout(() => slot?.classList.remove('drop-target'), 600);
			return null;
		}
		const prompt = els.sketchPrompt.value.trim();
		if (prompt.length < 3) {
			// Make the required-input contract unmissable: flag the field and tint
			// the "Required" tag until the user types a description.
			els.sketchPrompt.setAttribute('aria-invalid', 'true');
			if (els.sketchReqTag) els.sketchReqTag.dataset.missing = 'true';
			els.sketchPrompt.focus();
			return null;
		}
		return { prompt, imageUrls: [sketch.url] };
	}

	// Image / multi-view mode.
	if (slots.some((s) => s.state === 'uploading' || s.state === 'preparing')) {
		els.generateLabel.textContent = ft('forge.ui.waiting_uploads', 'Waiting for uploads…');
		setTimeout(() => {
			if (!els.generate.disabled) els.generateLabel.textContent = generateLabelText();
		}, 1600);
		return null;
	}
	const urls = uploadedUrls();
	if (urls.length === 0) {
		const first = slotEl(0);
		first?.focus();
		first?.classList.add('drop-target');
		setTimeout(() => first?.classList.remove('drop-target'), 600);
		return null;
	}
	return { prompt: els.imagePrompt.value.trim(), imageUrls: urls };
}

function submit() {
	// Your GPU lane: the run happens in Modly on this computer, not /api/forge.
	if (selectedEngine.modly && mode === 'image') {
		runModly(selectedEngine.modelId);
		return;
	}
	if (selectedEngine.browser && mode === 'image') {
		runInBrowser();
		return;
	}
	// Platform-keyed High is a $THREE holder perk. The Generate button is disabled
	// when locked, but a keyboard submit (⌘↵) can still reach here — open the upsell
	// (with the working Pay-per-use path) instead of firing a request the server will
	// gate. BYOK High is exempt, so highTierNeedsPass() lets it through untouched.
	if (highTierNeedsPass() && highLocked) {
		if (_highAccess) onGate(_highAccess, gateOpts());
		else reflectHighAccess('high');
		return;
	}
	if (holdsPhotos()) {
		sendHeldPhotos().then((sent) => {
			if (sent) submit();
		});
		return;
	}
	const cfg = collectComposerCfg();
	// A fresh user-initiated generation resets the automatic lane-hop budget —
	// the single silent hop belongs to one submission, never accumulates.
	autoLaneHops = 0;
	throttlePanel.resetAutoRetry();
	if (!cfg) return;
	const seed = seedField.seedForSubmit(mintSeed);
	if (seed !== null) run({ ...cfg, seed });
}

// Options handed to the gate modal / in-place lock so their "Pay per generation"
// CTA actually works: pay $THREE for one High generation, then run the current
// composer inputs with the settled proof attached.
function gateOpts() {
	return { onPayPerUse: (pay) => payThenGenerate(pay) };
}

// The consumption lever, end to end: price comes from the gate's pay_per_use (or
// the resolved access), the user pays $THREE through the designed modal, and the
// generation re-fires immediately with { paymentId, refId } so the server's gate
// is satisfied per use. No-op if the composer inputs are incomplete (the field is
// focused) or the user cancels the payment.
async function payThenGenerate(pay) {
	const usd = Number(pay?.usd) || Number(_highAccess?.pay_per_use?.usd) || 0;
	if (!(usd > 0)) return;
	if (holdsPhotos() && !(await sendHeldPhotos())) return;
	const cfg = collectComposerCfg();
	if (!cfg) return;
	const seed = seedField.seedForSubmit(mintSeed);
	if (seed === null) return;
	// Ensure the job runs at High (the tier the payment buys) even if the click
	// came from the in-place lock before any submit.
	if (selectedTier !== 'high') selectTier('high');
	let payForHighGeneration;
	try {
		({ payForHighGeneration } = await import('./forge-pay.js'));
	} catch {
		announcePolite(ft('forge.ui.pay_load_failed', "Couldn't load the payment step. Check your connection and press Pay again."));
		return;
	}
	const result = await payForHighGeneration({ usd });
	if (!result?.ok) return; // cancelled or failed — the modal explained why
	run({ ...cfg, seed, payment: { paymentId: result.paymentId, refId: result.refId, reused: Boolean(result.reused), usd } });
}

// Wiring ----------------------------------------------------------------------

// Load, failure, retry, lost-context and no-WebGL handling for the viewer
// (src/forge-viewer/viewer-guard.js), then reset view and animation controls
// (src/forge-viewer/viewer-controls.js).
if (els.viewerShell) {
	attachViewerGuard({ viewer: els.viewer, shell: els.viewerShell });
	attachViewerControls({ viewer: els.viewer, shell: els.viewerShell, reducedMotion: REDUCED_MOTION });
}

buildSlots();
buildViewsPips();
updateViewsCounter();

// /i18n.js fires i18n:change once the first catalog is applied and again on
// every language switch. Copy this script wrote itself is written again, in
// the new language, from the same state.
onLocaleChange(() => {
	slots.forEach((_, i) => {
		const slot = slotEl(i);
		if (slot) labelSlot(slot, i);
		renderSlot(i);
	});
	renderSketchSlot();
	updateViewsCounter();
	if (catalog) buildEngineButtons();
	updateByokRow();
	updateEstimate();
	reflectHighButtonAccess();
	updatePerkLine();
	if (els.generate.dataset.busy !== '1') {
		els.generateLabel.textContent = generateLabelText();
		applyHighGate();
	}
	if (els.creationsCount && galleryCreations.length) els.creationsCount.textContent = savedCount(galleryCreations.length);
	if (lastShownGlb && els.resultLabel.textContent) {
		els.viewer.setAttribute('alt', ft('forge.ui.viewer_alt_label', '3D model: {{label}}', { label: els.resultLabel.textContent }));
	}
	updateRefineButton();
});

els.modeSwitch.addEventListener('click', (e) => {
	const btn = e.target.closest('button[data-mode]');
	if (btn) setMode(btn.dataset.mode);
});

// Arrow-key navigation across the tablist (ARIA tabs pattern). Moves focus and
// activates as it goes, wrapping at the ends and skipping the hidden sketch tab
// when its engine isn't deployed.
els.modeSwitch.addEventListener('keydown', (e) => {
	if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
	const tabs = [...els.modeSwitch.querySelectorAll('button[data-mode]')].filter(
		(b) => !b.hidden,
	);
	const i = tabs.indexOf(document.activeElement);
	if (i < 0) return;
	e.preventDefault();
	const next =
		e.key === 'Home'
			? tabs[0]
			: e.key === 'End'
				? tabs[tabs.length - 1]
				: tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
	next.focus();
	setMode(next.dataset.mode);
});

els.fileInput.addEventListener('change', () => {
	handleFiles(pickerTarget, els.fileInput.files);
	pickerTarget = null;
	els.fileInput.value = '';
});

els.form.addEventListener('submit', (e) => {
	e.preventDefault();
	submit();
});

// Enter submits from any prompt box. Shift+Enter inserts a newline, and an
// in-progress IME composition is never hijacked. Cmd/Ctrl+Enter still submits
// too, so the long-standing shortcut keeps working.
function submitOnEnter(e) {
	if (e.key !== 'Enter' || e.isComposing || e.shiftKey || e.altKey) return;
	e.preventDefault();
	// A held key repeats keydown many times a second: one press, one submit.
	if (e.repeat) return;
	submit();
}
els.prompt.addEventListener('keydown', submitOnEnter);
els.imagePrompt.addEventListener('keydown', submitOnEnter);
els.sketchPrompt?.addEventListener('keydown', submitOnEnter);

// Typing into the sketch prompt clears the "required" warning state.
els.sketchPrompt?.addEventListener('input', () => {
	els.sketchPrompt.removeAttribute('aria-invalid');
	if (els.sketchReqTag) els.sketchReqTag.dataset.missing = 'false';
});

els.sketchFileInput?.addEventListener('change', () => {
	const file = els.sketchFileInput.files?.[0];
	if (file) uploadSketch(file);
	els.sketchFileInput.value = '';
});

els.aspect.addEventListener('click', (e) => {
	const btn = e.target.closest('button[data-aspect]');
	if (!btn) return;
	aspectRatio = btn.dataset.aspect;
	for (const b of els.aspect.querySelectorAll('button')) {
		b.setAttribute('aria-pressed', String(b === btn));
	}
});

// Fill the prompt with an example and generate immediately. Shared by the
// composer's example chips and the empty-stage starter prompts.
function runExamplePrompt(text) {
	if (!text) return;
	setMode('text');
	els.prompt.value = text;
	els.prompt.focus();
	submit();
}

els.examples.addEventListener('click', (e) => {
	const chip = e.target.closest('.chip');
	if (chip) runExamplePrompt(chip.textContent.trim());
});

// Starter prompts inside the empty stage: a first-time visitor's one-click
// path from a blank canvas to a real model.
els.emptyStarters?.addEventListener('click', (e) => {
	const chip = e.target.closest('.chip');
	if (chip) runExamplePrompt(chip.textContent.trim());
});

// Let decoupled result-panel modules (e.g. "More like this") request a fresh
// generation from a derived prompt, reusing the exact example-chip path. Ignore
// while a generation is already in flight, mirroring the Roll & Forge guard.
document.addEventListener('forge:run-prompt', (e) => {
	if (els.generate?.dataset.busy === '1') return;
	const text = typeof e.detail?.prompt === 'string' ? e.detail.prompt.trim() : '';
	if (text) runExamplePrompt(text);
});

// Roll & Forge is the zero-typing path. One click picks a curated random prompt
// (the same slot grammars behind "Surprise me", every one shaped to reconstruct
// cleanly) and generates it immediately, so a first-timer reaches a real model
// without ever facing a blank prompt box. The die spins for feedback (motion-safe).
els.rollForge?.addEventListener('click', () => {
	if (els.rollForge.dataset.busy === '1' || els.generate?.dataset.busy === '1') return;
	els.rollForge.classList.remove('is-rolling');
	void els.rollForge.offsetWidth; // reflow so the spin restarts on rapid clicks
	els.rollForge.classList.add('is-rolling');
	runExamplePrompt(generateForgePrompt());
});

// Independence Day (July 1–5): a few festive single-object prompts so the
// seasonal moment reaches the Forge too. They carry the `.chip` class, so the
// delegation above generates them one-click; the `.chip--festive` modifier both
// styles them and keeps "More ideas" from shuffling their text away
// (forge-prompt-studio.js excludes it). Self-retires out of season.
injectFestivePresets({
	container: els.examples,
	chipClass: 'chip',
	festiveClass: 'chip--festive',
	// i18n-exempt: prompt text sent to the engines, which read English best.
	prompts: [
		'a bald eagle statue, wings spread, patriotic pose',
		'a rippling American flag on a golden pole',
		'a cracked liberty bell, aged bronze, wooden yoke',
		'a glossy firework rocket, red white and blue',
	],
});

// Quality tier + engine + BYOK key wiring.
els.tier?.addEventListener('click', (e) => {
	const btn = e.target.closest('button[data-tier]');
	if (btn) selectTier(btn.dataset.tier);
});
els.engine?.addEventListener('click', (e) => {
	const btn = e.target.closest('button[data-engine]');
	if (!btn || btn.disabled) return;
	if (btn.dataset.browser === '1') {
		chooseBrowserEngine();
		return;
	}
	userPickedEngine = true;
	browserChosen = false;
	selectEngine(btn);
});
els.browserUse?.addEventListener('click', () => {
	if (chooseBrowserEngine()) return;
	browserReasonAsked = true;
	reflectBrowserPanel();
});
document.addEventListener('click', (e) => {
	const link = e.target.closest?.('a[data-local-generate]');
	if (!link || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
	if (generateOnThisComputer()) e.preventDefault();
});
mountByokKeyField(els.providerKey);
els.providerKey?.addEventListener('input', () => {
	providerKey = els.providerKey.value.trim();
	els.providerKey.removeAttribute('aria-invalid');
	// Typing/clearing a key on a house-key lane (Tripo) flips whether High is
	// $THREE-gated for this request, so re-run the same check a tier/engine
	// switch triggers.
	if (selectedEngine.houseKeyAvailable && selectedTier === 'high') {
		reflectHighAccess('high', { silent: true });
	}
});

els.cancel.addEventListener('click', () => {
	// Stops the work itself, in Modly or in the build worker; the run shows the outcome.
	if (localRun) {
		localRun.controller.abort();
		return;
	}
	pollAbort = true;
	// Waiting in line: the place goes to the next person.
	lineWaiter.leave();
	clearInflight();
	runGate.reset();
	stopElapsed();
	// The user ended the job: the stage list stops claiming anything is running.
	timeline.fail();
	setBusy(false);
	if (els.categoryPicker) els.categoryPicker.hidden = true;
	destinationPicker.hide();
	showState('empty');
	// Return focus to the composer so the keyboard flow continues where it began.
	if (mode === 'text') els.prompt.focus();
	else if (mode === 'sketch') els.sketchPrompt?.focus();
	else els.imagePrompt?.focus();
});

els.again.addEventListener('click', () => {
	stopRateLimitCountdown();
	// Make another starts from the options the model on screen was made with.
	restoreSelection(lastJob?.made);
	if (els.categoryPicker) els.categoryPicker.hidden = true;
	destinationPicker.hide();
	showState('empty');
	if (mode === 'text') {
		els.prompt.focus();
		els.prompt.select();
	} else if (mode === 'sketch') {
		(sketch.state === 'uploaded' ? els.sketchPrompt : sketchSlotEl())?.focus();
	} else {
		slotEl(0)?.focus();
	}
});

// A job picked up after a reload failed. Put what it was made from back, so Try
// again resends it instead of opening an empty composer.
function adoptResumedJob({ body } = {}) {
	const job = jobFromRecord({ body });
	if (lastJob || !job) return;
	selectTier(body.tier);
	if (body.backend) selectEngineByBackend(body.backend);
	if (job.prompt && !els.prompt.value.trim()) els.prompt.value = job.prompt;
	lastJob = job;
}

// Replay the last job. Shared by the Retry button and the throttle panel's one
// automatic retry when a busy provider's countdown ends.
function retryLastJob() {
	stopRateLimitCountdown();
	if (els.categoryPicker) els.categoryPicker.hidden = true;
	destinationPicker.hide();
	if (lastJob?.browser) {
		runInBrowser();
	} else if (lastJob?.modly) {
		runModly(lastJob.modelId);
	} else if (readInflight()) {
		// "Still being made" says Try again checks on it, so a recorded job is picked
		// back up, never sent a second time.
		resumeInflight();
	} else if (lastJob && (lastJob.prompt || (lastJob.imageUrls && lastJob.imageUrls.length))) {
		run(lastJob);
	} else {
		showState('empty');
		els.prompt.focus();
	}
}

els.retry.addEventListener('click', () => {
	if (els.retry.disabled) return; // mid-countdown; Retry re-enables at reset
	if (recovery.perform()) return;
	// A retry the user asked for earns a fresh automatic retry if it is refused.
	throttlePanel.resetAutoRetry();
	retryLastJob();
});

// Rate-limit escape hatch: drop straight back to the loaded model and open the
// local Refine panel — no API, no waiting on the throttled generation lane.
els.refineLocally?.addEventListener('click', () => {
	stopRateLimitCountdown();
	showState('result');
	els.stage?.scrollIntoView({ behavior: SCROLL_BEHAVIOR, block: 'start' });
	document.dispatchEvent(new CustomEvent('forge:refine-here'));
});

// Refine — re-run the same prompt/views one quality tier higher. Bumping the
// tier syncs the selector (and the tier's default engine), then replays the
// stored job, so the higher-fidelity model lands in the same viewer.
els.refine?.addEventListener('click', async () => {
	const next = nextTierAfter(currentResultTier);
	if (!next || !lastJob) return;
	restoreSelection(lastJob.made, { tier: next });
	// Refining into platform-keyed High runs the same $THREE pre-flight as selecting
	// it: resolve the holder's eligibility first and open the upsell instead of firing
	// a job the server would 402. BYOK High is exempt (highTierNeedsPass() is false);
	// a transient access failure leaves highLocked false so the request proceeds and
	// the server stays the authority.
	if (highTierNeedsPass()) {
		await reflectHighAccess('high', { silent: true });
		if (highLocked) {
			if (_highAccess) onGate(_highAccess, gateOpts());
			return;
		}
	}
	run(lastJob);
});

// "Generate anyway" — re-run the same job with the vision pre-check bypassed.
els.generateAnyway?.addEventListener('click', () => {
	if (!lastJob) return;
	run({ ...lastJob, skipValidation: true });
});

if (els.verdict) {
	els.verdict.addEventListener('click', (e) => {
		const btn = e.target.closest('button[data-outcome]');
		if (!btn || !currentCreationId) return;
		const outcome = btn.dataset.outcome;
		for (const b of els.verdict.querySelectorAll('button')) {
			b.setAttribute('aria-pressed', String(b === btn));
		}
		sendFeedback({ outcome });
	});
}

if (els.categoryPicker) {
	els.categoryPicker.addEventListener('click', (e) => {
		const btn = e.target.closest('.forge-cat-btn[data-cat]');
		if (!btn || !currentCreationId) return;
		const cat = btn.dataset.cat;
		// Toggle: click the active cat again to deselect (back to 'other').
		const isActive = btn.classList.contains('active');
		els.categoryPicker.querySelectorAll('.forge-cat-btn').forEach((b) => b.classList.remove('active'));
		if (!isActive) {
			btn.classList.add('active');
			sendCategory(cat);
		} else {
			sendCategory('other');
		}
	});
}

// Downloads route through a provenance pass: fetch the GLB, stamp
// asset.generator + asset.extras (source, prompt) into the JSON chunk, and
// hand the user the stamped file. Any failure falls back to the raw provider
// file — stamping must never block a download.
els.download.addEventListener('click', async (e) => {
	const glbUrl = els.download.href;
	if (els.download.dataset.stamping) return;
	// Pay-to-keep (off unless the owner enables it): a generation that is not yet
	// kept needs a holder or a $THREE payment before the original file is released.
	// Only a fresh or reopened durable creation can be gated; a local blob cannot.
	if (!glbUrl || glbUrl.startsWith('blob:')) {
		sendFeedback({ downloaded: true });
		return;
	}
	e.preventDefault();
	els.download.dataset.stamping = '1';
	els.download.setAttribute('aria-busy', 'true');
	const originalText = els.download.textContent;
	els.download.textContent = ft('forge.ui.preparing', 'Preparing…');
	const filename = els.download.getAttribute('download') || 'forge.glb';
	try {
		if (currentCreationId) {
			const keep = await ensureKept(currentCreationId, { headers: CLIENT_HEADERS });
			if (!keep.ok) {
				if (els.quote) {
					els.quote.textContent = keep.message;
					els.quote.hidden = false;
				}
				return;
			}
		}
		sendFeedback({ downloaded: true });
		const res = await fetch(glbUrl);
		if (!res.ok) throw new Error(`fetch ${res.status}`);
		// WebP-only maps become PNG so the file opens fully in any glTF importer.
		const { buffer } = await prepareGlbDownload(await res.arrayBuffer());
		const stamped = stampGlbAttribution(buffer, {
			prompt: els.resultLabel?.textContent || '',
			engine: ENGINE_LABELS[els.download.dataset.engine] || els.download.dataset.engine || undefined,
			engineVersion: els.download.dataset.engineVersion || undefined,
		});
		const blobUrl = URL.createObjectURL(new Blob([stamped], { type: 'model/gltf-binary' }));
		const a = document.createElement('a');
		a.href = blobUrl;
		a.download = filename;
		a.click();
		setTimeout(() => URL.revokeObjectURL(blobUrl), 30_000);
	} catch {
		const a = document.createElement('a');
		a.href = glbUrl;
		a.download = filename;
		a.click();
	} finally {
		delete els.download.dataset.stamping;
		els.download.removeAttribute('aria-busy');
		els.download.textContent = originalText;
	}
});

els.cinema?.addEventListener('click', () => setCinema(!cinemaOn));
// Publishes the on-screen keyboard's height as --forge-kb-inset so the sticky
// phone Generate button rides above the keyboard instead of under it.
installKeyboardInset();

// ── Escape collapses the panel you just opened ───────────────────────────────
// The result column stacks a lot of disclosures (Materials, Optimize, Split
// into parts, Game-Ready, Embed, Stylize, and the art-direction details), each
// owned by its own module with its own open/close logic. None of them listened
// for Escape, so the only way back out of one was to find its trigger again.
//
// Rather than duplicate seven modules' state here, this watches the triggers
// themselves: after a click inside the result panel, whatever now reports
// aria-expanded="true" (or a <details open>) goes on a stack, and Escape pops
// the top and re-clicks it, which runs that module's own close path. A panel
// added later needs no wiring at all, and focus returns to the trigger so a
// keyboard user is not dropped at the top of the document.
const openPanels = [];

function panelTriggerState(el) {
	if (!el) return null;
	const details = el.closest('details');
	if (details && el.closest('summary')) return { el: details, open: !details.open };
	const trigger = el.closest('[aria-expanded]');
	if (!trigger) return null;
	return { el: trigger, open: trigger.getAttribute('aria-expanded') === 'true' };
}

els.states.result.addEventListener('click', (e) => {
	// Bubble phase on purpose: the owning module's handler has already run, so
	// the attribute read here is the panel's new state, not its old one.
	const state = panelTriggerState(e.target);
	if (!state) return;
	const at = openPanels.indexOf(state.el);
	if (at !== -1) openPanels.splice(at, 1);
	if (state.open) openPanels.push(state.el);
});

function collapseTopPanel() {
	while (openPanels.length) {
		const el = openPanels.pop();
		// A panel closed by its own UI (or torn down on a new generation) is stale.
		const stillOpen =
			el.isConnected &&
			(el.tagName === 'DETAILS' ? el.open : el.getAttribute('aria-expanded') === 'true');
		if (!stillOpen) continue;
		if (el.tagName === 'DETAILS') {
			el.open = false;
			el.querySelector('summary')?.focus();
		} else {
			el.click();
			el.focus();
		}
		return true;
	}
	return false;
}

document.addEventListener('keydown', (e) => {
	if (e.key === 'Escape') {
		if (cinemaOn) {
			setCinema(false);
			return;
		}
		// Escape cancels an in-flight generation, same path as the Cancel button.
		if (!els.states.generating.classList.contains('is-hidden')) {
			els.cancel.click();
			return;
		}
		// Nothing in flight: back out of the last result panel that was opened.
		if (collapseTopPanel()) return;
	}
	if (e.metaKey || e.ctrlKey || e.altKey) return;
	const active = document.activeElement;
	if (active?.tagName === 'INPUT' || active?.tagName === 'TEXTAREA' || active?.isContentEditable)
		return;
	// "/" jumps to the prompt for the current mode — the standard quick-focus.
	if (e.key === '/') {
		e.preventDefault();
		const box =
			mode === 'sketch' ? els.sketchPrompt : mode === 'image' ? els.imagePrompt : els.prompt;
		box?.focus();
		return;
	}
	if (e.key !== 'f' && e.key !== 'F') return;
	if (els.states.result.classList.contains('is-hidden')) return;
	e.preventDefault();
	setCinema(!cinemaOn);
});

if (els.forgeShareBtn) {
	els.forgeShareBtn.addEventListener('click', () => {
		const origin = location.origin;
		const prompt = els.forgeShareBtn.dataset.sharePrompt || lastJob?.prompt || '';
		const id = currentCreationId;
		const remixUrl = prompt
			? `${origin}/forge?prompt=${encodeURIComponent(prompt)}`
			: `${origin}/forge`;
		// A share is only a real, unfurlable permalink when the creation was
		// persisted server-side (has an id). Without one, share the remix link,
		// which actually rebuilds the model for whoever opens it, never a bare
		// /forge that unfurls to nothing.
		const shareUrl = id ? `${origin}/forge/share/${id}` : remixUrl;
		const entity = {
				kind: 'forge',
				id: id || '',
				title: prompt || ft('forge.ui.share_title_fallback', 'Forged creation'),
				// Real metadata for "Ask @grok about it" (src/shared/grok-ask.js):
				// the prompt picks the question, and stays empty until it exists.
				prompt,
				category: els.categoryPicker?.querySelector('.forge-cat-btn.active')?.dataset.cat || '',
				description: ft('forge.ui.share_description', 'A 3D model generated from text or photos on three.ws'),
				shareUrl,
				remixUrl,
				// Show the exact OG card the link unfurls as (forge-og 302s to the
				// real preview image, or renders an SVG card). Only meaningful with a
				// permalink; the remix-link fallback has no per-creation card.
				previewImage: id ? `${origin}/api/forge-og?id=${id}` : undefined,
		};
		// On a phone the platform share sheet reaches every app the person
		// actually uses. navigator.share must run inside this tap, so it is
		// called synchronously; the in-page panel opens only when the sheet
		// cannot (unsupported, blocked, or failed), never after a cancel.
		if (prefersNativeShare()) {
			shareNatively({ title: entity.title, text: entity.description, url: shareUrl }).then((how) => {
				if (how === 'unavailable') showSharePanel(entity, els.forgeShareBtn);
			});
			return;
		}
		showSharePanel(entity, els.forgeShareBtn);
	});
}

// Handle ?prompt= (pre-fill from a remix link) and ?share= (open a creation).
(function handleQueryParams() {
	const params = new URLSearchParams(location.search);
	const promptParam = params.get('prompt');
	const shareParam = params.get('share');
	// /print sends people here to make the thing they want to print.
	if (params.get('for')) rememberForgeDestination(params.get('for'));
	if (promptParam && els.prompt) {
		setMode('text');
		// Match the textarea's own maxlength (1000) — a remix link must not silently
		// drop the tail of a long prompt the user is trying to carry over.
		els.prompt.value = promptFromQuery(location.search, 1000);
		els.prompt.focus();
		els.prompt.dispatchEvent(new Event('input', { bubbles: true }));
	}
	if (shareParam) {
		window.__forgeShareId = shareParam;
	}
})();

// Deep links: the /image-to-3d route alias and ?mode=image both land straight
// on the photo tab, making "image to 3D" a first-class destination instead of
// a second tab hidden behind a text-first title. The alias also gets its own
// document title so history/tabs read as what the user searched for.
// A route alias owns the tab title: the <title> tag carries data-i18n, so the
// locale loader would retranslate it back to the Forge default after load
// unless the attribute comes off first.
function claimDocumentTitle(title) {
	document.querySelector('title')?.removeAttribute('data-i18n');
	document.title = title;
}

(() => {
	const path = location.pathname.replace(/\/+$/, '');
	const wanted = new URLSearchParams(location.search).get('mode') || (path === '/image-to-3d' ? 'image' : '');
	if (wanted === 'image') setMode('image');
	if (path !== '/image-to-3d') return;
	// Claimed again on every language change: the first i18n:change is the
	// reader's catalog arriving, which is when the title can first be theirs.
	const claim = () =>
		claimDocumentTitle(ft('forge.ui.image_to_3d_title', 'Image to 3D: Turn a Photo into a 3D Model · three.ws'));
	claim();
	onLocaleChange(claim);
})();

// Quality deep links: /forge-max lands on the Forge with the High tier pinned,
// so the top tier has a stable URL instead of living behind a selector; its copy
// lives in src/forge-max-mode.js. ?tier=draft|standard|high presets the selector
// on any forge URL the same way. selectTier validates its input, so an unknown
// ?tier= value is a no-op; the High-tier $THREE gate still applies exactly as if
// the user clicked the button.
(() => {
	const path = location.pathname.replace(/\/+$/, '');
	const isMax = path === '/forge-max';
	const tierParam = (new URLSearchParams(location.search).get('tier') || '').toLowerCase();
	const wanted = tierParam || (isMax ? 'high' : '');
	if (wanted) selectTier(wanted);
	if (!isMax) return;
	claimDocumentTitle(FORGE_MAX_TITLE);
	brandForgeMax(document);
})();

// Hooks for the companion modules (forge-dropzone.js, forge-showcase.js) —
// a CustomEvent contract keeps them decoupled from this file's internals.

// Images captured anywhere on the page (clipboard paste, page-level drop).
// In sketch mode a single image becomes the sketch; otherwise we switch to
// photo mode and distribute into free view slots.
document.addEventListener('forge:add-images', (e) => {
	const files = Array.isArray(e.detail?.files) ? e.detail.files : [];
	if (!files.length) return;
	if (mode === 'sketch' && files.length === 1) {
		uploadSketch(files[0]);
		return;
	}
	if (mode !== 'image') setMode('image');
	handleFiles(null, files);
});

// A community-showcase card asks to open its creation in the main viewer, so
// the full result bar (download, share, stylize, optimize, split) works on it.
document.addEventListener('forge:open-creation', (e) => {
	const creation = e.detail?.creation;
	if (creation?.glb_url) openCreation(creation);
});

// Build the quality/engine controls from the live catalog (tiers, backends,
// cost/time matrix). Falls back silently to the defaults if it can't load.
const catalogReady = loadCatalog();

// Sign-in round trip (src/forge-sign-in-return.js): say up front that making a
// model needs a free account, save the composer whenever a sign-in or
// registration link is followed, and put it back once the catalog has built the
// engine buttons it may name.
initAccountNote();
installSignInDraftCapture(readComposerDraft);
catalogReady.then(restoreSignInDraft);

// Ask once, when the page is idle, whether this device can build in the browser,
// so the engine is offered (or explained) before anyone picks it.
const whenIdle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1200));
whenIdle(() => browserEngine.check(), { timeout: 4000 });

// Surface the $THREE holder gate on the High control up front (pill + note),
// independent of the catalog so the affordance lands even on older deploys.
reflectHighButtonAccess();

// Forge-local wallet connect (Part A): wire the connect chip + auto-connect a trusted
// wallet so a connected holder's High unlock + free-quota perk surface with no reload.
// Re-read the gate + perk line whenever the wallet connects or disconnects.
// Loads src/wallet.js after first paint (or on an early Connect press): it
// carries the Solana SDK. A failed background load leaves Connect retrying.
startForgeWallet().catch(() => {});
updatePerkLine();
window.addEventListener('wallet:changed', () => {
	reflectHighButtonAccess();
	if (selectedTier === 'high') reflectHighAccess('high');
	updatePerkLine();
});

// Surface any previously forged models for this browser on load, then pick an
// interrupted generation back up. A share link wins over a resume: the visitor
// explicitly asked to see that creation, and the resumed job stays pollable in
// storage for the next plain visit.
loadGallery().then(() => {
	const shareId = window.__forgeShareId;
	if (shareId) {
		openSharedCreation(shareId);
		return;
	}
	resumeInflight();
});
