/** Which lines of a Markdown file are indented code. */

const LIST_ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/;

/** Width of the white space `text` starts with. A tab reaches to the next multiple of four. */
const indentOf = (text) => {
	let width = 0;
	for (const char of text) {
		if (char === ' ') width += 1;
		else if (char === '\t') width += 4 - (width % 4);
		else break;
	}
	return width;
};

/**
 * One boolean per line. Four spaces only mean code after a blank line, and in a
 * list they count from the text of the item. Nested items and HTML that is
 * merely indented are not code.
 * @param {string[]} lines
 * @returns {boolean[]}
 */
export function indentedCode(lines) {
	/** Columns where the text of the open list items starts, outermost first. */
	const items = [];
	let afterBlank = true;
	let inCode = false;
	return lines.map((line) => {
		if (!line.trim()) {
			afterBlank = true;
			return false;
		}
		const indent = indentOf(line);
		const marker = line.match(LIST_ITEM);
		if (afterBlank || marker) while (items.length && indent < items.at(-1)) items.pop();
		inCode = (afterBlank || inCode) && indent - (items.at(-1) ?? 0) >= 4;
		if (marker && !inCode) items.push(indent + marker[0].trimStart().length);
		afterBlank = false;
		return inCode;
	});
}
