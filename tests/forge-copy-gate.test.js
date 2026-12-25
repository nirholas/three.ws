// @vitest-environment jsdom
// A model built in the browser is only on the visitor's computer. A press on a
// tool that needs it on three.ws must ask first and never reach the tool with an
// address only this tab can open (src/forge-copy-gate.js).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NEEDS_PUBLIC_COPY, createCopyGate, modelToCopy } from '../src/forge-copy-gate.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let local;
let ran;
let ask;
let gate;

beforeEach(() => {
	document.body.innerHTML = `
		<section id="root">
			<button id="forge-rig-btn"><span>Rig</span></button>
			<button id="forge-segment-btn" aria-expanded="false">Split</button>
			<a id="open-in-composer" href="/compose">Compose</a>
			<a id="download" href="#d">Download GLB</a>
		</section>`;
	local = true;
	ran = [];
	ask = vi.fn();
	const root = document.getElementById('root');
	gate = createCopyGate({ root, selector: NEEDS_PUBLIC_COPY, isLocalOnly: () => local, ask });
	for (const el of root.querySelectorAll('button, a')) {
		el.addEventListener('click', (e) => {
			if (!e.defaultPrevented) ran.push(el.id);
			e.preventDefault();
		});
	}
});

const press = (id) => document.getElementById(id).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

describe('copy gate', () => {
	it('holds a press on a tool that needs a public address and asks', () => {
		document.querySelector('#forge-rig-btn span').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		press('open-in-composer');
		expect(ran).toEqual([]);
		expect(ask).toHaveBeenCalledTimes(2);
		expect(gate.waiting.id).toBe('open-in-composer');
	});

	it('leaves Download and everything else that works in the tab alone', () => {
		press('download');
		expect(ran).toEqual(['download']);
		expect(ask).not.toHaveBeenCalled();
	});

	it('finishes the held press once, after the copy exists', () => {
		press('forge-rig-btn');
		local = false;
		expect(gate.resume()).toBe(true);
		expect(ran).toEqual(['forge-rig-btn']);
		expect(gate.resume()).toBe(false);
	});

	it('drops the held press when the visitor says not now', () => {
		press('forge-rig-btn');
		gate.forget();
		local = false;
		expect(gate.resume()).toBe(false);
		expect(ran).toEqual([]);
	});

	it('steps aside for a model that already has a public address', () => {
		local = false;
		press('forge-rig-btn');
		expect(ran).toEqual(['forge-rig-btn']);
		expect(ask).not.toHaveBeenCalled();
	});

	it('lets an open panel be closed without asking', () => {
		document.getElementById('forge-segment-btn').setAttribute('aria-expanded', 'true');
		press('forge-segment-btn');
		expect(ran).toEqual(['forge-segment-btn']);
	});

	it('names controls that exist on the page or in a result tool', () => {
		const sources = ['pages/forge.html', 'src/forge-rig.js', 'src/forge-region-edit.js', 'src/forge-conversational-refine.js', 'src/forge-optimize.js', 'src/forge-stylize.js', 'src/forge-materials.js', 'src/forge-export.js']
			.map((f) => readFileSync(path.join(ROOT, f), 'utf8'))
			.join('\n');
		for (const sel of NEEDS_PUBLIC_COPY.split(', ')) {
			// '#id', '.class' or '.class[data-flag]', the flag being set as dataset.flag.
			const [, name, flag] = sel.match(/^[#.]([\w-]+)(?:\[data-([\w-]+)\])?$/);
			expect(sources.includes(name), sel).toBe(true);
			if (flag) expect(sources.includes(`dataset.${flag.replace(/-(\w)/g, (_, c) => c.toUpperCase())}`), sel).toBe(true);
		}
	});
});

// A refine, a look or a mesh edit swaps the viewer to a file made in this tab.
// Copying the untouched build instead would drop that work without a word.
describe('the bytes that get copied', () => {
	const built = new Blob(['built']);
	const edited = new Blob(['edited in this tab']);

	it('are the build itself while nothing has been edited', async () => {
		const read = vi.fn();
		const got = await modelToCopy({ shownUrl: 'blob:a', builtUrl: 'blob:a', builtBlob: built, read });
		expect(got).toBe(built);
		expect(read).not.toHaveBeenCalled();
	});

	it('are the edited model when the viewer shows an edit', async () => {
		const read = vi.fn(async () => edited);
		const got = await modelToCopy({ shownUrl: 'blob:b', builtUrl: 'blob:a', builtBlob: built, read });
		expect(read).toHaveBeenCalledWith('blob:b');
		expect(got).toBe(edited);
	});

	it('fail rather than fall back to the unedited build when the edit cannot be read', async () => {
		const read = async () => {
			throw new TypeError('Failed to fetch');
		};
		await expect(modelToCopy({ shownUrl: 'blob:b', builtUrl: 'blob:a', builtBlob: built, read })).rejects.toThrow();
	});

	it('are the build when the viewer shows nothing or a hosted file', async () => {
		for (const shownUrl of ['', null, 'https://three.ws/x.glb']) {
			expect(await modelToCopy({ shownUrl, builtUrl: 'blob:a', builtBlob: built })).toBe(built);
		}
	});
});
