// Words the on-device page shows. Kept apart from the DOM so tests can hold
// every support reason and error code to having a sentence.

const FORGE = 'Forge builds models on our servers and works on any device.';

export const SUPPORT_COPY = Object.freeze({
	browser: { title: 'This browser cannot run it', text: `Open this page in a current version of Chrome or Edge. ${FORGE}` },
	webgpu: { title: 'This browser cannot reach your graphics card', text: `Open this page in a current version of Chrome or Edge on a laptop or desktop. ${FORGE}` },
	gpu: { title: 'No usable graphics card was found', text: `Building here needs one. If your computer has a graphics card, check that hardware acceleration is on in the browser settings. ${FORGE}` },
	gpu_small: { title: 'Your graphics card is too small for this', text: `The 3D engine does not fit on it. ${FORGE}` },
	memory: { title: 'This device does not have enough memory', text: `The 3D engine needs at least 4 GB. ${FORGE}` },
	phone: { title: 'This needs a laptop or desktop', text: `The 3D engine is too large for a phone or tablet browser. ${FORGE}` },
});

const ERROR_COPY = Object.freeze({
	model_download: { title: 'The download stopped', text: 'What you already have is saved. Check your connection and try again to continue from there.' },
	model_checksum: { title: 'The download was damaged', text: 'It has been removed. Try again to download a fresh copy.' },
	empty_surface: { title: 'No clear object came out of this photo', text: 'Use a photo with one object, whole in the frame, on a plain background.', photo: true },
	no_subject: { title: 'No object was found in this photo', text: 'Use a photo with one object, whole in the frame, on a plain background.', photo: true },
	photo_failed: { title: 'This photo could not be read', text: 'Try another photo, or save it as JPG or PNG first.', photo: true },
	prep_timeout: { title: 'Cutting out the object took too long', text: 'Your computer may be busy. Close other heavy tabs or apps, then choose the photo again.', photo: true },
	worker_crashed: { title: 'The 3D engine stopped', text: 'Your computer may have run out of memory. Close other tabs and try again.' },
	run_failed: { title: 'Your graphics card could not finish the model', text: 'Close other heavy tabs or apps and try again.' },
});

// Failures that a lighter build can avoid.
const TOO_HEAVY = new Set(['worker_crashed', 'run_failed']);

export function errorCopy(code, quality = 'low') {
	const id = Object.hasOwn(ERROR_COPY, code ?? '') ? code : 'run_failed';
	const copy = ERROR_COPY[id];
	if (quality === 'low' || !TOO_HEAVY.has(id)) return copy;
	return { ...copy, text: `${copy.text} A lower quality needs less.` };
}

export const megabytes = (bytes) => `${Math.round(bytes / 1e6)} MB`;

/** What building will cost the visitor, given what is already on the device. */
export function downloadNotice(saved, total) {
	if (saved >= total) return 'The 3D engine is already on this computer, so nothing needs to download.';
	const left = megabytes(total - saved);
	if (saved > 0) return `The rest of the 3D engine (${left}) downloads first. It is kept in this browser for next time.`;
	return `The first build downloads the 3D engine once (${left}). It is kept in this browser, and you can remove it any time.`;
}

/** The progress panel for one worker message: { text, value: 0..1 | null, sub }. */
export function progressView({ stage, loaded = 0, total = 0, network }) {
	if (stage === 'download') {
		return {
			text: network ? 'Downloading the 3D engine' : 'Opening the 3D engine',
			value: total ? loaded / total : null,
			sub: `${megabytes(loaded)} of ${megabytes(total)}`,
		};
	}
	if (stage === 'start') return { text: 'Starting the 3D engine on your graphics card', value: null, sub: '' };
	if (stage === 'shape') return { text: 'Working out the shape', value: null, sub: '' };
	const value = total ? loaded / total : null;
	if (stage === 'paint') return { text: 'Painting the texture', value, sub: '' };
	return { text: 'Building the surface', value, sub: '' };
}
