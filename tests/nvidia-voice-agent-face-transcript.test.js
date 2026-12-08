// @vitest-environment jsdom
// Transcript log for the three.ws face on NVIDIA's Nemotron Voice Agent
// blueprint (integrations/nvidia/nemotron-voice-agent/web/transcript-log.js).
//
// Regression: on the phone layout the log sits below the avatar, and each new
// turn called li.scrollIntoView(), which scrolled the whole window. About 30 s
// into a call the avatar was off screen, the viewer stopped rendering it, and
// the mouth froze for the rest of the call (measured on a T4: mouth weight 0
// while the bot's audio played). The log must scroll itself, never the page.
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { appendTurn } from '../integrations/nvidia/nemotron-voice-agent/web/transcript-log.js';

let log;
beforeEach(() => {
	document.body.innerHTML = '<ul id="log"></ul>';
	log = document.getElementById('log');
	Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => 900 });
	Element.prototype.scrollIntoView = vi.fn();
	window.scrollTo = vi.fn();
});

describe('appendTurn', () => {
	it('scrolls the log to its newest turn without scrolling the page', () => {
		appendTurn(log, 'bot', 'Hello! How can I help?');
		appendTurn(log, 'user', 'What is the capital of France?');
		expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
		expect(window.scrollTo).not.toHaveBeenCalled();
		expect(log.scrollTop).toBe(900);
	});

	it('keeps consecutive user segments as one turn and still follows the end', () => {
		appendTurn(log, 'user', 'give me one tip');
		log.scrollTop = 0;
		appendTurn(log, 'user', 'for sleeping better ');
		expect(log.children).toHaveLength(1);
		expect(log.lastElementChild.lastChild.textContent).toBe('give me one tip for sleeping better');
		expect(log.scrollTop).toBe(900);
	});

	it('labels turns, starts a new one when the speaker changes, and ignores empty text', () => {
		appendTurn(log, 'user', 'Hi');
		appendTurn(log, 'bot', 'Hello!');
		expect(appendTurn(log, 'bot', '   ')).toBe(false);
		expect([...log.children].map((li) => [li.dataset.who, li.querySelector('.who').textContent])).toEqual([
			['user', 'You'],
			['bot', 'Agent'],
		]);
	});
});
