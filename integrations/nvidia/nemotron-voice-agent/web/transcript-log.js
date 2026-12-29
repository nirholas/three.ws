// SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
// SPDX-License-Identifier: Apache-2.0
//
// The conversation transcript beside the avatar.
//
// The log scrolls itself and never the page. On a phone the log sits below
// the avatar; scrolling the window to a new turn pushed the avatar off screen,
// where the viewer stops rendering it and the mouth freezes mid-call.

/**
 * Add one finished utterance to the log and bring it into view.
 *
 * @param {HTMLElement} log the <ul> holding the turns
 * @param {'user' | 'bot'} who
 * @param {string} text
 * @returns {boolean} false when there was nothing to add
 */
export function appendTurn(log, who, text) {
	text = text?.trim();
	if (!text) return false;
	const last = log.lastElementChild;
	// ASR finalises one spoken question in several segments; keep them as one turn.
	if (who === 'user' && last?.dataset.who === 'user') {
		last.lastChild.textContent += ` ${text}`;
		followEnd(log);
		return true;
	}
	const li = document.createElement('li');
	li.dataset.who = who;
	const label = document.createElement('span');
	label.className = 'who';
	label.textContent = who === 'user' ? 'You' : 'Agent';
	li.append(label, document.createTextNode(text));
	log.append(li);
	followEnd(log);
	return true;
}

function followEnd(log) {
	log.scrollTop = log.scrollHeight;
}
