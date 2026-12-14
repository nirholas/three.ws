// Wonder scene: how a wind turbine makes electricity. A three-blade turbine
// with its nacelle (the box on top) opened up: the rotor, the slow main shaft,
// a gearbox that speeds the turning up, the generator where magnets spin past
// coils of wire, and the cable that carries the electricity down the tower.
// Figures in the tour are typical for a large geared turbine.

const WHITE = '#e9edf5';
const STEEL = '#9aa5b1';
const WIND = '#7cc4ff';
const POWER = '#ffcf3f';

const ROTOR_SPEED = 0.25;

export default {
	slug: 'wind-turbine',
	name: 'Wind turbine',
	teaser: 'How can wind turn on a light?',
	color: '#5cc8ff',
	spec: {
		title: 'How a wind turbine makes electricity',
		subtitle: 'Moving air spins the blades, and spinning magnets make electricity',
		summary: 'Wind pushes on the long blades and turns them. Inside the box on top, a gearbox makes the turning much faster, and a generator spins magnets past coils of wire to make electricity, which travels down the tower to our homes.',
		view: { speed: 1, section: 'z' },
		parts: [
			{ id: 'tower', name: 'Tower', group: 'Tower', description: 'A tall steel tube. Up high the wind is stronger and steadier than near the ground, so the taller the tower, the more the blades can catch.', shape: { type: 'cylinder', axis: 'y', radiusTop: 0.18, radiusBottom: 0.32, length: 6 }, position: [0, 3, 0], color: WHITE, style: 'glass', label: true },
			{ id: 'base', name: 'Foundation', group: 'Tower', description: 'A big block of concrete in the ground that stops the tower from tipping over in a storm.', shape: { type: 'cylinder', axis: 'y', radius: 0.8, length: 0.3 }, position: [0, -0.15, 0], color: '#85705f', label: false },
			{ id: 'yaw', name: 'Turning ring', group: 'Tower', description: 'A ring with motors that slowly turns the whole top of the turbine so the blades always face into the wind.', shape: { type: 'gear', axis: 'y', teeth: 48, radius: 0.32, toothDepth: 0.03, thickness: 0.08, bore: 0.2 }, position: [0, 6.04, 0], color: STEEL, label: true },
			{ id: 'nacelle', name: 'Nacelle', group: 'Nacelle', description: 'The big box on top. It holds the machines that turn spinning into electricity.', shape: { type: 'capsule', axis: 'x', radius: 0.38, length: 1.7 }, position: [-0.35, 6.45, 0], color: WHITE, style: 'glass', label: true },
			{ id: 'hub', name: 'Hub', group: 'Rotor', description: 'The rounded nose where the three blades join. The hub and blades together are called the rotor.', shape: { type: 'sphere', radius: 0.32 }, position: [0.95, 6.45, 0], color: WHITE, motion: [{ type: 'spin', axis: 'x', speed: ROTOR_SPEED }], explode: [0.8, 0, 0], label: true },
			{ id: 'blades', name: 'Blades', group: 'Rotor', parent: 'hub', description: 'Long, light blades shaped a bit like airplane wings. The wind flowing over them pushes them sideways, so they spin.', shape: { type: 'rotor', axis: 'x', blades: 3, radius: 3.2, hubRadius: 0.3, chord: 0.45, thickness: 0.05, twist: 20, pitch: 12, hubLength: 0.2 }, position: [0.05, 0, 0], color: WHITE, label: true },
			{ id: 'main-shaft', name: 'Main shaft', group: 'Nacelle', parent: 'hub', description: 'A thick steel bar turned by the rotor. It turns slowly but with a huge twisting force.', shape: { type: 'cylinder', axis: 'x', radius: 0.08, length: 0.7 }, position: [-0.55, 0, 0], color: STEEL, label: true },
			{ id: 'gearbox', name: 'Gearbox', group: 'Nacelle', description: 'Gears inside make the turning about 100 times faster. A big gear driving a small gear spins the small one quickly.', shape: { type: 'box', size: [0.5, 0.5, 0.5], radius: 0.06 }, position: [-0.25, 6.4, 0], color: '#5c6577', style: 'glass', explode: [0, 0.8, 0], label: true },
			{ id: 'big-gear', name: 'Big gear', group: 'Nacelle', description: 'Turned slowly by the main shaft.', shape: { type: 'gear', axis: 'x', teeth: 40, radius: 0.2, toothDepth: 0.025, thickness: 0.05, bore: 0.05 }, position: [-0.12, 6.4, 0], color: '#f2a93b', motion: [{ type: 'spin', axis: 'x', speed: ROTOR_SPEED }], explode: [0, 0.8, 0], label: false },
			{ id: 'small-gear', name: 'Small gear', group: 'Nacelle', description: 'Driven by the big gear. It has fewer teeth, so it spins much faster.', shape: { type: 'gear', axis: 'x', teeth: 10, radius: 0.06, toothDepth: 0.015, thickness: 0.05, bore: 0.02 }, position: [-0.38, 6.4, 0.0], color: '#f2a93b', motion: [{ type: 'spin', axis: 'x', speed: ROTOR_SPEED * 4 }], explode: [0, 0.8, 0], label: false },
			{ id: 'fast-shaft', name: 'Fast shaft', group: 'Nacelle', description: 'The fast-spinning shaft that leaves the gearbox and turns the generator.', shape: { type: 'cylinder', axis: 'x', radius: 0.035, length: 0.35 }, position: [-0.65, 6.4, 0], color: STEEL, motion: [{ type: 'spin', axis: 'x', speed: ROTOR_SPEED * 4 }], label: false },
			{ id: 'generator', name: 'Generator', group: 'Nacelle', description: 'Magnets spin past coils of copper wire. A magnet moving past a wire pushes tiny particles called electrons along the wire, and that is electricity!', shape: { type: 'cylinder', axis: 'x', radius: 0.26, length: 0.5 }, position: [-1.05, 6.4, 0], color: '#4f8dff', glow: 0.2, explode: [-0.8, 0.4, 0], label: true },
			{ id: 'magnets', name: 'Spinning magnets', group: 'Nacelle', parent: 'generator', description: 'The spinning part of the generator, covered in magnets.', shape: { type: 'gear', axis: 'x', teeth: 12, radius: 0.16, toothDepth: 0.04, thickness: 0.44, bore: 0.03 }, position: [0, 0, 0], color: '#e5484d', motion: [{ type: 'spin', axis: 'x', speed: ROTOR_SPEED * 4 }], label: false },
			{ id: 'cable', name: 'Power cable', group: 'Tower', description: 'Thick cables carry the electricity all the way down the inside of the tower.', shape: { type: 'pipe', radius: 0.03, path: [[-1.05, 6.2, 0.1], [-0.1, 6.0, 0.1], [0.05, 3.0, 0.1], [0.05, 0.2, 0.1]] }, position: [0, 0, 0], color: '#2b2f38', label: true },
			{ id: 'vane', name: 'Wind vane', group: 'Nacelle', description: 'A little weather vane and spinning cups on the roof measure which way the wind blows and how fast.', shape: { type: 'box', size: [0.25, 0.14, 0.02] }, position: [-0.95, 6.95, 0], color: STEEL, motion: [{ type: 'oscillate', axis: 'y', kind: 'rotate', amplitude: 12, frequency: 0.3 }], label: false },
		],
		effects: [
			{ id: 'spark', name: 'Electricity', type: 'electric', position: [0, 0, 0], from: [-1.05, 6.4, 0.3], to: [-1.05, 6.85, 0.3], radius: 0.05, intensity: 0.8, description: 'Electricity made in the generator.' },
		],
		flows: [
			{ id: 'wind-flow', name: 'Wind', path: [[4, 6.45, 1.2], [2.5, 6.45, 0.9], [1.2, 6.45, 0.6], [-0.5, 6.45, 0.9], [-3, 6.45, 1.2]], color: WIND, speed: 0.5, count: 40 },
			{ id: 'power-flow', name: 'Electricity going down to homes', path: [[-1.05, 6.2, 0.1], [-0.1, 6.0, 0.1], [0.05, 3.0, 0.1], [0.05, 0.2, 0.1]], color: POWER, speed: 0.45, count: 24 },
		],
		steps: [
			{ title: 'Meet the wind turbine', body: 'A wind turbine is a tall tower with three long blades on top. Behind the blades is a big box called the nacelle, full of machines.', focus: ['tower', 'blades', 'hub', 'nacelle'] },
			{ title: 'Wind pushes the blades', body: 'Moving air is called wind. The blades are shaped like airplane wings, so the wind flowing over them pushes them around in a circle.', focus: ['blades', 'wind-flow'] },
			{ title: 'Slow but strong', body: 'The giant blades turn slowly, often only about 15 times a minute. That turns the main shaft with a huge twisting force.', focus: ['hub', 'main-shaft'] },
			{ title: 'Gears go faster', body: 'In the gearbox, a big gear turns a small gear. The small gear spins much faster. In many turbines the gears make the turning about 100 times faster.', focus: ['gearbox', 'big-gear', 'small-gear', 'fast-shaft'] },
			{ title: 'Magnets make electricity', body: 'In the generator, magnets spin past coils of copper wire. Moving a magnet past a wire pushes electrons along it, and moving electrons are electricity!', focus: ['generator', 'magnets', 'spark'] },
			{ title: 'Down to our homes', body: 'Cables carry the electricity down the tower and along power lines to homes and schools. The top of the turbine turns slowly so the blades keep facing the wind.', focus: ['cable', 'power-flow', 'yaw', 'vane'] },
		],
	},
	quiz: [
		{ question: 'What makes the blades turn?', choices: ['A motor', 'The wind', 'The Sun'], answer: 1, hint: ['blades', 'wind-flow'], explain: 'Wind pushes on the wing-shaped blades and spins them.' },
		{ question: 'What does the gearbox do?', choices: ['Makes the turning faster', 'Stops the blades', 'Stores electricity'], answer: 0, hint: ['gearbox', 'big-gear', 'small-gear'], explain: 'A big gear turns a small gear, so the small one spins much faster.' },
		{ question: 'Where is the electricity made?', choices: ['In the blades', 'In the tower', 'In the generator'], answer: 2, hint: ['generator', 'magnets'], explain: 'In the generator, spinning magnets push electrons along coils of wire.' },
	],
};
