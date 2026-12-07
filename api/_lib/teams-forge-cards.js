// Adaptive Cards for "Create a 3D model" in Teams and Copilot chats
// (api/_lib/teams-forge.js runs the job, api/_lib/teams-bot.js routes the
// invokes). Four cards, each a pure function of the job record:
//
//   forgeFormCard      the task-module form: prompt and quality tier
//   forgeProgressCard  the prompt, who asked, and the job's real state
//   forgeFinishedCard  poster, model name, Open in 3D / Download GLB / Make a variation
//   forgeErrorCard     how the job ended without a model, one variant per
//                      failure kind (record.failure): failed, throttled,
//                      limit, sign_in, timeout
//
// Schema version 1.5: Teams needs 1.4+ for Action.Execute (Universal Actions)
// and documents 1.5 as the version its Universal Actions support
// (https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/universal-actions-for-adaptive-cards/overview).
// Every card validates against the published 1.5 schema
// (tests/fixtures/adaptive-card-1.5.schema.json, from microsoft/AdaptiveCards).
//
// Live updates: the progress card carries `refresh` with an Action.Execute
// and the requester's MRI in `userIds`. Teams sends that action as an
// `adaptiveCard/action` invoke (trigger "automatic") each time the card is
// displayed to a listed user, never on a timer; `userIds` holds at most 60
// MRIs, and without it a card auto-refreshes only in conversations of 60 or
// fewer members (https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/universal-actions-for-adaptive-cards/work-with-universal-actions-for-adaptive-cards).
// Everyone else gets the "Check progress" button, and the bot replaces the
// message for the whole chat once the job settles (updateActivity).

import { reportAction } from './teams-ai.js';

export const FORGE_CARD_VERSION = '1.5';
export const CARD_CONTENT_TYPE = 'application/vnd.microsoft.card.adaptive';
export const VERB_REFRESH = 'forge.refresh';
export const VERB_VARIATION = 'forge.variation';
export const VERB_RETRY = 'forge.retry';
export const FORGE_VERBS = Object.freeze([VERB_REFRESH, VERB_VARIATION, VERB_RETRY]);
export const TIERS = Object.freeze([
	{ value: 'draft', title: 'Draft: fastest preview' },
	{ value: 'standard', title: 'Standard: balanced detail (recommended)' },
	{ value: 'high', title: 'High: most detail, takes longer' },
]);
export const PROMPT_MAX = 1000;
// Teams accepts at most 60 MRIs in refresh.userIds.
export const REFRESH_USER_LIMIT = 60;
// Teams refuses a bot message over about 28 KB, card included
// (https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/format-your-bot-messages).
// Every field a card shows is bounded (prompt, name, error), so a card stays
// well under this; tests/teams-forge-end-states.test.js proves it at the maxima.
export const CARD_MAX_BYTES = 28 * 1024;
// The longest failure text a card shows; generator errors can be long.
export const ERROR_TEXT_MAX = 400;
const NAME_MAX = 100;

const SCHEMA = 'http://adaptivecards.io/schemas/adaptive-card.json';
const BRAND = 'three.ws';

function card(body, { actions, refresh } = {}) {
	return {
		type: 'AdaptiveCard',
		$schema: SCHEMA,
		version: FORGE_CARD_VERSION,
		...(refresh ? { refresh } : {}),
		body,
		...(actions?.length ? { actions } : {}),
	};
}

function text(value, extra = {}) {
	return { type: 'TextBlock', text: String(value), wrap: true, ...extra };
}

