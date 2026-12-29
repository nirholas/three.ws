/** A name for files and nodes: letters, digits and underscores, at most 48. */
export function safeName(name) {
	return (
		String(name || 'plant')
			.slice(0, 200)
			.normalize('NFKD')
			.replace(/[^A-Za-z0-9]+/g, '_')
			.replace(/^_+|_+$/g, '')
			.slice(0, 48) || 'plant'
	);
}
