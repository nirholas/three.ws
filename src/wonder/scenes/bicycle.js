// Wonder scene: how a bicycle turns your push into speed. A side view of a
// plain road bike with one front gear and one back gear: pedals and cranks
// turn the big chainring, the chain carries the pull to the small back gear,
// and the back wheel turns 36 / 16 = 2.25 times for every turn of the pedals.
// The tour covers levers, the chain, gear ratios, grip and braking friction.

const FRAME = '#4f8dff';
const STEEL = '#9aa5b1';
const TIRE = '#2b2f38';
const CHAIN = '#c9a227';

// Speeds keep the real ratio: the back wheel spins 36 / 16 = 2.25 times as
// fast as the pedals. Negative means clockwise seen from this side, so the
// bike rolls to the right.
const PEDAL_SPEED = -0.2;
const WHEEL_SPEED = PEDAL_SPEED * (36 / 16);

const CHAIN_PATH = [
	[0, 1.21, 0.15],
	[-0.8, 1.19, 0.15],
	[-1.6, 1.16, 0.15],
	[-1.73, 1.09, 0.15],
	[-1.76, 1, 0.15],
	[-1.73, 0.91, 0.15],
	[-1.6, 0.84, 0.15],
	[-0.8, 0.66, 0.15],
	[0, 0.49, 0.15],
	[0.25, 0.6, 0.15],
	[0.36, 0.85, 0.15],
	[0.25, 1.1, 0.15],
];

function wheel(side, x) {
	const tire = `${side}-tire`;
	return [
		{ id: tire, name: side === 'front' ? 'Front wheel' : 'Back wheel', group: 'Wheels', description: side === 'front' ? 'The front wheel steers. It rolls along without being pushed by the chain.' : 'The back wheel is the one the chain turns. It pushes against the ground, and the ground pushes the bike forward.', shape: { type: 'torus', axis: 'z', radius: 1, tube: 0.06 }, position: [x, 1, 0], color: TIRE, motion: [{ type: 'spin', axis: 'z', speed: WHEEL_SPEED }], explode: [side === 'front' ? 0.6 : -0.6, 0, 0], label: true },
		{ id: `${side}-rim`, name: 'Rim', group: 'Wheels', parent: tire, description: 'The metal hoop the tire sits on. The brakes squeeze it to stop.', shape: { type: 'torus', axis: 'z', radius: 0.92, tube: 0.025 }, position: [0, 0, 0], color: STEEL, label: false },
		{ id: `${side}-hub`, name: 'Hub', group: 'Wheels', parent: tire, description: 'The middle of the wheel. It spins on small steel balls called bearings, so it turns easily.', shape: { type: 'cylinder', axis: 'z', radius: 0.08, length: 0.22 }, position: [0, 0, 0], color: STEEL, label: false },
		{ id: `${side}-spokes`, name: 'Spokes', group: 'Wheels', parent: tire, description: 'Thin wires pulled tight from the hub to the rim. Pulling together, they hold up your whole weight.', shape: { type: 'box', size: [0.018, 0.88, 0.018] }, position: [0, 0.48, 0], repeat: { count: 16, axis: 'z', angle: 360 }, color: STEEL, label: false },
	];
}