// Adaptive Card TextBlocks render a Markdown subset (emphasis, links, lists)
// and expand {{DATE()}} / {{TIME()}} template functions. A prompt or a display
// name is user text, so the characters that would turn it into emphasis, a
// link, code or a template function are backslash-escaped (CommonMark escapes,
// which the Teams and adaptivecards.io renderers both honor), and so are list
// and heading markers at the start of a line.
export function escapeMarkdown(value) {
	return String(value ?? '')
		.replace(/([\\`*_[\](){}])/g, '\\$1')
		.replace(/^(\s*)([-+#>])/gm, '$1\\$2')
		.replace(/^(\s*\d+)([.)])/gm, '$1\\$2');
}

// Text for a field Teams shows verbatim (an image's alt text, a stage tab's
// name): no Markdown is rendered there, so link syntax and template braces are
// reduced to their plain words instead of escaped.
export function plainLabel(value) {
	return String(value ?? '')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/[{}]/g, '')
		.trim();
}

// Teams rejects a card whose Image or Action.OpenUrl is not an https URL.
export function httpsUrl(value) {
	try {
		const u = new URL(String(value || ''));
		return u.protocol === 'https:' ? u.href : null;
	} catch {
		return null;
	}
}

function clip(value, max) {
	const s = String(value ?? '');
	return s.length <= max ? s : `${s.slice(0, max - 3).trimEnd()}...`;
}

// RFC 3339 without milliseconds: the form the Adaptive Card TIME() and DATE()
// functions accept, so the client renders the timestamp in the viewer's zone.
function cardTime(ms) {
	return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function header(title) {
	return [
		text(BRAND, { size: 'small', weight: 'bolder', color: 'accent', spacing: 'none' }),
		text(title, { size: 'large', weight: 'bolder', spacing: 'small' }),
	];
}

function promptBlock(prompt) {
	return {
		type: 'Container',
		style: 'emphasis',
		bleed: false,
		spacing: 'medium',
		items: [text('Prompt', { size: 'small', isSubtle: true }), text(escapeMarkdown(String(prompt || '').slice(0, PROMPT_MAX)), { spacing: 'none' })],
	};
}

function byline(record, extra = '') {
	const who = record?.by?.name ? `Requested by ${escapeMarkdown(clip(record.by.name, NAME_MAX))}` : 'Requested in this chat';
	return text(`${who}${extra}`, { size: 'small', isSubtle: true, spacing: 'small' });
}

/** An Action.Execute with an Action.Submit fallback for hosts older than 1.4. */
function execute(title, verb, data, extra = {}) {
	return {
		type: 'Action.Execute',
		title,
		verb,
		data,
		...extra,
		fallback: { type: 'Action.Submit', title, data: { ...data, verb } },
	};
}

function seconds(n) {
	const s = Math.max(0, Math.round(Number(n) || 0));
	if (s < 90) return `${s}s`;
	const m = Math.floor(s / 60);
	const r = s % 60;
	return r ? `${m}m ${r}s` : `${m}m`;
}

/**
 * The one-line state of a job, from the server's own status fields. Never a
 * percentage: the forge reports a phase, elapsed time and its remaining
 * estimate, and the card says exactly that.
 * @param {object} record a teams-forge job record
 */
export function statusLine(record) {
	const st = record?.status || {};
	if (record?.state === 'waiting') {
		const at = Number(record.retryAt) > 0 ? ` at {{TIME(${cardTime(record.retryAt)})}}` : ' in a moment';
		return `The 3D generator is busy. This model starts on its own${at}.`;
	}
	if (record?.state === 'starting' || !record?.jobId) return 'Starting: sending the prompt to the 3D generator.';
	if (st.phase === 'submitting') return 'Submitting: the 3D generator is accepting the job.';
	if (st.cold) {
		const left = Number(st.coldBootLeft) > 0 ? ` (about ${seconds(st.coldBootLeft)} of boot left)` : '';
		return `The GPU worker is waking up${left}. Rendering starts the moment it answers.`;
	}
	if (st.phase === 'queued') return 'Queued: waiting for a free GPU worker.';
	const parts = ['Rendering'];
	if (Number(st.elapsed) > 0) parts.push(`${seconds(st.elapsed)} in`);
	const line = parts.join(', ');
	return Number(st.eta) > 0 ? `${line}, about ${seconds(st.eta)} left.` : `${line}. Heavier scenes take a few minutes.`;
}

/**
 * The refresh block for a progress card: automatic for the requester, a
 * manual "Refresh card" menu item for everyone else.
 */
export function refreshFor(record) {
	const userIds = record?.by?.id ? [record.by.id].slice(0, REFRESH_USER_LIMIT) : [];
	return {
		action: { type: 'Action.Execute', title: 'Check progress', verb: VERB_REFRESH, data: { key: record.key } },
		userIds,
	};
}

/** The task-module form for the "Create a 3D model" action command. */
export function forgeFormCard({ prompt = '', tier = 'standard', error = '' } = {}) {
	const body = [
		...header('Create a 3D model'),
		text('Describe one object. three.ws generates a textured 3D model (GLB) you can open, download and share in this chat.', {
			isSubtle: true,
			spacing: 'small',
		}),
		...(error ? [text(error, { color: 'attention', weight: 'bolder', spacing: 'medium' })] : []),
		{
			type: 'Input.Text',
			id: 'prompt',
			label: 'What should the model be?',
			placeholder: 'A weathered brass ship compass with a glass lid',
			isMultiline: true,
			isRequired: true,
			maxLength: PROMPT_MAX,
			errorMessage: 'Describe the model in at least 3 characters.',
			value: String(prompt || '').slice(0, PROMPT_MAX),
			spacing: 'medium',
		},
		{
			type: 'Input.ChoiceSet',
			id: 'tier',
			label: 'Quality',
			style: 'expanded',
			isRequired: true,
			value: TIERS.some((t) => t.value === tier) ? tier : 'standard',
			choices: TIERS.map((t) => ({ title: t.title, value: t.value })),
		},
	];
	return card(body, { actions: [{ type: 'Action.Submit', title: 'Create model', style: 'positive', data: { action: 'createModel' } }] });
}

/** The live card while a job runs. */
export function forgeProgressCard(record, { now = Date.now() } = {}) {
	const body = [
		...header(record.parent ? 'Making a variation' : 'Making a 3D model'),
		promptBlock(record.prompt),
		byline(record),
		{
			type: 'Container',
			spacing: 'medium',
			items: [
				text(statusLine(record), { weight: 'bolder' }),
				text(`Checked {{TIME(${cardTime(now)})}}. The card updates itself for the requester and for the whole chat when the model is ready.`, {
					size: 'small',
					isSubtle: true,
					spacing: 'small',
				}),
			],
		},
	];
	const actions = [execute('Check progress', VERB_REFRESH, { key: record.key })];
	if (record.parent?.viewerUrl) actions.push({ type: 'Action.OpenUrl', title: 'Open previous model', url: record.parent.viewerUrl });
	return card(body, { actions, refresh: refreshFor(record) });
}

/** Stage view in Teams (the model opens full window inside the client). */
function openIn3d(record, origin) {
	const viewer = `${origin}/viewer?src=${encodeURIComponent(record.result.glbUrl)}`;
	return {
		type: 'Action.Submit',
		title: 'Open in 3D',
		data: {
			msteams: {
				type: 'invoke',
				value: {
					type: 'tab/tabInfoAction',
					tabInfo: {
						contentUrl: viewer,
						websiteUrl: record.result.viewerUrl || viewer,
						name: plainLabel(modelName(record.prompt)) || '3D model',
						entityId: `forge-${record.key}`,
					},
				},
			},
		},
	};
}

/** A short title for a model: its prompt's first line, cut at a word boundary. */
export function modelName(prompt) {
	const first = String(prompt || '3D model').split('\n')[0].trim() || '3D model';
	if (first.length <= 80) return first;
	const cut = first.slice(0, 80);
	const space = cut.lastIndexOf(' ');
	return `${(space > 40 ? cut.slice(0, space) : cut).trimEnd()}...`;
}

/**
 * The finished card: poster, model name, and the actions on the GLB. A preview
 * image or link that is not https is left out (Teams rejects the whole card
 * over one bad URL), so the model is still delivered.
 */
export function forgeFinishedCard(record, { origin = 'https://three.ws' } = {}) {
	const r = record.result || {};
	const name = modelName(record.prompt);
	const poster = httpsUrl(r.posterUrl);
	const glb = httpsUrl(r.glbUrl);
	const page = httpsUrl(r.viewerUrl);
	const took = record.settledAt && record.createdAt ? ` · made in ${seconds((record.settledAt - record.createdAt) / 1000)}` : '';
	const body = [
		text(BRAND, { size: 'small', weight: 'bolder', color: 'accent', spacing: 'none' }),
		...(poster ? [{ type: 'Image', url: poster, altText: `Rendered preview of ${plainLabel(name) || '3D model'}`, size: 'stretch', spacing: 'small' }] : []),
		text(escapeMarkdown(name), { size: 'large', weight: 'bolder', spacing: 'small' }),
		...(name !== String(record.prompt || '').trim() ? [text(escapeMarkdown(String(record.prompt || '').slice(0, PROMPT_MAX)), { isSubtle: true, spacing: 'none' })] : []),
		byline(record, took),
	];
	const finished = { ...record, result: { ...r, glbUrl: glb || r.glbUrl, viewerUrl: page } };
	const actions = [
		...(glb ? [openIn3d(finished, origin), { type: 'Action.OpenUrl', title: 'Download GLB', url: glb }] : []),
		execute('Make a variation', VERB_VARIATION, { key: record.key }),
		...(page ? [{ type: 'Action.OpenUrl', title: 'Model page', url: page }] : []),
		reportAction({ kind: 'forge_model', key: record.key }),
	];
	return card(body, { actions });
}

// A time the viewer's client renders in their own zone: the clock time for a
// wait under a day from `from` (when the job settled), with the date otherwise
// or when `withDate` (a daily limit's reset is a date to come back on).
function whenText(ms, from = Date.now(), { withDate = false } = {}) {
	const t = cardTime(ms);
	return withDate || ms - from > 20 * 3600_000 ? `{{DATE(${t}, SHORT)}} at {{TIME(${t})}}` : `{{TIME(${t})}}`;
}

const tryAgainNote = (note = 'Try again starts a fresh generation of the same prompt.') =>
	text(note, { size: 'small', isSubtle: true, spacing: 'medium' });

/**
 * The card for a job that ended without a model. `record.failure` names how
 * it ended, and each kind says what happened and what to do next:
 *   failed     the generator returned an error (its message, Try again)
 *   throttled  the generator stayed busy (the time to try again, Try again)
 *   limit      the daily free limit is reached (when it resets; no Try again,
 *              which could only fail again)
 *   sign_in    three.ws refused the request's account (how linking works)
 *   timeout    the job outlived the longest a model takes (Try again)
 */
export function forgeErrorCard(record) {
	const failure = record?.failure || 'failed';
	const retry = record?.prompt ? [execute('Try again', VERB_RETRY, { key: record.key })] : [];
	const context = record?.prompt ? [promptBlock(record.prompt), byline(record)] : [];
	const origin = httpsUrl(record?.origin) ? String(record.origin).replace(/\/$/, '') : 'https://three.ws';
	const retryAt = Number(record?.retryAt) > 0 ? Number(record.retryAt) : null;
	const from = Number(record?.settledAt) > 0 ? Number(record.settledAt) : Date.now();

	if (failure === 'throttled') {
		const when = retryAt ? `Try again after ${whenText(retryAt, from)}.` : 'Try again in a few minutes.';
		return card(
			[
				...header('The 3D generator is busy'),
				text(`The 3D generator is busy with other models right now, so this one did not start. ${when}`, { color: 'warning', spacing: 'small' }),
				...context,
				tryAgainNote(),
			],
			{ actions: retry },
		);
	}
	if (failure === 'limit') {
		const resets = retryAt ? ` It resets ${whenText(retryAt, from, { withDate: true })}.` : ' It resets within a day.';
		return card(
			[
				...header('Daily limit reached'),
				text(`You reached the daily limit for free 3D models.${resets}`, { color: 'warning', spacing: 'small' }),
				...context,
				tryAgainNote('Make the model again after the limit resets, from the message extension menu or with forge followed by a description.'),
			],
			{ actions: [{ type: 'Action.OpenUrl', title: 'See plans', url: `${origin}/pricing` }] },
		);
	}
	if (failure === 'sign_in') {
		return card(
			[
				...header('Account check needed'),
				text('three.ws could not confirm the account behind this request, so the model was not started.', { color: 'attention', spacing: 'small' }),
				...context,
				text(
					'To link your Teams account: sign in to three.ws, open Settings, choose Microsoft Teams and get a link code, then send link followed by the code to this bot. Models you make here are then saved to your account. Try again once it is linked.',
					{ size: 'small', spacing: 'medium' },
				),
			],
			{ actions: [{ type: 'Action.OpenUrl', title: 'Open Settings', url: `${origin}/dashboard/settings` }, ...retry] },
		);
	}
	if (failure === 'timeout') {
		return card(
			[
				...header('The 3D model took too long'),
				text('The 3D generator did not finish this model in time, so it was stopped. Nothing was saved.', { color: 'attention', spacing: 'small' }),
				...context,
				tryAgainNote(),
			],
			{ actions: retry },
		);
	}
	const message = clip(record?.error || 'The 3D generator did not return a model for this prompt.', ERROR_TEXT_MAX);
	return card(
		[...header('The 3D model could not be made'), text(escapeMarkdown(message), { color: 'attention', spacing: 'small' }), ...context, ...(retry.length ? [tryAgainNote()] : [])],
		{ actions: retry },
	);
}

/** An attachment carrying one of these cards. */
export function cardAttachment(content) {
	return { contentType: CARD_CONTENT_TYPE, content };
}

/** The adaptiveCard/action response that swaps the card in place. */
export function cardInvokeResponse(content) {
	return { statusCode: 200, type: CARD_CONTENT_TYPE, value: content };
}

/** The adaptiveCard/action response for a request the bot refuses. */
export function errorInvokeResponse(statusCode, code, message) {
	return { statusCode, type: 'application/vnd.microsoft.error', value: { code, message } };
}

/** A task-module response that shows the form. */
export function formTaskResponse(form) {
	return {
		task: {
			type: 'continue',
			value: { title: 'Create a 3D model', height: 'medium', width: 'medium', card: cardAttachment(form) },
		},
	};
}
