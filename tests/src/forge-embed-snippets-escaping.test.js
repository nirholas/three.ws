// Order 143 (forge-hardening-43): every embed snippet the Forge hands out must
// survive whatever the prompt said. The title is the user's prompt, so it can
// hold quotes, newlines, a trailing backslash, markup and emoji.
//
// Measured on 2026-12-07 before the fix:
//   - the 120-unit title cut used String.slice, so an emoji at the boundary was
//     split and URLSearchParams wrote its half as %EF%BF%BD (a U+FFFD box);
//   - the page-agent and walk snippets HTML-escaped the title into single-quoted
//     JavaScript literals, so an apostrophe came out as a literal "&#39;" in the
//     spoken line, and a newline or trailing backslash in the prompt made the
//     pasted <script> a SyntaxError;
//   - the page-agent line used an em-dash;
//   - there was no way to ask for a transparent or light background;
//   - the <agent-3d> snippet loaded https://three.ws/agent-3d/0/agent-3d.js,
//     a channel that has never existed (the release is 1.x), which answers
//     404, so the pasted element never upgraded and showed nothing.

import { existsSync, readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
	buildIframeSnippet,
	buildWebComponentSnippet,
	buildAgentThreeDSnippet,
	buildPageAgentSnippet,
	buildWalkCompanionSnippet,
	embedPageUrl,
} from '../../src/forge-embed-snippets.js';

const GLB = 'https://three.ws/cdn/forge/abc/model.glb';
// Built from code points so no editor or formatter turns them into the glyphs.
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const HOSTILE = `It's a "fox"\nwith </script><script>alert(1)</script> & a slash \\`;

function titleParam(url) {
	return new URL(url).searchParams.get('title');
}

// The module body of a script snippet, with the bare-specifier import removed
// (that resolves only through a bundler), compiled as an async function body.
// Compiling is the whole check: a broken literal throws SyntaxError here.
function compileModuleBody(snippet) {
	const m = snippet.match(/<script type="module">\n([\s\S]*?)<\/script>/);
	expect(m, 'snippet has one inline module script').toBeTruthy();
	const body = m[1].replace(/^\s*import .*;$/m, '');
	return new Function(`return (async () => {${body}\n})`);
}

describe('title truncation', () => {
	it('never splits an emoji at the 120-unit boundary', () => {
		const title = `${'x'.repeat(119)}🦊 and more`;
		const t = titleParam(embedPageUrl(GLB, title));
		expect(t).not.toContain('�');
		expect(t).not.toMatch(LONE);
		expect(t).toBe('x'.repeat(119));
	});
});

describe('script snippets keep the prompt as data', () => {
	it('page-agent compiles with a hostile title and speaks it verbatim', () => {
		const snip = buildPageAgentSnippet(GLB, HOSTILE);
		expect(() => compileModuleBody(snip)).not.toThrow();
		expect(snip).not.toContain('&#39;');
		// Only the snippet's own closing tag; the title cannot close the script.
		expect(snip.match(/<\/script/gi)).toHaveLength(1);
		const lit = snip.match(/narrator\.speak\(("(?:[^"\\]|\\.)*")\)/);
		expect(lit).toBeTruthy();
		expect(JSON.parse(lit[1])).toBe(`Hi, I'm ${HOSTILE}, forged on three.ws.`);
	});

	it('walk compiles with a hostile title and names the avatar verbatim', () => {
		const snip = buildWalkCompanionSnippet(GLB, HOSTILE);
		expect(() => compileModuleBody(snip)).not.toThrow();
		expect(snip).not.toContain('&#39;');
		expect(snip.match(/<\/script/gi)).toHaveLength(1);
		const lit = snip.match(/name: ("(?:[^"\\]|\\.)*")/);
		expect(lit).toBeTruthy();
		expect(JSON.parse(lit[1])).toBe(HOSTILE);
	});

	it('writes no em-dash or en-dash into any snippet', () => {
		for (const s of [
			buildPageAgentSnippet(GLB, 'Robot'),
			buildPageAgentSnippet(GLB, ''),
			buildWalkCompanionSnippet(GLB, 'Robot'),
			buildIframeSnippet(GLB, 'Robot'),
			buildWebComponentSnippet(GLB, 'Robot'),
			buildAgentThreeDSnippet(GLB, 'Robot'),
		]) {
			expect(s).not.toMatch(DASHES);
		}
	});
});

describe('markup snippets escape the prompt', () => {
	it('escapes the title in every attribute and the credit line', () => {
		for (const s of [
			buildIframeSnippet(GLB, HOSTILE),
			buildWebComponentSnippet(GLB, HOSTILE),
			buildAgentThreeDSnippet(GLB, HOSTILE),
		]) {
			expect(s).not.toContain('<script>alert(1)');
			expect(s).not.toMatch(/="[^"]*"fox"/);
			expect(s).not.toMatch(LONE);
		}
	});
});

