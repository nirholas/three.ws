// Wonder scene: how a rocket flies to space. A generic two-stage liquid rocket
// opened down the middle: oxygen and fuel tanks, the pump, the combustion
// chamber, the nozzle and its plume, the fins, and a satellite under the nose.
// The physics in the tour is action and reaction, why a rocket carries its own
// oxygen, and why stages drop away.

const OXY = '#7cc4ff';
const FUEL = '#f2a93b';
const SHELL = '#d9dee8';

export default {
	slug: 'rocket',
	name: 'Rocket',
	teaser: 'How do you get all the way to space?',
	color: '#4f8dff',
	spec: {
		title: 'How a rocket flies to space',
		subtitle: 'Push hot gas down, and the rocket goes up',
		summary: 'A rocket burns fuel and oxygen to make a blast of hot gas. The gas shoots down out of the bottom, and that pushes the rocket up.',
		view: { speed: 1, section: 'z' },
		parts: [
			{ id: 'stage-1', name: 'First stage', group: 'First stage', description: 'The big bottom part of the rocket. It does the hardest work, lifting everything off the ground.', shape: { type: 'tube', axis: 'y', outerRadius: 0.7, innerRadius: 0.66, length: 4.6 }, position: [0, 1.5, 0], color: SHELL, style: 'glass', label: true },
			{ id: 'oxygen-tank', name: 'Oxygen tank', group: 'First stage', description: 'Holds liquid oxygen. Oxygen turns into a liquid when it is made colder than minus 183 degrees Celsius, much colder than any freezer.', shape: { type: 'capsule', axis: 'y', radius: 0.6, length: 2.2 }, position: [0, 2.6, 0], color: OXY, label: true },
			{ id: 'fuel-tank', name: 'Fuel tank', group: 'First stage', description: 'Holds the fuel that burns with the oxygen.', shape: { type: 'capsule', axis: 'y', radius: 0.6, length: 1.5 }, position: [0, 0.65, 0], color: FUEL, label: true },
			{ id: 'oxygen-pipe', name: 'Oxygen pipe', group: 'Engine', description: 'Carries oxygen from its tank down to the engine.', shape: { type: 'pipe', radius: 0.06, path: [[0.3, 1.55, 0.25], [0.6, 1.2, 0.3], [0.62, 0.0, 0.3], [0.45, -0.85, 0.15], [0.3, -1.05, 0]] }, position: [0, 0, 0], color: OXY, explode: [0, -0.6, 0], label: false },
			{ id: 'fuel-pipe', name: 'Fuel pipe', group: 'Engine', description: 'Carries fuel from its tank down to the engine.', shape: { type: 'pipe', radius: 0.06, path: [[-0.15, -0.1, 0], [-0.35, -0.55, -0.05], [-0.38, -1.0, 0], [-0.2, -1.3, 0]] }, position: [0, 0, 0], color: FUEL, explode: [0, -0.6, 0], label: false },
			{ id: 'pump', name: 'Pump', group: 'Engine', description: 'A fast-spinning pump that pushes huge amounts of fuel and oxygen into the engine every second.', shape: { type: 'cylinder', axis: 'y', radius: 0.2, length: 0.34 }, position: [0.32, -1.1, 0], color: '#9aa5b1', explode: [0.4, -0.6, 0], label: true },
			{ id: 'pump-wheel', name: 'Pump wheel', group: 'Engine', parent: 'pump', description: 'The spinning blades inside the pump.', shape: { type: 'rotor', axis: 'y', blades: 8, radius: 0.17, hubRadius: 0.05, chord: 0.08, thickness: 0.02, pitch: 30, hubLength: 0.1 }, position: [0, 0.2, 0], color: '#5c6577', motion: [{ type: 'spin', axis: 'y', speed: 2 }], label: false },
			{ id: 'chamber', name: 'Combustion chamber', group: 'Engine', description: 'Where fuel and oxygen meet and burn. It gets hotter than the inside of a volcano.', shape: { type: 'cylinder', axis: 'y', radius: 0.28, length: 0.5 }, position: [0, -1.5, 0], color: '#ff8a3d', glow: 0.5, explode: [0, -0.8, 0], label: true },
			{ id: 'nozzle', name: 'Nozzle', group: 'Engine', description: 'The bell shape at the bottom. It squeezes the hot gas and then lets it spread out, so it shoots out super fast.', shape: { type: 'lathe', axis: 'y', profile: [[0.24, 0.05], [0.15, -0.1], [0.28, -0.45], [0.44, -0.8], [0.6, -1.15]] }, position: [0, -1.75, 0], color: '#c46c3c', explode: [0, -1.0, 0], label: true },
			{ id: 'fins', name: 'Fins', group: 'First stage', description: 'Fins help keep the rocket pointing straight while it flies through the air near the ground.', shape: { type: 'extrude', axis: 'z', points: [[0, 0], [0.5, -0.35], [0.5, -0.95], [0, -1.15]], depth: 0.05 }, position: [0.68, 0.05, 0], repeat: { count: 4, axis: 'y', angle: 360 }, color: '#5c6577', label: true },
			{ id: 'interstage', name: 'Stage joint', group: 'Second stage', description: 'The ring that holds the two stages together until it is time to separate.', shape: { type: 'tube', axis: 'y', outerRadius: 0.7, innerRadius: 0.64, length: 0.45 }, position: [0, 4.02, 0], color: '#7d8796', explode: [0, 0.8, 0], label: false },
			{ id: 'stage-2', name: 'Second stage', group: 'Second stage', description: 'The smaller top part. It keeps pushing after the first stage drops away and carries the satellite the rest of the way.', shape: { type: 'tube', axis: 'y', outerRadius: 0.7, innerRadius: 0.66, length: 1.8 }, position: [0, 5.15, 0], color: SHELL, style: 'glass', explode: [0, 1.4, 0], label: true },
			{ id: 'oxygen-tank-2', name: 'Second oxygen tank', group: 'Second stage', description: 'The second stage has its own oxygen tank.', shape: { type: 'capsule', axis: 'y', radius: 0.55, length: 0.9 }, position: [0, 5.5, 0], color: OXY, explode: [0, 1.4, 0], label: false },
			{ id: 'fuel-tank-2', name: 'Second fuel tank', group: 'Second stage', description: 'And its own fuel tank.', shape: { type: 'capsule', axis: 'y', radius: 0.55, length: 0.75 }, position: [0, 4.65, 0], color: FUEL, explode: [0, 1.4, 0], label: false },
			{ id: 'engine-2', name: 'Second engine', group: 'Second stage', description: 'A smaller engine that only starts once the rocket is high up.', shape: { type: 'lathe', axis: 'y', profile: [[0.12, 0], [0.08, -0.08], [0.18, -0.3], [0.3, -0.5]] }, position: [0, 4.2, 0], color: '#c46c3c', explode: [0, 1.0, 0], label: false },
			{ id: 'satellite', name: 'Satellite', group: 'Nose', description: 'The payload: what the rocket is carrying to space. This one is a satellite that will circle the Earth.', shape: { type: 'box', size: [0.5, 0.6, 0.5], radius: 0.04 }, position: [0, 6.55, 0], color: '#f2c14e', explode: [0, 2.0, 0], label: true },
			{ id: 'solar-panel', name: 'Folded solar panel', group: 'Nose', parent: 'satellite', description: 'Folded up for the ride. In space it opens out to turn sunlight into electricity.', shape: { type: 'box', size: [0.04, 0.55, 0.42] }, position: [0.29, 0, 0], repeat: { count: 2, axis: 'y', angle: 360 }, color: '#3b5bdb', label: false },
			{ id: 'nose-cone', name: 'Nose cone', group: 'Nose', description: 'The pointed top. It protects the satellite and helps the rocket slip through the air.', shape: { type: 'lathe', axis: 'y', profile: [[0, 1.9], [0.15, 1.8], [0.4, 1.5], [0.6, 1.1], [0.7, 0.6], [0.7, 0]] }, position: [0, 6.05, 0], color: SHELL, style: 'glass', explode: [0, 2.6, 0], label: true },
		],
		effects: [
			{ id: 'exhaust', name: 'Hot gas blast', type: 'exhaust', position: [0, -2.9, 0], axis: 'y', direction: -1, radius: 0.5, radiusEnd: 1.0, length: 3.8, intensity: 1.4, description: 'The hot gas rushing out of the nozzle. It pushes down, so the rocket goes up.' },
			{ id: 'flame', name: 'Burning fuel', type: 'flame', parent: 'chamber', position: [0, 0, 0], axis: 'y', direction: -1, radius: 0.18, radiusEnd: 0.12, length: 0.45, intensity: 1.2 },
		],
		flows: [
			{ id: 'oxygen-flow', name: 'Oxygen going to the engine', path: [[0.3, 1.6, 0.25], [0.62, 1.2, 0.3], [0.62, 0.0, 0.3], [0.45, -0.85, 0.15], [0.32, -1.1, 0], [0.05, -1.4, 0]], color: OXY, speed: 0.3, count: 24 },
			{ id: 'fuel-flow', name: 'Fuel going to the engine', path: [[-0.15, -0.1, 0], [-0.35, -0.55, -0.05], [-0.38, -1.0, 0], [-0.05, -1.4, 0]], color: FUEL, speed: 0.3, count: 16 },
			{ id: 'gas-flow', name: 'Hot gas going out', path: [[0, -1.45, 0], [0, -1.85, 0], [0, -2.5, 0], [0, -3.6, 0]], color: '#ff8a3d', speed: 0.5, count: 20 },
		],
		steps: [
			{ title: 'Meet the rocket', body: 'Most of a rocket is giant tanks full of fuel and oxygen. At the very top, under the nose cone, is the payload. That is what the rocket is carrying to space, like this satellite.', focus: ['stage-1', 'oxygen-tank', 'fuel-tank', 'nose-cone', 'satellite'] },
			{ title: 'Bring your own air', body: 'Fire needs oxygen to burn, but space has no air. So a rocket carries its own oxygen, chilled until it turns into a liquid, colder than minus 183 degrees Celsius.', focus: ['oxygen-tank', 'oxygen-tank-2'] },
			{ title: 'Pumps push', body: 'Spinning pumps push the fuel and the oxygen down pipes into the engine, very, very fast.', focus: ['pump', 'oxygen-pipe', 'fuel-pipe', 'oxygen-flow', 'fuel-flow'] },
			{ title: 'Fire inside', body: 'In the combustion chamber, the fuel and oxygen burn together. That makes a huge amount of very hot gas.', focus: ['chamber', 'flame'] },
			{ title: 'Push down, go up', body: 'The hot gas blasts out of the nozzle at the bottom. When the rocket pushes gas down, the gas pushes the rocket up! It is like letting go of a balloon full of air.', focus: ['nozzle', 'exhaust', 'gas-flow'] },
			{ title: 'Dropping weight', body: 'When the first stage runs out of fuel, it drops away so the rocket is lighter. The second stage keeps going. To circle the Earth, it has to reach about 28,000 kilometers per hour.', focus: ['interstage', 'stage-2', 'engine-2', 'oxygen-tank-2', 'fuel-tank-2'] },
		],
	},
	quiz: [
		{ question: 'Why does a rocket carry its own oxygen?', choices: ['To make it heavier', 'Fire needs oxygen, and space has no air', 'To keep the paint cool'], answer: 1, hint: ['oxygen-tank'], explain: 'Fire needs oxygen to burn, and there is no air in space.' },
		{ question: 'Which way does the hot gas shoot out when a rocket goes up?', choices: ['Down', 'Up', 'Sideways'], answer: 0, hint: ['nozzle', 'exhaust'], explain: 'The gas goes down, and that pushes the rocket up.' },
		{ question: 'Why does a rocket drop its first stage?', choices: ['To make a loud noise', 'To slow down', 'To be lighter'], answer: 2, hint: ['interstage', 'stage-2'], explain: 'An empty stage is just extra weight, so it drops away to make the rocket lighter.' },
	],
};
