// @vitest-environment jsdom
// Comment rows on the model page (/m/:id), the comment thread for every model
// the /forged gallery and the public library link to. The server already takes
// a report (POST /api/forge-comments { action: 'report' }) and hides a comment
// once enough accounts report it, but the page offered no way to send one, and
// an author whose comment was hidden saw no sign of it. The rows must also stay
// inert: hostile text is escaped and a URL in a comment is never a link.

import { describe, it, expect } from 'vitest';
import { commentHTML } from '../src/model-lib.js';

const BASE = {
	id: '7a1d3a1e-0000-4000-8000-000000000001',
	body: 'Lovely topology on the hull.',
	author_name: 'Ada',
	author_username: 'ada',
	author_avatar: null,
	created_at: new Date(Date.now() - 60_000).toISOString(),
	is_mine: false,
};

function render(cm, opts) {
	const host = document.createElement('div');
	host.innerHTML = commentHTML({ ...BASE, ...cm }, opts);
	return host.querySelector('.mp-comment');
}

describe('model page comment rows', () => {
	it('escape hostile names and text and never turn a URL into a link', () => {
		const row = render({
			body: '<img src=x onerror=alert(1)> see https://evil.example/x and javascript:alert(2)',
			author_name: '<script>alert(3)</script>',
			author_username: 'a"><b>',
		});
		expect(row.querySelector('img[onerror], script, b')).toBeNull();
		const text = row.querySelector('.mp-comment-text');
		expect(text.textContent).toContain('<img src=x onerror=alert(1)>');
		expect(text.querySelector('a')).toBeNull();
		expect(row.querySelector('.mp-comment-author').textContent).toBe('<script>alert(3)</script>');
	});

	it('offer Report on another person\'s comment to a signed-in viewer', () => {
		const row = render({}, { signedIn: true });
		const btn = row.querySelector('button[data-report]');
		expect(btn).not.toBeNull();
		expect(btn.dataset.report).toBe(BASE.id);
		expect(btn.getAttribute('type')).toBe('button');
		expect(row.querySelector('[data-delete]')).toBeNull();
	});

	it('offer Delete, not Report, on the viewer\'s own comment', () => {
		const row = render({ is_mine: true }, { signedIn: true });
		expect(row.querySelector('[data-delete]')).not.toBeNull();
		expect(row.querySelector('[data-report]')).toBeNull();
	});

	it('offer neither to a visitor who is signed out', () => {
		const row = render({}, { signedIn: false });
		expect(row.querySelector('[data-report], [data-delete]')).toBeNull();
	});

	it('mark a comment the viewer already reported instead of offering it again', () => {
		const row = render({}, { signedIn: true, reported: true });
		expect(row.querySelector('[data-report]')).toBeNull();
		expect(row.querySelector('.mp-comment-reported').textContent).toMatch(/reported/i);
	});

	it('tell the author when reports have hidden their comment from everyone else', () => {
		const row = render({ is_mine: true, hidden: true }, { signedIn: true });
		expect(row.querySelector('.mp-comment-hidden').textContent).toMatch(/hidden from others/i);
	});
});
