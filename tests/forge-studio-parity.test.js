// /forge (src/forge.js) and /forge-studio (src/forge-studio/forge.js) are two
// composers over the same API. tests/forge-studio-drift.test.js keeps their
// copied modules from drifting; this file pins the promises both pages make
// to a visitor, each one a fix that once reached only /forge:
//
//   - The sign-in prompt says "you come straight back here with your prompt and
//     settings kept". Studio said it and kept nothing.
//   - A generation is recorded before its POST and picked back up after a
//     reload, a closed tab or a dropped connection. Studio forgot the job on
//     reload: it kept running on the server and the page showed an empty
//     composer.
//   - When the page's own polling budget runs out, the job is still running on
//     the server. Studio called that a failed generation.
//   - The wallet module (and the Solana SDK behind it) loads after first paint,
//     not on the first load.
//   - In cinema mode on a touch screen, the exit is always visible.
//
// The behavior of each shared module is tested in its own suite
// (forge-sign-in-return, forge-inflight, forge-wallet-lazy); this file proves
// both pages are wired to it, so a third copy of the old behavior cannot come
// back unnoticed.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p) => readFileSync(resolve(process.cwd(), p), 'utf8');

const COMPOSERS = {
	'/forge': { js: 'src/forge.js', html: 'pages/forge.html' },
	'/forge-studio': { js: 'src/forge-studio/forge.js', html: 'pages/forge-studio.html' },
};

for (const [page, files] of Object.entries(COMPOSERS)) {
	const code = read(files.js);
	const html = read(files.html);

	describe(`${page} keeps the promises both Forge pages make`, () => {
		it('keeps the prompt and settings across the sign-in round trip it promises', () => {
			expect(code).toContain('renderCreateSignIn(');
			expect(code).toMatch(/installSignInDraftCapture\(/);
			expect(code).toMatch(/takeSignInDraft\(/);
			expect(code).toMatch(/restoredDraftNote\(/);
		});

		it('records a generation before its POST and resumes it on the next load', () => {
			expect(code).toMatch(/createInflightStore\(/);
			expect(code).toMatch(/\.beginSubmit\(/);
			expect(code).toMatch(/postGenerationOnce\(/);
			// Defined, and called on load, so every visit looks for a job to pick
			// back up.
			expect(code).toMatch(/async function resumeInflight\(/);
			expect(code).toMatch(/^\s+resumeInflight\(\);$/m);
			// A cancel or a finished job forgets the record.
			expect(code).toMatch(/clearInflight\(\)/);
		});

		it('calls a spent polling budget "still being made", never a failure', () => {
			expect(code).toMatch(/stillBeingMadeError\(/);
			expect(code).not.toMatch(/Generation timed out/);
		});

		it('loads the wallet module after first paint, not on the first load', () => {
			expect(code).not.toMatch(/^import[^;]*from '\.{1,2}\/wallet\.js'/m);
			expect(code).toMatch(/startForgeWallet\(/);
		});

		it('shows the cinema exit on a touch screen, where there is no hover', () => {
			const touch = html.match(/@media \(hover: none\) \{[\s\S]*?\n\t{3}\}/g) || [];
			expect(touch.some((block) => block.includes('.result.is-cinema #cinema'))).toBe(true);
		});
	});
}

describe('each page resumes only the generations it started', () => {
	it('Studio keeps its record under its own key', () => {
		expect(read('src/forge-studio/forge.js')).toMatch(/createInflightStore\(\{[^}]*key: STUDIO_INFLIGHT_KEY/);
		expect(read('src/forge.js')).not.toMatch(/STUDIO_INFLIGHT_KEY/);
	});
});
