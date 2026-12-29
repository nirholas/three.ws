// The visible credit line that follows every copy-paste snippet three.ws hands
// out, the way CodePen, Sketchfab and Spotify embed codes carry a text link. It
// names the brand and the subject, sits in the host page's normal flow, and the
// person pasting it can edit or drop it.
//
// Pure string assembly, no DOM or Node, so browser pages and server handlers
// share it.

export function escapeAttr(s) {
	return String(s)
		.replace(/&/g, '&amp;')
		.replace(/"/g, '&quot;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

// Without a subject the line reads "<text> three.ws". With one, the subject name
// comes first as its own link (to subjectHref, falling back to href), followed
// by a comma, the text and the brand link.
export function buildEmbedCredit({ href, text, subject = '', subjectHref = '' }) {
	const brand = `<a href="${escapeAttr(href)}">three.ws</a>`;
	const name = String(subject || '').trim();
	const lead = name
		? `<a href="${escapeAttr(subjectHref || href)}">${escapeAttr(name)}</a>, ${escapeAttr(text)}`
		: escapeAttr(text);
	return `<p style="margin:8px 0 0;font-size:13px;line-height:1.4">${lead} ${brand}</p>`;
}
