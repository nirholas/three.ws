// Wonder (/wonder): a 3D "how things work" explorer for ages 6 to 12.
//
// /wonder shows the scene cards; /wonder/:slug opens one scene in the Anatomy
// explorer (src/anatomy/runtime.js) with its guided tour, then a short quiz.
// Every scene ships inside this bundle, and the page makes no network
// requests of its own: no API calls, no analytics, no fonts or images from
// elsewhere (scripts/lib/kids-surfaces.mjs keeps the site-wide injectors off
// it, and tests/wonder.test.js holds the page to that).

import { mountAnatomy } from '../anatomy/runtime.js';
import { SCENES, sceneBySlug, slugFromPath } from './scenes/index.js';
import { createQuiz, scoreMessage } from './quiz.js';
import { createReader, questionSpeech } from './speech.js';

const $ = (id) => document.getElementById(id);

const home = $('wdrHome');
const grid = $('wdrGrid');
const notice = $('wdrNotice');
const sceneView = $('wdrScene');
const stage = $('wdrStage');
const sceneTitle = $('wdrSceneTitle');
const quizBtn = $('wdrQuizBtn');
const quizPanel = $('wdrQuiz');
const backLink = $('wdrBack');
const readBtn = $('wdrReadBtn');

const BASE_TITLE = 'Wonder · How things work, in 3D';
let explorer = null;
let quiz = null;
let current = null;
// Choices already tried and wrong on the current question stay greyed out.
let wrongPicks = new Set();
let tourWatch = null;
let readOn = false;
const reader = createReader({ onChange: (ok) => {
	readBtn.hidden = !ok;
	if (!ok) setRead(false);
} });
readBtn.hidden = !reader.available;

function el(tag, attrs = {}, children = []) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (v == null || v === false) continue;
		if (k === 'class') node.className = v;
		else if (k === 'text') node.textContent = v;
		else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
		else node.setAttribute(k, v === true ? '' : v);
	}
	for (const c of [].concat(children)) if (c != null) node.append(c);
	return node;
}

function renderCards() {
	grid.replaceChildren(
		...SCENES.map((scene) =>
			el('li', { class: 'wdr-card-item' }, [
				el('a', { class: 'wdr-card', href: `/wonder/${scene.slug}`, style: `--scene:${scene.color}`, 'data-slug': scene.slug }, [
					el('span', { class: 'wdr-card-name', text: scene.name }),
					el('span', { class: 'wdr-card-teaser', text: scene.teaser }),
					el('span', { class: 'wdr-card-go', 'aria-hidden': 'true', text: 'Explore' }),
				]),
			]),
		),
	);
}

function showNotice(text) {
	notice.textContent = text;
	notice.hidden = !text;
}

function closeScene() {
	tourWatch?.disconnect();
	tourWatch = null;
	reader.stop();
	explorer?.dispose();
	explorer = null;
	quiz = null;
	current = null;
	wrongPicks = new Set();
	quizPanel.hidden = true;
	quizBtn.setAttribute('aria-expanded', 'false');
}

function showHome(missingSlug = null) {
	closeScene();
	sceneView.hidden = true;
	home.hidden = false;
	document.title = BASE_TITLE;
	showNotice(missingSlug ? `We do not have a "${missingSlug}" scene yet. Pick one of these!` : '');
}

function showScene(scene) {
	closeScene();
	current = scene;
	home.hidden = true;
	sceneView.hidden = false;
	sceneView.style.setProperty('--scene', scene.color);
	sceneTitle.textContent = scene.spec.title;
	document.title = `${scene.name} · Wonder`;
	try {
		explorer = mountAnatomy(stage, scene.spec, { header: false, theme: 'auto' });
		watchTour(explorer.root.querySelector('.anx-tour'));
		if (explorer.spec?.steps?.length) explorer.setStep(0);
		explorer.root.focus({ preventScroll: true });
	} catch (err) {
		explorer = null;
		stage.replaceChildren(
			el('div', { class: 'wdr-fallback', role: 'alert' }, [
				el('p', { class: 'wdr-fallback-title', text: 'This device cannot draw the 3D scene.' }),
				el('p', { text: 'Try a different browser, or ask a grown-up to turn on hardware acceleration in the browser settings.' }),
				el('p', { class: 'wdr-fallback-summary', text: scene.spec.summary }),
			]),
		);
		console.warn('[wonder] explorer failed to start:', err?.message || err);
	}
	quiz = createQuiz(scene.quiz);
}

function route() {
	const slug = slugFromPath(location.pathname);
	if (!slug) return showHome();
	const scene = sceneBySlug(slug);
	if (!scene) return showHome(slug);
	showScene(scene);
}

function go(path) {
	if (path !== location.pathname) history.pushState(null, '', path);
	route();
	window.scrollTo(0, 0);
}

// ------------------------------------------------------------------ quiz