export default {
	slug: 'bicycle',
	name: 'Bicycle',
	teaser: 'How do your legs make a bike go so fast?',
	color: '#2fbf9b',
	spec: {
		title: 'How a bicycle goes',
		subtitle: 'Pedals, a chain and two gears turn a small push into speed',
		summary: 'Your feet push the pedals around. The pedals turn a big gear, a chain carries the pull to a small gear on the back wheel, and the back wheel spins more than twice for every turn of your pedals.',
		view: { speed: 1 },
		parts: [
			{ id: 'down-tube', name: 'Frame', group: 'Frame', description: 'The frame holds everything together. Its tubes are hollow, which makes them light but still strong, a bit like a bird bone.', shape: { type: 'pipe', radius: 0.05, path: [[0, 0.85, 0], [1.1, 1.95, 0]] }, position: [0, 0, 0], color: FRAME, label: true },
			{ id: 'top-tube', name: 'Top tube', group: 'Frame', description: 'The tube that runs from under the seat to the handlebars.', shape: { type: 'pipe', radius: 0.045, path: [[-0.3, 2.15, 0], [1.15, 2.2, 0]] }, position: [0, 0, 0], color: FRAME, label: false },
			{ id: 'seat-tube', name: 'Seat tube', group: 'Frame', description: 'The tube that holds up the seat.', shape: { type: 'pipe', radius: 0.045, path: [[0, 0.85, 0], [-0.36, 2.32, 0]] }, position: [0, 0, 0], color: FRAME, label: false },
			{ id: 'chainstay', name: 'Back frame', group: 'Frame', description: 'Two pairs of thin tubes that hold the back wheel in place.', shape: { type: 'pipe', radius: 0.035, path: [[0, 0.85, 0.08], [-1.6, 1, 0.08], [-0.3, 2.12, 0.04]] }, position: [0, 0, 0], color: FRAME, label: false },
			{ id: 'fork', name: 'Fork', group: 'Steering', description: 'Two legs that hold the front wheel. When you turn the handlebars, the fork turns the wheel.', shape: { type: 'pipe', radius: 0.04, path: [[1.12, 2.0, 0], [1.4, 1.5, 0.05], [1.6, 1, 0.05]] }, position: [0, 0, 0], color: FRAME, label: true },
			{ id: 'handlebar', name: 'Handlebars', group: 'Steering', description: 'You hold these to steer and to balance.', shape: { type: 'pipe', radius: 0.035, path: [[1.12, 2.0, 0], [1.18, 2.5, 0], [1.08, 2.58, 0.36], [1.08, 2.58, -0.36], [1.18, 2.5, 0]] }, position: [0, 0, 0], color: STEEL, explode: [0.3, 0.4, 0], label: true },
			{ id: 'seat', name: 'Seat', group: 'Frame', description: 'Where you sit. Your legs push down from here.', shape: { type: 'box', size: [0.55, 0.1, 0.22], radius: 0.04 }, position: [-0.42, 2.42, 0], color: '#3b3f4a', explode: [0, 0.5, 0], label: true },
			...wheel('back', -1.6),
			...wheel('front', 1.6),
			{ id: 'chainring', name: 'Big front gear', group: 'Drive', description: 'The chainring: a big gear with 36 teeth, turned by the pedals.', shape: { type: 'gear', axis: 'z', teeth: 36, radius: 0.36, toothDepth: 0.04, thickness: 0.04, bore: 0.06 }, position: [0, 0.85, 0.15], color: STEEL, motion: [{ type: 'spin', axis: 'z', speed: PEDAL_SPEED }], explode: [0, 0, 0.5], label: true },
			{ id: 'crank', name: 'Cranks', group: 'Drive', parent: 'chainring', description: 'The two arms that join the pedals to the gear. They work like levers: a push at the end turns the gear with more force.', shape: { type: 'box', size: [0.05, 1.1, 0.04], radius: 0.015 }, position: [0, 0, 0.06], color: '#5c6577', label: true },
			{ id: 'pedal-right', name: 'Pedal', group: 'Drive', parent: 'chainring', description: 'Your feet push here. Each pedal goes round and round in a circle.', shape: { type: 'box', size: [0.24, 0.05, 0.14], radius: 0.02 }, position: [0, 0.55, 0.16], color: '#3b3f4a', label: true },
			{ id: 'pedal-left', name: 'Other pedal', group: 'Drive', parent: 'chainring', description: 'The other pedal is always on the opposite side, so one foot pushes while the other comes back up.', shape: { type: 'box', size: [0.24, 0.05, 0.14], radius: 0.02 }, position: [0, -0.55, -0.3], color: '#3b3f4a', label: false },
			{ id: 'chain', name: 'Chain', group: 'Drive', description: 'A loop of small metal links. It wraps around both gears and pulls the back gear round when the front gear turns.', shape: { type: 'pipe', radius: 0.022, closed: true, path: CHAIN_PATH }, position: [0, 0, 0], color: CHAIN, explode: [0, 0, 0.5], label: true },
			{ id: 'rear-cog', name: 'Small back gear', group: 'Drive', parent: 'back-tire', description: 'A small gear with 16 teeth, fixed to the back wheel. Because it is smaller than the front gear, it has to spin faster to keep up with the chain.', shape: { type: 'gear', axis: 'z', teeth: 16, radius: 0.16, toothDepth: 0.03, thickness: 0.04, bore: 0.04 }, position: [0, 0, 0.15], color: STEEL, label: true },
			{ id: 'front-brake', name: 'Front brake', group: 'Brakes', description: 'When you squeeze the lever, two rubber pads pinch the rim. Rubbing slows the wheel and turns its motion into heat.', shape: { type: 'box', size: [0.14, 0.12, 0.24], radius: 0.02 }, position: [1.52, 1.94, 0], color: '#e5484d', label: true },
			{ id: 'rear-brake', name: 'Back brake', group: 'Brakes', description: 'The back brake pinches the back rim the same way.', shape: { type: 'box', size: [0.14, 0.12, 0.24], radius: 0.02 }, position: [-1.42, 1.98, 0], color: '#e5484d', label: false },
			{ id: 'brake-cable', name: 'Brake cable', group: 'Brakes', description: 'A wire inside a tube. Squeezing the lever on the handlebars pulls the wire, and the wire closes the brake.', shape: { type: 'pipe', radius: 0.015, path: [[1.08, 2.56, 0.3], [1.3, 2.3, 0.12], [1.5, 2.02, 0]] }, position: [0, 0, 0], color: '#2b2f38', label: false },
		],
		flows: [
			{ id: 'chain-flow', name: 'The chain moving', path: CHAIN_PATH, closed: true, color: '#ffcf3f', speed: 0.25, count: 30 },
			{ id: 'push-flow', name: 'Your push going to the back wheel', path: [[0, 1.4, 0.3], [-0.8, 1.35, 0.3], [-1.6, 1.3, 0.3]], color: '#3fcf8e', speed: 0.35, count: 12 },
		],
		steps: [
			{ title: 'Meet the bicycle', body: 'A bicycle is a frame, two wheels, a seat, handlebars, and a drive: the pedals, two gears and a chain. The drive is the part that turns your legs into speed.', focus: ['down-tube', 'top-tube', 'seat-tube', 'back-tire', 'front-tire', 'seat', 'handlebar'] },
			{ title: 'Push the pedals', body: 'Your feet push the pedals around in a circle. The cranks work like levers, so a push far out at the pedal turns the big front gear with lots of force.', focus: ['pedal-right', 'pedal-left', 'crank', 'chainring'] },
			{ title: 'The chain pulls', body: 'The chain wraps around the big front gear and the small back gear. When the front gear turns, its teeth drag the chain, and the chain drags the back gear round with it.', focus: ['chain', 'chain-flow', 'chainring', 'rear-cog'] },
			{ title: 'Gears trade push for speed', body: 'The front gear has 36 teeth and the back gear has only 16. Every time the pedals go round once, the back wheel goes round 36 divided by 16, which is two and a quarter times. So each push of your legs carries you much farther.', focus: ['chainring', 'rear-cog', 'push-flow'] },
			{ title: 'Rolling forward', body: 'The back wheel pushes backwards on the ground. The ground pushes back, and that pushes the bike forward. Rubber tires grip so they do not slip.', focus: ['back-tire', 'front-tire', 'back-spokes', 'back-hub'] },
			{ title: 'Stopping', body: 'Squeeze the brake lever and a cable pulls two rubber pads onto the rim. They rub, and rubbing turns the moving into heat. Touch a rim after a long downhill and it can feel warm!', focus: ['front-brake', 'rear-brake', 'brake-cable', 'front-rim', 'back-rim'] },
		],
	},
	quiz: [
		{ question: 'What carries the push from the pedals to the back wheel?', choices: ['The seat', 'The chain', 'The handlebars'], answer: 1, hint: ['chain'], explain: 'The chain wraps around both gears and pulls the back gear round.' },
		{ question: 'The front gear has 36 teeth and the back gear has 16. When the pedals go round once, the back wheel goes round...', choices: ['Less than once', 'Exactly once', 'More than twice'], answer: 2, hint: ['chainring', 'rear-cog'], explain: '36 divided by 16 is two and a quarter, so the back wheel turns more than twice.' },
		{ question: 'How do brakes slow a bike down?', choices: ['They rub on the wheel and turn the moving into heat', 'They make the wheels lighter', 'They blow air backwards'], answer: 0, hint: ['front-brake', 'rear-brake'], explain: 'Rubber pads rub on the rim, and rubbing turns motion into heat.' },
	],
};
