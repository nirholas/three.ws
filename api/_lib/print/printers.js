// Build volumes for the printers people actually own, for the cut-to-fit and
// plate-layout steps. Printable millimetres, as each maker publishes them.
// Anything not listed is passed as bed_mm.

export const PRINTERS = Object.freeze({
	'bambu-a1-mini': { name: 'Bambu Lab A1 mini', bed: [180, 180, 180] },
	'bambu-a1': { name: 'Bambu Lab A1', bed: [256, 256, 256] },
	'bambu-p1s': { name: 'Bambu Lab P1S', bed: [256, 256, 256] },
	'bambu-x1c': { name: 'Bambu Lab X1 Carbon', bed: [256, 256, 256] },
	'prusa-mini': { name: 'Prusa MINI+', bed: [180, 180, 180] },
	'prusa-mk4s': { name: 'Prusa MK4S', bed: [250, 210, 220] },
	'prusa-xl': { name: 'Prusa XL', bed: [360, 360, 360] },
	'ender-3': { name: 'Creality Ender-3', bed: [220, 220, 250] },
	'creality-k1': { name: 'Creality K1', bed: [220, 220, 250] },
	'creality-k1-max': { name: 'Creality K1 Max', bed: [300, 300, 300] },
	'voron-2.4-350': { name: 'Voron 2.4 (350)', bed: [350, 350, 340] },
});

export const DEFAULT_PRINTER = 'bambu-a1';