function renderQuiz(feedback = null) {
	if (!quiz) return;
	if (quiz.done) {
		quizPanel.replaceChildren(
			el('h2', { class: 'wdr-quiz-title', text: 'Quiz done!' }),
			el('p', { class: 'wdr-quiz-score', text: scoreMessage(quiz.score, quiz.total) }),
			el('div', { class: 'wdr-quiz-actions' }, [
				el('button', { type: 'button', class: 'wdr-btn', text: 'Try the quiz again', onclick: restartQuiz }),
				el('a', { class: 'wdr-btn wdr-btn--primary', href: '/wonder', 'data-nav': '', text: 'Explore another scene' }),
			]),
		);
		say(`Quiz done! ${scoreMessage(quiz.score, quiz.total)}`);
		return;
	}
	const q = quiz.question;
	const choices = q.choices.map((text, i) =>
		el('button', {
			type: 'button',
			class: `wdr-choice${feedback?.correct && feedback.choice === i ? ' is-right' : wrongPicks.has(i) ? ' is-wrong' : ''}`,
			text,
			disabled: quiz.solved || wrongPicks.has(i),
			onclick: () => answer(i),
		}),
	);
	const parts = [
		el('p', { class: 'wdr-quiz-count', text: `Question ${quiz.index + 1} of ${quiz.total}` }),
		el('h2', { class: 'wdr-quiz-q', id: 'wdrQuizQ', text: q.question }),
		el('div', { class: 'wdr-choices', role: 'group', 'aria-labelledby': 'wdrQuizQ' }, choices),
	];
	if (feedback) {
		parts.push(
			el('p', { class: `wdr-quiz-feedback ${feedback.correct ? 'is-right' : 'is-wrong'}`, role: 'status' }, [
				feedback.correct ? `${feedback.firstTry ? 'Yes!' : 'You found it!'} ${feedback.explain}` : 'Not quite. Look at the glowing parts in the picture, then try again.',
			]),
		);
	}
	if (quiz.solved) {
		parts.push(el('div', { class: 'wdr-quiz-actions' }, [el('button', { type: 'button', class: 'wdr-btn wdr-btn--primary', text: quiz.index + 1 < quiz.total ? 'Next question' : 'See my score', onclick: nextQuestion })]));
	}
	quizPanel.replaceChildren(...parts);
	if (feedback) say(quizPanel.querySelector('.wdr-quiz-feedback')?.textContent);
	else say(questionSpeech(q.question, q.choices));
	const focusTarget = quizPanel.querySelector('.wdr-quiz-actions .wdr-btn--primary') || quizPanel.querySelector('.wdr-choice:not([disabled])');
	if (feedback) focusTarget?.focus();
}

function answer(choice) {
	const res = quiz.pick(choice);
	if (!res) return;
	if (!res.correct) wrongPicks.add(choice);
	if (explorer) explorer.viewer.setFocus(res.correct ? null : res.hint.length ? res.hint : null);
	renderQuiz({ ...res, choice });
}

function nextQuestion() {
	quiz.next();
	wrongPicks = new Set();
	explorer?.viewer.setFocus(null);
	renderQuiz();
	quizPanel.querySelector('.wdr-choice, .wdr-btn')?.focus();
}

function restartQuiz() {
	quiz.restart();
	wrongPicks = new Set();
	renderQuiz();
	quizPanel.querySelector('.wdr-choice')?.focus();
}

function toggleQuiz() {
	if (!quiz) return;
	const open = quizPanel.hidden;
	quizPanel.hidden = !open;
	quizBtn.setAttribute('aria-expanded', String(open));
	if (open) {
		explorer?.setStep(-1);
		renderQuiz();
		quizPanel.querySelector('.wdr-choice, .wdr-btn')?.focus();
	} else {
		explorer?.viewer.setFocus(null);
		reader.stop();
	}
}

// ------------------------------------------------------------- read-aloud

function say(text) {
	if (readOn) reader.speak(text);
}

function tourText(card) {
	if (!card || card.hidden) return '';
	const title = card.querySelector('.anx-tour-title')?.textContent || '';
	const body = card.querySelector('.anx-tour-body')?.textContent || '';
	return `${title}. ${body}`;
}

// The explorer redraws its tour card on every step, so watching the card is
// enough to read each step as the child moves through the tour.
function watchTour(card) {
	tourWatch?.disconnect();
	tourWatch = null;
	if (!card) return;
	let last = '';
	tourWatch = new MutationObserver(() => {
		const text = tourText(card);
		if (text === last) return;
		last = text;
		if (text && quizPanel.hidden) say(text);
	});
	tourWatch.observe(card, { childList: true, attributes: true, attributeFilter: ['hidden'] });
}

function setRead(on) {
	readOn = on;
	readBtn.setAttribute('aria-pressed', String(on));
	readBtn.textContent = on ? 'Stop reading' : 'Read to me';
	if (!on) return reader.stop();
	if (!quizPanel.hidden && quiz && !quiz.done) say(questionSpeech(quiz.question.question, quiz.question.choices));
	else say(tourText(explorer?.root.querySelector('.anx-tour')) || current?.spec.summary);
}

// --------------------------------------------------------------- wiring

document.addEventListener('click', (e) => {
	const a = e.target.closest?.('a[href]');
	if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
	const url = new URL(a.href, location.href);
	if (url.origin !== location.origin || !/^\/wonder(\/|$)/.test(url.pathname)) return;
	e.preventDefault();
	go(url.pathname.replace(/\/$/, '') || '/wonder');
});
quizBtn.addEventListener('click', toggleQuiz);
readBtn.addEventListener('click', () => setRead(!readOn));
backLink.addEventListener('click', (e) => {
	if (e.button !== 0 || e.metaKey || e.ctrlKey) return;
	e.preventDefault();
	go('/wonder');
});
window.addEventListener('popstate', route);

renderCards();
route();