describe('background option', () => {
	it('defaults to the dark stage the snippets always shipped', () => {
		expect(buildIframeSnippet(GLB, 'Robot', 'wide')).not.toContain('bg=');
		expect(buildWebComponentSnippet(GLB, 'Robot', 'wide')).toContain('background:#0b0b0b');
	});

	it('asks the iframe viewer for a transparent or light stage', () => {
		const t = buildIframeSnippet(GLB, 'Robot', 'wide', { bg: 'transparent' });
		const src = t.match(/src="([^"]+)"/)[1].replace(/&amp;/g, '&');
		expect(new URL(src).searchParams.get('bg')).toBe('transparent');
		// A transparent iframe also needs no colour of its own.
		expect(t).toContain('background:transparent');
		const l = buildIframeSnippet(GLB, 'Robot', 'wide', { bg: 'light' });
		expect(new URL(l.match(/src="([^"]+)"/)[1].replace(/&amp;/g, '&')).searchParams.get('bg')).toBe('light');
	});

	it('paints model-viewer and agent-3d with the chosen background', () => {
		expect(buildWebComponentSnippet(GLB, 'Robot', 'wide', { bg: 'transparent' })).toContain('background:transparent');
		expect(buildWebComponentSnippet(GLB, 'Robot', 'wide', { bg: 'light' })).toContain('background:#f4f4f5');
		expect(buildAgentThreeDSnippet(GLB, 'Robot', 'wide', { bg: 'light' })).toContain('background="#f4f4f5"');
		expect(buildAgentThreeDSnippet(GLB, 'Robot', 'wide', { bg: 'transparent' })).toContain('background="transparent"');
	});

	it('ignores an unknown background value instead of writing it into the snippet', () => {
		const s = buildIframeSnippet(GLB, 'Robot', 'wide', { bg: '"><script>' });
		expect(s).not.toContain('bg=');
		expect(s).not.toContain('<script>');
	});
});

describe('<agent-3d> snippet', () => {
	it('loads the major channel that is actually published', () => {
		// The root package.json version is the agent-3d release (scripts/check-dist.mjs
		// fails a build whose versions.json "latest" disagrees with it).
		const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
		const major = version.split('.')[0];
		const src = buildAgentThreeDSnippet(GLB, 'Robot').match(/<script type="module" src="([^"]+)"/)[1];
		expect(src).toBe(`https://three.ws/agent-3d/${major}/agent-3d.js`);
	});
});

describe('<model-viewer> snippet', () => {
	it('lights the model with an environment image another site is allowed to read', () => {
		// model-viewer fetches environment-image with CORS from the host page's
		// origin. /environments/gallery/env.hdr answers with no
		// Access-Control-Allow-Origin, so on any site but three.ws the fetch is
		// blocked and the model renders unlit. The path must hit a vercel.json
		// route (read by server/index.mjs) that sends the header.
		const env = buildWebComponentSnippet(GLB, 'Robot').match(/environment-image="([^"]+)"/)[1];
		const { pathname } = new URL(env);
		const { routes } = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));
		const cors = routes.some(
			(r) => r.src && r.headers && r.headers['access-control-allow-origin'] === '*' && new RegExp(`^${r.src}$`).test(pathname),
		);
		expect(cors, `${pathname} is served with access-control-allow-origin: *`).toBe(true);
		expect(existsSync(new URL(`../../public${pathname}`, import.meta.url)), `public${pathname} exists`).toBe(true);
	});
});
