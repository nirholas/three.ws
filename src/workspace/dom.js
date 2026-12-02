// Tiny DOM builder shared by the library page and the Scene Studio Assets tab.
// Text goes in through text nodes, never innerHTML, so asset names and notes
// written by teammates cannot inject markup.

export function h(tag, attrs, ...kids) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs || {})) {
		if (v === undefined || v === null || v === false) continue;
		if (k === 'class') node.className = v;
		else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
		else node.setAttribute(k, v === true ? '' : String(v));
	}
	for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
	return node;
}

export const errText = (err) => err?.message || 'Something went wrong. Try again.';
