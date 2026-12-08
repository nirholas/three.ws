// @vitest-environment jsdom
// Forge Studio lab, Splat Viewer and Mesh -> Splats tools: the Download button
// must carry the extension and content type of the bytes it hands back. An
// uploaded PLY capture named without its extension used to save under its
// upload name, typed as a generic binary, behind a button that said ".splat".
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The WebGL renderer is the only boundary stubbed: jsdom has no GPU. Format
// sniffing uses the real splat-files sniffer through a Spark-shaped object.
vi.mock('../src/splat-stage.js', async () => {
	const { sniffSplatFileType } = await import('../src/splat-files.js');
	const SPARK = { SplatFileType: { SPLAT: 'splat', PLY: 'ply', SPZ: 'spz' } };
	return {
		SPLAT_EXTENSIONS: ['.ply', '.spz', '.splat', '.ksplat', '.sog'],
		SPLAT_EXTENSIONS_LABEL: '.ply, .spz, .splat, .ksplat, or .sog',
		loadSpark: async () => SPARK,
		detectSplatFormat: (name, bytes) => sniffSplatFileType(name, bytes),
		mountSplatScene: async () => ({ count: 2, dispose() {} }),
	};
});

const LAB_HTML = (() => {
	const page = readFileSync(resolve(__dirname, '../pages/forge-studio.html'), 'utf8');
	const start = page.indexOf('<section id="studio-lab"');
	const end = page.indexOf('</section>', start);
	return page.slice(start, end + '</section>'.length);
})();

const blobs = new Map();
let nextUrl = 0;

beforeEach(() => {
	document.body.innerHTML = LAB_HTML;
	blobs.clear();
	URL.createObjectURL = vi.fn((blob) => {
		const url = `blob:lab/${nextUrl++}`;
		blobs.set(url, blob);
		return url;
	});
	URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
	document.body.innerHTML = '';
});

const flush = () => new Promise((r) => setTimeout(r, 0));

async function waitForStatus(re) {
	for (let i = 0; i < 200; i++) {
		if (re.test(document.getElementById('lab-status').textContent)) return;
		await flush();
	}
	throw new Error(`lab status never matched ${re}: "${document.getElementById('lab-status').textContent}"`);
}

async function pickFile(input, file) {
	Object.defineProperty(input, 'files', { value: [file], configurable: true });
	input.dispatchEvent(new Event('change'));
	for (let i = 0; i < 20 && !input._fileData; i++) await flush();
}

function plyBytes() {
	const header = 'ply\nformat binary_little_endian 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nend_header\n';
	const head = new TextEncoder().encode(header);
	const out = new Uint8Array(head.length + 2 * 12);
	out.set(head);
	return out;
}

describe('Studio lab splat downloads', () => {
	it('names and types an uploaded PLY capture by its bytes, not its upload name', async () => {
		const { initLab } = await import('../src/forge-studio/lab/lab.js');
		initLab();
		document.querySelector('.lab-tool[data-tool="splat"]').click();
		await pickFile(document.getElementById('lab-field-file'), new File([plyBytes()], 'capture.bin', { type: '' }));
		document.getElementById('lab-generate').click();
		await waitForStatus(/Loaded capture\.bin/);

		const dl = document.getElementById('lab-download');
		// Same naming rule as the Splat Viewer (src/splat-files.js): an extension
		// that is not a splat container is kept, and the true one is appended.
		expect(dl.getAttribute('download')).toBe('capture.bin.ply');
		expect(dl.querySelector('.lab-dl-label').textContent).toBe('Download .ply');
		expect(blobs.get(dl.getAttribute('href')).type).toBe('application/x-ply');
	});
});
