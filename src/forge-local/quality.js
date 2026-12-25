// The three quality levels of /forge-local. Every level uses the same downloaded
// engine; they differ in how finely the shape is cut and how sharp the texture is.

export const QUALITY = Object.freeze({
	low: Object.freeze({ id: 'low', label: 'Low', resolution: 128, texture: 1024, hint: 'Quickest, with the smallest file. Good for games and web pages.' }),
	medium: Object.freeze({ id: 'medium', label: 'Medium', resolution: 256, texture: 1024, hint: 'Smooth shape and clear texture. Right for most photos.' }),
	high: Object.freeze({ id: 'high', label: 'High', resolution: 384, texture: 2048, hint: 'Finest shape and sharpest texture. Slower, with the largest file.' }),
});

export const DEFAULT_QUALITY = 'medium';
/** The finest level holds a few hundred MB more than the others while it builds. */
export const HIGH_MEMORY_GB = 8;
const STORAGE_KEY = 'tws:forge-local-quality';

export function resolveQuality(id) {
	return (typeof id === 'string' && Object.hasOwn(QUALITY, id) && QUALITY[id]) || QUALITY[DEFAULT_QUALITY];
}

/** Levels this device can hold. Browsers that do not report memory get all three. */
export function availableQualities(deviceMemory = globalThis.navigator?.deviceMemory) {
	return Object.keys(QUALITY).filter((id) => id !== 'high' || !deviceMemory || deviceMemory >= HIGH_MEMORY_GB);
}

/** The level picked last time, when this device still offers it. */
export function savedQuality(available) {
	let id = null;
	try {
		id = localStorage.getItem(STORAGE_KEY);
	} catch {
		// Storage blocked: start from the default.
	}
	return available.includes(id) ? id : DEFAULT_QUALITY;
}

export function saveQuality(id) {
	try {
		localStorage.setItem(STORAGE_KEY, id);
	} catch {
		// Storage blocked: the choice lasts for this visit.
	}
}
