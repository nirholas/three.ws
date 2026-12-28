// Build volumes for the printers people actually own, for the cut-to-fit and
// plate-layout steps. Printable millimetres, as OrcaSlicer's own profile for the
// printer has them, so a plate laid out here also slices.
// Anything not listed is passed as bed_mm.
//
// `slices` marks the printers workers/slicer has a profile for (its PRINTERS list,
// kept equal by tests/print-slice.test.js). Bambu Lab printers have none on
// purpose: they take jobs from Bambu Studio, where Send to printer opens the plate.

const printer = (name, bed) => Object.freeze({ name, bed: Object.freeze(bed), slices: true });
const bambu = (name, bed) => Object.freeze({ name, bed: Object.freeze(bed), slices: false });

export const PRINTERS = Object.freeze({
	'bambu-a1-mini': bambu('Bambu Lab A1 mini', [180, 180, 180]),
	'bambu-a1': bambu('Bambu Lab A1', [256, 256, 256]),
	'bambu-p1s': bambu('Bambu Lab P1S', [256, 256, 250]),
	'bambu-x1c': bambu('Bambu Lab X1 Carbon', [256, 256, 250]),
	'ender-3': printer('Creality Ender-3', [220, 220, 250]),
	'ender-3-v2': printer('Creality Ender-3 V2', [220, 220, 250]),
	'ender-3-s1': printer('Creality Ender-3 S1', [220, 220, 270]),
	'ender-3-v3-se': printer('Creality Ender-3 V3 SE', [220, 220, 250]),
	'ender-3-v3-ke': printer('Creality Ender-3 V3 KE', [220, 220, 245]),
	'creality-k1': printer('Creality K1', [220, 220, 250]),
	'creality-k1c': printer('Creality K1C', [220, 220, 250]),
	'creality-k1-max': printer('Creality K1 Max', [300, 300, 300]),
	'elegoo-neptune-4': printer('Elegoo Neptune 4', [230, 230, 265]),
	'elegoo-neptune-4-pro': printer('Elegoo Neptune 4 Pro', [230, 230, 265]),
	'elegoo-neptune-4-plus': printer('Elegoo Neptune 4 Plus', [325, 325, 385]),
	'elegoo-neptune-4-max': printer('Elegoo Neptune 4 Max', [426, 426, 480]),
	// 256 wide, but the front right corner (10 x 20 mm) is out of bounds, and a plate
	// is centred: 10 mm less keeps every plate clear of it.
	'elegoo-centauri-carbon': printer('Elegoo Centauri Carbon', [246, 256, 256]),
	'prusa-mini': printer('Prusa MINI+', [180, 180, 180]),
	'prusa-mk3s': printer('Prusa MK3S+', [250, 210, 210]),
	'prusa-mk4s': printer('Prusa MK4S', [250, 210, 220]),
	'prusa-core-one': printer('Prusa CORE One', [250, 220, 270]),
	'prusa-xl': printer('Prusa XL', [360, 360, 360]),
	'qidi-q1-pro': printer('Qidi Q1 Pro', [245, 245, 240]),
	'sovol-sv06': printer('Sovol SV06', [220, 220, 250]),
	'sovol-sv08': printer('Sovol SV08', [350, 350, 345]),
	'voron-2.4-250': printer('Voron 2.4 (250)', [250, 250, 225]),
	'voron-2.4-300': printer('Voron 2.4 (300)', [300, 300, 275]),
	'voron-2.4-350': printer('Voron 2.4 (350)', [350, 350, 325]),
	'voron-trident-300': printer('Voron Trident (300)', [300, 300, 250]),
});

export const DEFAULT_PRINTER = 'bambu-a1';
