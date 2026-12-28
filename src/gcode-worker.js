// Reads a G-code file off the main thread: a tall print holds a million lines.

import { LINE_KINDS, readGcode, splitInside } from './gcode-layers.js';

self.onmessage = async ({ data: file }) => {
	try {
		const read = readGcode(await file.text());
		if (!read.count || !read.box) throw new Error('This file holds no layers to show.');
		const { outside, inside } = splitInside(read);
		const kinds = LINE_KINDS.filter((_, i) => read.kinds.includes(i));
		self.postMessage({ box: read.box, layers: read.layers, kinds, outside, inside }, [outside, inside].flatMap((p) => [p.lines.buffer, p.kinds.buffer]));
	} catch (err) {
		self.postMessage({ error: String(err?.message || err) });
	}
};
