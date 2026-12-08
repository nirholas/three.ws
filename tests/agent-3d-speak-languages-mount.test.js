// @vitest-environment jsdom
// <agent-3d speak-languages>: the switcher host is mounted once, however many
// times the shell and the attribute ask for it before the lazily loaded
// switcher module answers. A second ask while the first is still loading used
// to append a second host and orphan the first (found on a plain embed page:
// the attribute callback and the shell render both ask on boot).

import { describe, it, expect, vi } from 'vitest';

const { Agent3DElement } = await import('../src/element.js');

function fakeAgent(attr) {
	const hostEl = document.createElement('div');
	document.body.append(hostEl);
	const shadowRoot = hostEl.attachShadow({ mode: 'open' });
	const mounted = [];
	let resolveVoice;
	const voiceReady = new Promise((r) => {
		resolveVoice = r;
	});
	const agent = {
		shadowRoot,
		getAttribute: (n) => (n === 'speak-languages' ? attr : null),
		_speakLanguageVoice: () => voiceReady,
		_speakLangModule: {
			mountLanguageSwitcher: (host) => {
				mounted.push(host);
				return { refresh: vi.fn(), destroy: vi.fn() };
			},
		},
	};
	return { agent, shadowRoot, mounted, resolveVoice };
}

describe('_mountSpeakLanguages', () => {
	it('keeps one host when asked twice before the switcher module loads', async () => {
		const { agent, shadowRoot, mounted, resolveVoice } = fakeAgent('es, ja');
		const mount = Agent3DElement.prototype._mountSpeakLanguages;
		mount.call(agent);
		mount.call(agent);
		resolveVoice({});
		await new Promise((r) => setTimeout(r, 0));
		expect(shadowRoot.querySelectorAll('.speak-languages')).toHaveLength(1);
		expect(mounted).toHaveLength(1);
		expect(mounted[0]).toBe(shadowRoot.querySelector('.speak-languages'));
	});

	it('removes the host for speak-languages="off"', async () => {
		const { agent, shadowRoot, resolveVoice } = fakeAgent('es');
		const mount = Agent3DElement.prototype._mountSpeakLanguages;
		mount.call(agent);
		resolveVoice({});
		await new Promise((r) => setTimeout(r, 0));
		agent.getAttribute = () => 'off';
		mount.call(agent);
		expect(shadowRoot.querySelector('.speak-languages')).toBeNull();
	});
});
