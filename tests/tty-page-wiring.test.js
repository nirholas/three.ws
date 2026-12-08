// The /tty page offers three ways to make a model (a prompt, a photo, a video)
// and imports the tty-3d make client straight from the package source. The
// browser bundle must not pull in the Node-only helpers (find-media reads the
// filesystem, video-frame shells out to ffmpeg). This lives in the root suite
// because it checks monorepo files, not the published package.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('tty page wiring', () => {
	it('offers a prompt, a photo, and a video on the page', () => {
		const html = readFileSync(new URL('../pages/tty.html', import.meta.url), 'utf8');
		expect(html).toContain('id="make-prompt"');
		expect(html).toContain('id="make-photo"');
		expect(html).toContain('id="make-video"');
		expect(html).toContain('id="make-status"');
		const page = readFileSync(new URL('../src/tty-page.js', import.meta.url), 'utf8');
		expect(page).toContain("from '../packages/tty-3d/src/make.js'");
		expect(page).not.toContain('find-media');
		expect(page).not.toContain('video-frame');
	});
});
