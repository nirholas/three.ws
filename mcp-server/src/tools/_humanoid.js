// Humanoid prompt classifier — the money-safety gate for auto-rigging.
//
// `forge_avatar` bundles a paid generation with a paid rig pass. Rigging (and
// the three.ws canonical animation library) assumes a HUMANOID skeleton: a
// biped with a head, spine, two arms and two legs. Running the humanoid rigger
// on furniture, a vehicle, or a quadruped wastes the paid rig op and produces a
// useless skeleton. This classifier inspects a generation prompt and decides
// whether auto-rigging will actually deliver an animation-ready avatar.
//
// It is intentionally dependency-free and synchronous: a keyword/heuristic
// classifier, not an LLM call. The gate only HARD-BLOCKS on a confident
// non-humanoid verdict (clear objects + quadrupeds), so a borderline character
// prompt is never wrongly refused — the caller opted into an avatar tool, and
// ambiguity resolves in favour of proceeding.
//
// Mirrors the intent of AnimationManager.supportsCanonicalClips() (which gates
// the same humanoid assumption at playback time) at the generation boundary.

// Tokens that strongly imply a humanoid/biped character. Matched as whole words
// so "manifold" doesn't trip on "man" and "carapace" doesn't trip on "car".
const HUMANOID_TERMS = [
	// People
	'human',
	'person',
	'man',
	'woman',
	'men',
	'women',
	'boy',
	'girl',
	'guy',
	'lady',
	'male',
	'female',
	'child',
	'kid',
	'baby',
	'adult',
	'teenager',
	'teen',
	'figure',
	'body',
	'fullbody',
	'full-body',
	'humanoid',
	'biped',
	'bipedal',
	'portrait',
	'bust',
	// Avatar / character vocabulary
	'avatar',
	'character',
	'protagonist',
	'hero',
	'heroine',
	'villain',
	'npc',
	'mascot',
	'figurine',
	'action figure',
	// Archetypes / classes (all bipedal humanoids)
	'knight',
	'warrior',
	'soldier',
	'fighter',
	'samurai',
	'ninja',
	'assassin',
	'rogue',
	'wizard',
	'mage',
	'sorcerer',
	'witch',
	'warlock',
	'priest',
	'paladin',
	'archer',
	'ranger',
	'barbarian',
	'viking',
	'gladiator',
	'pirate',
	'cowboy',
	'astronaut',
	'cosmonaut',
	'spaceman',
	'pilot',
	'nurse',
	'doctor',
	'chef',
	'farmer',
	'miner',
	'sailor',
	'guard',
	'king',
	'queen',
	'prince',
	'princess',
	'emperor',
	'empress',
	'knightess',
	'monk',
	'ronin',
	'mercenary',
	'bandit',
	'detective',
	'spy',
	'agent',
	'scientist',
	'engineer',
	'explorer',
	'adventurer',
	'dancer',
	'athlete',
	'boxer',
	'wrestler',
	'superhero',
	'superheroine',
	// Fantasy / sci-fi humanoid species (biped-shaped)
	'elf',
	'dwarf',
	'orc',
	'goblin',
	'troll',
	'ogre',
	'gnome',
	'halfling',
	'fairy',
	'angel',
	'demon',
	'devil',
	'vampire',
	'werewolf',
	'zombie',
	'skeleton',
	'ghost',
	'ghoul',
	'mummy',
	'cyborg',
	'android',
	'humanoid robot',
	'mech pilot',
	'alien',
	'titan',
	'giant',
	'golem',
	'wraith',
	'lich',
	// Style words that, in practice, describe humanoid characters
	'anime girl',
	'anime boy',
	'anime character',
	'chibi',
	'waifu',
	'vtuber',
	'vroid',
	'cartoon character',
];

// Tokens that name a thing with no body to move: furniture, vehicles, props,
// places and food. Split from the animals below so the rig preflight
// (classifyRigSubject) can refuse an object outright while still sending a
// creature to the non-human rigger. NON_HUMANOID_TERMS is the two lists
// joined, so classifyHumanoidPrompt reads exactly what it always read.
const OBJECT_TERMS = [
	// Furniture / household objects
	'chair',
	'armchair',
	'sofa',
	'couch',
	'stool',
	'bench',
	'table',
	'desk',
	'shelf',
	'cabinet',
	'wardrobe',
	'dresser',
	'bed',
	'lamp',
	'chandelier',
	'mirror',
	'vase',
	'teapot',
	'kettle',
	'mug',
	'cup',
	'bottle',
	'jar',
	'bowl',
	'plate',
	'cutlery',
	'pan',
	'pot',
	'clock',
	'rug',
	'curtain',
	// Vehicles / machines
	'car',
	'truck',
	'van',
	'bus',
	'motorcycle',
	'bicycle',
	'bike',
	'scooter',
	'tank',
	'plane',
	'airplane',
	'aircraft',
	'jet',
	// Disambiguate "fighter jet" / "jet fighter": "fighter" is a humanoid class
	// word (boxer/warrior), but paired with jet the subject is the aircraft. The
	// multi-word hits outweigh the lone "fighter" so the gate never rigs a jet.
	'fighter jet',
	'jet fighter',
	'helicopter',
	'drone',
	'boat',
	'ship',
	'submarine',
	'rocket',
	'spaceship',
	'spacecraft',
	'train',
	'tractor',
	'engine',
	'turbine',
	'manifold',
	'gearbox',
	'machine',
	'machinery',
	'appliance',
	// Tools / weapons / gear (props, not characters)
	'sword',
	'blade',
	'dagger',
	'knife',
	'axe',
	'hammer',
	'mace',
	'spear',
	'lance',
	'shield',
	'bow',
	'crossbow',
	'gun',
	'rifle',
	'pistol',
	'cannon',
	'wrench',
	'screwdriver',
	'helmet',
	'gauntlet',
	'boot',
	'glove',
	'backpack',
	'amulet',
	'ring',
	'crown',
	'staff',
	'wand',
	'torch',
	'lantern',
	'chest',
	'barrel',
	'crate',
	// Buildings / environment / nature
	'building',
	'house',
	'cabin',
	'hut',
	'cottage',
	'castle',
	'tower',
	'bridge',
	'tree',
	'plant',
	'flower',
	'bush',
	'rock',
	'stone',
	'boulder',
	'mountain',
	'island',
	'terrain',
	'landscape',
	'planet',
	'asteroid',
	'crystal',
	'gem',
	'gemstone',
	'coin',
	// Food
	'apple',
	'banana',
	'orange',
	'fruit',
	'burger',
	'pizza',
	'cake',
	'donut',
	'bread',
	'sandwich',
	'sushi',
	'cookie',
	'food',
	// Added for the rig preflight: common Forge props that name no body.
	'katana',
	'saber',
	'sabre',
	'scimitar',
	'sheath',
	'guitar',
	'violin',
	'piano',
	'skateboard',
	'surfboard',
	'lamppost',
	'streetlight',
	'go-kart',
	'moped',
	'snowmobile',
];

// Animals and other non-biped bodies. They can move, just not on a humanoid
// skeleton, so the rig preflight routes them to the non-human rigger.
const CREATURE_TERMS = [
	'horse',
	'pony',
	'donkey',
	'cow',
	'bull',
	'pig',
	'sheep',
	'goat',
	'deer',
	'dog',
	'puppy',
	'cat',
	'kitten',
	'lion',
	'tiger',
	'leopard',
	'cheetah',
	'wolf',
	'fox',
	'bear',
	'elephant',
	'rhino',
	'hippo',
	'giraffe',
	'zebra',
	'camel',
	'kangaroo',
	'rabbit',
	'mouse',
	'rat',
	'squirrel',
	'lizard',
	'crocodile',
	'alligator',
	'turtle',
	'snake',
	'frog',
	'fish',
	'shark',
	'whale',
	'dolphin',
	'octopus',
	'crab',
	'lobster',
	'shrimp',
	'spider',
	'scorpion',
	'ant',
	'bee',
	'butterfly',
	'beetle',
	'bird',
	'eagle',
	'owl',
	'duck',
	'chicken',
	'penguin',
	'dragon',
	'dinosaur',
	'serpent',
	'hydra',
	'griffin',
	'phoenix',
	// Added for the rig preflight.
	'hound',
	'quadruped',
	'beast',
	'unicorn',
	'pegasus',
	'wyvern',
	'raptor',
	'insect',
	'horseback',
];

// Tokens that strongly imply a NON-humanoid subject. A confident hit here is
// what blocks the paid rig.
const NON_HUMANOID_TERMS = [...OBJECT_TERMS, ...CREATURE_TERMS];

// Word-boundary match for a single term against the already-lowercased prompt.
// Multi-word terms (e.g. "anime girl") match as a substring on boundaries.
function hasTerm(text, term) {
	if (term.includes(' ') || term.includes('-')) {
		return text.includes(term);
	}
	const re = new RegExp(`\\b${term}\\b`);
	return re.test(text);
}

// "two chairs", "boots", "a pack of wolves": the plural of a single-word term.
// Only the rig preflight reads plurals; classifyHumanoidPrompt keeps its exact
// matching so its verdicts do not move.
function hasPlural(text, term) {
	if (term.includes(' ') || term.includes('-')) return false;
	const forms = [`${term}s`, `${term}es`];
	if (term.endsWith('f')) forms.push(`${term.slice(0, -1)}ves`);
	if (term.endsWith('y')) forms.push(`${term.slice(0, -1)}ies`);
	return forms.some((f) => new RegExp(`\\b${f}\\b`).test(text));
}

function countMatches(text, terms, { plural = false } = {}) {
	let n = 0;
	const hits = [];
	for (const term of terms) {
		if (hasTerm(text, term) || (plural && hasPlural(text, term))) {
			n += 1;
			hits.push(term);
		}
	}
	return { n, hits };
}

/**
 * Classify whether a generation prompt describes a riggable humanoid character.
 *
 * @param {string} prompt
 * @returns {{ humanoid: boolean, confidence: 'high'|'medium'|'low', reason: string, signals: { humanoid: string[], nonHumanoid: string[] } }}
 *   `humanoid:false` is the only verdict `forge_avatar` blocks on. A `low`
 *   confidence `humanoid:true` is the ambiguous default — proceed, because the
 *   caller opted into an avatar tool.
 */
export function classifyHumanoidPrompt(prompt) {
	const text = String(prompt || '')
		.toLowerCase()
		.trim();

	if (text.length < 3) {
		return {
			humanoid: false,
			confidence: 'low',
			reason: 'prompt is empty or too short to describe a character',
			signals: { humanoid: [], nonHumanoid: [] },
		};
	}

	// Pure punctuation/digits ("!!!", "12345") name no subject at all, so the
	// "proceed on ambiguity" default below must not apply — there is nothing to rig.
	if (!/[a-z]/.test(text)) {
		return {
			humanoid: false,
			confidence: 'low',
			reason: 'prompt has no descriptive words to identify a character',
			signals: { humanoid: [], nonHumanoid: [] },
		};
	}

	const pos = countMatches(text, HUMANOID_TERMS);
	const neg = countMatches(text, NON_HUMANOID_TERMS);
	const signals = { humanoid: pos.hits, nonHumanoid: neg.hits };

	// Both kinds of signal present — e.g. "a knight holding a sword". The subject
	// (humanoid) wins over the held prop (non-humanoid) when humanoid signals are
	// at least as strong.
	if (pos.n > 0 && neg.n > 0) {
		if (pos.n >= neg.n) {
			return {
				humanoid: true,
				confidence: 'medium',
				reason: `humanoid subject (${pos.hits.join(', ')}) with incidental props (${neg.hits.join(', ')})`,
				signals,
			};
		}
		return {
			humanoid: false,
			confidence: 'medium',
			reason: `dominant non-humanoid subject (${neg.hits.join(', ')})`,
			signals,
		};
	}

	if (pos.n > 0) {
		return {
			humanoid: true,
			confidence: 'high',
			reason: `humanoid character signals: ${pos.hits.join(', ')}`,
			signals,
		};
	}

	if (neg.n > 0) {
		return {
			humanoid: false,
			confidence: 'high',
			reason: `non-humanoid subject: ${neg.hits.join(', ')}`,
			signals,
		};
	}

	// No signal either way. The caller invoked an avatar tool, so default to
	// proceeding — but flag it low-confidence so the result can say so honestly.
	return {
		humanoid: true,
		confidence: 'low',
		reason: 'no decisive signal; proceeding because an avatar was explicitly requested',
		signals,
	};
}

// ---------------------------------------------------------------------------
// Rig subject classifier (api/_lib/rig-preflight.js).
//
// Counting body words against prop words refused people for what they carry:
// "a knight holding a sword and a shield" has one body word and two props. The
// rig preflight therefore reads a prompt the way a person does: the head noun
// of its first phrase names the subject ("a knight", "a pair of sneakers", "a
// bronze horse statuette"), and the rest only describes it. These lists are
// rig-only, so classifyHumanoidPrompt above reads exactly what it always read.

// Words that name a likeness of something rather than the thing. As a head
// noun they defer to the body they depict ("an elephant figurine").
const RIG_DEPICTION_TERMS = [
	'figure', 'figurine', 'action figure', 'statue', 'statuette', 'sculpture', 'bust', 'toy', 'plush',
	'plushie', 'model', 'miniature', 'replica', 'ornament', 'carving', 'effigy', 'idol', 'doll', 'puppet',
];
// Likenesses that are people when nothing else is named ("an action figure").
const RIG_DEPICTION_HUMANOID = new Set(['figure', 'figurine', 'action figure', 'bust', 'doll', 'puppet']);

// "a pair of sneakers", "a stack of books": the subject is after "of".
const RIG_QUANTITY_TERMS = [
	'pair', 'stack', 'set', 'pile', 'collection', 'group', 'bunch', 'couple', 'trio', 'row', 'pack',
	'herd', 'flock', 'bundle', 'heap', 'cluster', 'box', 'crate', 'bag', 'sack', 'jar',
];

// People the avatar list does not name. Agent nouns ("walker", "rider") make
// the animal before them a modifier: "a dog walker" is a person.
const RIG_EXTRA_HUMANOID = [
	'walker', 'jockey', 'rider', 'handler', 'trainer', 'tamer', 'keeper', 'wrangler', 'herder', 'shepherd',
	'swordsman', 'swordswoman', 'singer', 'musician', 'guitarist', 'drummer', 'pianist', 'violinist',
	'firefighter', 'firefighters', 'policeman', 'policewoman', 'officer', 'cop', 'student', 'teacher',
	'worker', 'cyclist', 'skater', 'skateboarder', 'surfer', 'runner', 'hiker', 'climber', 'player',
	'cricketer', 'footballer', 'golfer', 'tourist', 'traveller', 'traveler', 'businessman', 'businesswoman',
	'gentleman', 'cleric', 'legionary', 'centurion', 'hunter', 'huntress', 'sheriff', 'outlaw', 'butler',
	'maid', 'waiter', 'waitress', 'barista', 'mechanic', 'technician', 'surgeon', 'bride', 'groom', 'clown',
	'jester', 'bard', 'druid', 'shaman', 'monarch', 'duke', 'duchess', 'lord', 'nobleman', 'noblewoman',
	'grandmother', 'grandfather', 'grandma', 'grandpa', 'mother', 'father', 'toddler', 'schoolgirl',
	'schoolboy', 'cheerleader', 'ballerina', 'locksmith', 'blacksmith', 'carpenter', 'plumber', 'builder',
	'commuter', 'user', 'diver', 'skier', 'snowboarder', 'archeologist', 'archaeologist', 'professor',
	'goaltender', 'goalkeeper', 'magician', 'lineman', 'caver', 'hoplite', 'scavenger', 'ringmaster',
	'conductor', 'fisher', 'fisherman', 'fisherwoman', 'nun', 'lumberjack', 'gardener', 'painter', 'sculptor',
];

// Things worn on a body. As a head noun a garment is an object ("a trench
// coat laid flat"); after "in" or "wearing" it is evidence of a wearer.
const RIG_WEARABLE_TERMS = [
	'coat', 'overcoat', 'trench coat', 'raincoat', 'jacket', 'blazer', 'parka', 'vest', 'waistcoat', 'shirt',
	't-shirt', 'tee', 'polo', 'jumper', 'sweater', 'cardigan', 'hoodie', 'turtleneck', 'tracksuit', 'suit',
	'spacesuit', 'uniform', 'scrubs', 'robe', 'robes', 'gown', 'dress', 'tunic', 'tabard', 'kilt', 'apron',
	'smock', 'coveralls', 'overalls', 'jumpsuit', 'wetsuit', 'leotard', 'singlet', 'tank top', 'armour',
	'armor', 'plate', 'plating', 'chainmail', 'mail', 'harness', 'jersey', 'kit', 'trousers', 'pants',
	'jeans', 'shorts', 'skirt', 'breeches', 'leggings', 'plastron', 'cloak', 'cape', 'duster', 'silks',
	'whites', 'hood', 'head wrap', 'hat', 'cap', 'beanie', 'beret', 'scarf', 'heels', 'shoe', 'sneaker',
	'sandal', 'boot', 'helmet', 'gear', 'gauntlet', 'glove', 'mitten', 'mask', 'veil', 'kimono', 'hakama',
	'sari', 'hijab', 'poncho', 'bodysuit', 'onesie', 'pajamas', 'pyjamas', 'lingerie', 'swimsuit',
	'bikini', 'crown', 'tiara', 'headdress', 'turban', 'bandana', 'goggles', 'tuxedo', 'tailcoat',
	'oversuit', 'cuirass', 'rags', 'waders', 'workwear', 'pads', 'white tie', 'top hat', 'belt', 'tie',
	'greaves', 'lab coat', 'flight suit', 'wraps', 'gi',
];
// Words for clothing in general. They mark a wearer after "in" but never name
// the object a refusal points at: "a pirate costume" may well be worn.
const RIG_GARMENT_GENERAL = [
	'outfit', 'costume', 'attire', 'clothes', 'clothing', 'garb', 'regalia', 'livery', 'fatigues', 'camouflage',
];

// Objects the avatar list does not name.
const RIG_EXTRA_OBJECTS = [
	'headphones', 'headset', 'earbuds', 'sunglasses', 'glasses', 'spectacles', 'earring', 'necklace',
	'bracelet', 'pendant', 'brooch', 'watch', 'wristwatch', 'wallet', 'purse', 'handbag', 'bag', 'tote',
	'satchel', 'suitcase', 'luggage', 'telephone', 'phone', 'smartphone', 'laptop', 'computer', 'keyboard',
	'monitor', 'camera', 'lighter', 'trumpet', 'trombone', 'saxophone', 'flute', 'clarinet', 'drum',
	'drums', 'cello', 'harp', 'microphone', 'book', 'notebook', 'toolbox', 'bolt cutters', 'pliers',
	'drill', 'saw', 'chainsaw', 'shovel', 'spade', 'rake', 'ladder', 'ball', 'football', 'basketball',
	'baseball', 'baseball bat', 'cricket bat', 'racket', 'racquet', 'sleeping bag', 'tent', 'paperweight', 'decoy', 'plaid',
	'umbrella', 'candle', 'candlestick', 'box', 'basket', 'bucket', 'tray', 'teacup', 'glass', 'goblet',
	'chalice', 'pitcher', 'jug', 'pedestal', 'plinth', 'trophy', 'medal', 'key', 'lock',
	'padlock', 'radio', 'television', 'tv', 'speaker', 'console', 'controller', 'joystick', 'mouse pad',
	'bookend', 'bookshelf', 'bookcase', 'fan', 'heater', 'fridge', 'refrigerator', 'oven', 'stove', 'toaster',
	'blender', 'sink', 'toilet', 'bathtub', 'pillow', 'cushion', 'blanket', 'towel', 'wheel', 'tyre', 'tire',
	'record player', 'cd player', 'dvd player', 'shin guard', 'mouth guard', 'hand guard', 'wheelchair', 'pram', 'stroller', 'cart',
	'wagon', 'carriage', 'sled', 'sledge', 'kayak', 'canoe', 'yacht', 'sailboat', 'jeep', 'suv', 'sedan',
	'motorbike', 'quad bike', 'forklift', 'excavator', 'bulldozer', 'robot vacuum', 'gun turret',
	'turret', 'mech suit', 'fountain', 'wishing well', 'gate', 'door', 'window', 'fence', 'wall',
	'pillar', 'column', 'arch', 'staircase', 'mailbox', 'hydrant', 'bin', 'dumpster', 'sign', 'signpost',
	'bottle opener', 'corkscrew', 'spoon', 'fork', 'ladle', 'spatula', 'whisk', 'grater', 'scissors',
	'pen', 'pencil', 'brush', 'paintbrush', 'comb', 'hairbrush', 'razor', 'perfume', 'lipstick', 'compass',
	'globe', 'telescope', 'microscope', 'binoculars', 'map', 'scroll', 'potion', 'flask', 'vial', 'skull', 'pocket square', 'case', 'airpods', 'soccer ball',
	'windmill', 'footbridge', 'rowboat', 'booth', 'counter', 'bar counter', 'stanchion', 'balloon',
	'hot air balloon', 'turntable', 'mixer', 'prop',
];

// Words after an animal or a person that make it describe something else:
// "a lion emblem", "a wolf pelt cloak", "a horse head bookend".
const RIG_DECOR_TERMS = [
	'emblem', 'crest', 'motif', 'print', 'pattern', 'logo', 'insignia', 'sigil', 'engraving', 'tattoo',
	'pelt', 'hide', 'skin', 'fur', 'feather', 'feathers', 'skull', 'head', 'horn', 'horns', 'tooth', 'teeth',
	'claw', 'claws', 'bone', 'bones', 'tail', 'wing', 'wings', 'scale', 'scales', 'shape', 'shaped',
	'themed', 'style', 'styled', 'design', 'face', 'mask', 'silhouette', 'icon',
];

// Words that end the phrase naming the subject.
const RIG_PHRASE_BREAKS = new Set([
	'in', 'inside', 'with', 'without', 'wearing', 'holding', 'on', 'onto', 'upon', 'atop', 'at', 'under',
	'over', 'beneath', 'beside', 'behind', 'near', 'next', 'against', 'carrying', 'riding', 'wielding',
	'brandishing', 'gripping', 'clutching', 'playing', 'from', 'for', 'by', 'featuring', 'showing', 'that',
	'which', 'who', 'while', 'as', 'into', 'through', 'along', 'around', 'across', 'above', 'below',
	'dressed', 'clad', 'donning', 'sporting', 'having', 'between', 'among', 'like', 'plus',
]);
// Participles that end the phrase only once it has named something: "a wolf
// standing on a rock" ends at "standing", "a ceramic sitting cat" does not.
// "and" and "or" join a second subject the same way ("a knight and his horse")
// but not two colours ("a black and white soccer ball").
const RIG_PARTICIPLE_BREAKS = new Set([
	'and', 'or', 'standing', 'sitting', 'seated', 'perched', 'rearing', 'laid', 'lying', 'folded', 'shaped', 'made',
	'posed', 'posing', 'leaning', 'running', 'walking', 'flying', 'crouching', 'kneeling', 'resting',
	'mounted', 'placed', 'set', 'displayed', 'shown', 'viewed', 'floating', 'hanging', 'covered', 'rendered',
	'isolated', 'photographed', 'arranged', 'stacked', 'propped', 'leaned', 'jumping', 'swimming',
]);
const RIG_WORN_MARKERS = new Set(['in', 'wearing', 'dressed', 'clad', 'donning', 'sporting']);
const RIG_HELD_MARKERS = new Set([
	'with', 'holding', 'carrying', 'wielding', 'brandishing', 'gripping', 'clutching', 'playing', 'and',
]);
// Materials name what a likeness is made of, not what it shows: "a glass sculpture".
const RIG_MATERIALS = new Set(['glass', 'stone', 'rock', 'crystal', 'gem', 'plaid']);
// An unknown head noun shaped like a person's ("technician", "cyclist"):
// never refuse it as the object words before it.
const RIG_AGENT_NOUN = /(ist|ian|man|men|woman|women|person|people|eer|ier|ee|er|or|ess)$/;

function rigKey(term) {
	return term.replace(/-/g, ' ');
}

const RIG_LEXICON = (() => {
	const lex = new Map();
	const add = (terms, kind) => {
		for (const t of terms) {
			const key = rigKey(t);
			if (!lex.has(key)) lex.set(key, { term: t, kinds: new Set() });
			lex.get(key).kinds.add(kind);
		}
	};
	const notBody = new Set(['body', 'fullbody', 'full-body', 'portrait', ...RIG_DEPICTION_TERMS]);
	add(HUMANOID_TERMS.filter((t) => !notBody.has(t)), 'humanoid');
	add(RIG_EXTRA_HUMANOID, 'humanoid');
	add(CREATURE_TERMS, 'creature');
	add(OBJECT_TERMS, 'object');
	add(RIG_EXTRA_OBJECTS, 'object');
	add(RIG_WEARABLE_TERMS, 'object');
	add(RIG_WEARABLE_TERMS, 'wearable');
	add(RIG_GARMENT_GENERAL, 'wearable');
	add(RIG_DEPICTION_TERMS, 'depiction');
	add(RIG_QUANTITY_TERMS, 'quantity');
	add(RIG_DECOR_TERMS, 'decor');
	return lex;
})();
const RIG_MAX_WORDS = Math.max(...[...RIG_LEXICON.keys()].map((k) => k.split(' ').length));

// Lowercased words and punctuation; a word glued to the next by a hyphen
// ("sword-wielding", "gold-visored") is marked so it reads as a modifier.
function rigTokens(prompt) {
	const text = String(prompt || '').toLowerCase().replace(/[‘’]/g, "'");
	const tokens = [];
	const re = /[a-z0-9]+(?:'[a-z]+)?|[^a-z0-9\s]/g;
	let m;
	while ((m = re.exec(text))) {
		const s = m[0];
		if (s === '-' || s === '/') {
			const before = text[m.index - 1];
			const after = text[m.index + 1];
			if (tokens.length && /[a-z0-9]/.test(before || '') && /[a-z0-9]/.test(after || '')) {
				tokens[tokens.length - 1].glued = true;
				continue;
			}
		}
		if (/^[a-z0-9]/.test(s)) tokens.push({ w: s.replace(/'s$/, ''), word: true });
		else if (/[,.;:()!?"\-/|[\]{}]/.test(s)) tokens.push({ w: s, word: false });
	}
	return tokens;
}

function singulars(word) {
	const out = [];
	if (word.endsWith('ves')) out.push(`${word.slice(0, -3)}f`, `${word.slice(0, -3)}fe`);
	if (word.endsWith('ies')) out.push(`${word.slice(0, -3)}y`);
	if (word.endsWith('es')) out.push(word.slice(0, -2));
	if (word.endsWith('s') && !word.endsWith('ss')) out.push(word.slice(0, -1));
	return out;
}

// Longest lexicon match at each word, the last word of a phrase allowed plural.
function rigMatches(tokens) {
	const hits = [];
	let i = 0;
	while (i < tokens.length) {
		if (!tokens[i].word) {
			i += 1;
			continue;
		}
		let found = null;
		for (let n = RIG_MAX_WORDS; n >= 1 && !found; n -= 1) {
			const span = tokens.slice(i, i + n);
			if (span.length < n || span.some((t) => !t.word)) continue;
			const words = span.map((t) => t.w);
			const exact = RIG_LEXICON.get(words.join(' '));
			if (exact) {
				found = { ...exact, start: i, end: i + n - 1 };
				break;
			}
			for (const s of singulars(words[n - 1])) {
				const e = RIG_LEXICON.get([...words.slice(0, -1), s].join(' '));
				if (e) {
					found = { ...e, start: i, end: i + n - 1 };
					break;
				}
			}
		}
		if (found) {
			hits.push(found);
			i = found.end + 1;
		} else {
			i += 1;
		}
	}
	// A term glued to the next word, or followed straight away by another term
	// that is not a likeness, describes that word: "dog walker", "camel trench
	// coat", "bicycle helmet", "sword-wielding". The likeness case stays a body
	// so "an elephant figurine" can defer to it.
	hits.forEach((h, k) => {
		const next = hits[k + 1];
		const glued = tokens[h.end].glued;
		const nextTerm = next && next.start === h.end + 1 && !next.kinds.has('depiction');
		h.modifier = Boolean(glued || nextTerm);
	});
	return hits;
}

function isBreak(tokens, k, sawTerm) {
	const t = tokens[k];
	if (!t.word) return true;
	// Half of a hyphenated compound ("over-ear", "hand-held") is never a break.
	if (t.glued || tokens[k - 1]?.glued) return false;
	if (RIG_PHRASE_BREAKS.has(t.w)) return true;
	return sawTerm && RIG_PARTICIPLE_BREAKS.has(t.w);
}

// The [start, end] token range of the phrase that names the subject.
function headPhrase(tokens, hits) {
	const termAt = new Set(hits.flatMap((h) => Array.from({ length: h.end - h.start + 1 }, (_, j) => h.start + j)));
	const cut = (from) => {
		let k = from;
		while (k < tokens.length && !tokens[k].word) k += 1;
		const start = k;
		let sawTerm = false;
		for (; k < tokens.length; k += 1) {
			if (!termAt.has(k) && isBreak(tokens, k, sawTerm)) break;
			if (termAt.has(k)) sawTerm = true;
		}
		return [start, k - 1];
	};
	let [start, end] = cut(0);
	// "a pair of sneakers", "a resin model of a wolf": read the noun after "of".
	for (let k = start; k <= end; k += 1) {
		if (tokens[k].w !== 'of') continue;
		const before = hits.find((h) => h.end === k - 1);
		if (before && (before.kinds.has('quantity') || before.kinds.has('depiction'))) {
			[start, end] = cut(k + 1);
		} else {
			end = k - 1;
		}
		break;
	}
	return [start, end];
}

function kindOf(hit) {
	if (hit.kinds.has('humanoid')) return 'humanoid';
	if (hit.kinds.has('creature')) return 'creature';
	if (hit.kinds.has('object')) return 'object';
	return null;
}

/**
 * What kind of body a prompt describes, for the rig preflight
 * (api/_lib/rig-preflight.js). Unlike classifyHumanoidPrompt it has no
 * "an avatar was requested" default: a prompt that names nothing decisive is
 * `unknown`, and the preflight falls back to the mesh's own shape.
 *
 * The head noun of the first phrase decides; what it holds or wears never
 * outvotes it. With no known head noun, a garment worn "in" the phrase means a
 * wearer, then any body word, then (unless the head looks like a person's
 * title) any object outside a "with" clause.
 *
 * - `humanoid`: a person or biped character, props allowed ("a knight with a sword").
 * - `creature`: an animal or other non-biped body, or a likeness of one ("an elephant figurine").
 * - `object`: a thing with no body to move ("a katana with sheath", "a pair of sneakers").
 * - `figure`: both a humanoid and a creature ("a knight on horseback"); it can
 *   move, but no single rigger is the obvious one, so no hint is sent.
 * - `unknown`: nothing decisive.
 *
 * @param {string} prompt
 * @returns {{ subject: 'humanoid'|'creature'|'object'|'figure'|'unknown', named: string|null, hits: { humanoid: string[], creature: string[], object: string[] } }}
 *   `named` is the object the refusal names, singular ("sneaker").
 */
export function classifyRigSubject(prompt) {
	const tokens = rigTokens(prompt);
	const all = rigMatches(tokens);
	const hits = { humanoid: [], creature: [], object: [] };
	for (const h of all) {
		const kind = kindOf(h);
		if (kind && !hits[kind].includes(h.term)) hits[kind].push(h.term);
	}
	const verdict = (subject, named = null) => ({ subject, named, hits });
	if (!tokens.some((t) => t.word && /[a-z]/.test(t.w))) return verdict('unknown');

	const [start, end] = headPhrase(tokens, all);
	const inPhrase = all.filter((h) => h.start >= start && h.end <= end);
	const head = inPhrase.find((h) => h.end === end) || null;
	const live = (h) => !h.modifier;

	// A body other than the head's, outside a modifier: "a knight on horseback".
	const otherBody = (kind) => {
		const other = kind === 'humanoid' ? 'creature' : 'humanoid';
		return all.some((h) => h !== head && live(h) && kindOf(h) === other && !h.kinds.has('depiction'));
	};
	const body = (kind) => verdict(otherBody(kind) ? 'figure' : kind);

	if (head && head.kinds.has('depiction')) {
		// The likeness is of the last thing named before it: "a bronze horse
		// statuette" is a horse, "a car model" a car; "a glass sculpture" is unknown.
		const shown = [...inPhrase].reverse().find((h) => h !== head && kindOf(h) && !RIG_MATERIALS.has(h.term));
		if (shown && kindOf(shown) === 'object') return verdict('object', shown.term);
		if (shown) return body(kindOf(shown));
		if (RIG_DEPICTION_HUMANOID.has(head.term)) return body('humanoid');
		return verdict('unknown');
	} else if (head && kindOf(head)) {
		const kind = kindOf(head);
		if (kind === 'object') return verdict('object', head.term);
		return body(kind);
	}

	// No known head noun. A garment worn by the subject means a wearer.
	const worn = all.some((h) => {
		if (!h.kinds.has('wearable')) return false;
		for (let k = h.start - 1; k >= Math.max(0, h.start - 8); k -= 1) {
			const w = tokens[k].w;
			if (RIG_WORN_MARKERS.has(w)) return true;
			if (RIG_HELD_MARKERS.has(w) || !tokens[k].word) return false;
		}
		return false;
	});
	if (worn) return body('humanoid');

	const firstLive = (list, kinds) => list.find((h) => live(h) && kinds.includes(kindOf(h)));
	const phraseBody = firstLive(inPhrase, ['humanoid', 'creature']);
	if (phraseBody) return body(kindOf(phraseBody));

	const headWord = end >= start ? tokens[end].w : '';
	const personShaped = Boolean(headWord) && !head && RIG_AGENT_NOUN.test(headWord);
	if (!personShaped) {
		const phraseObject = firstLive(inPhrase, ['object']);
		if (phraseObject) return verdict('object', phraseObject.term);
	}

	const anyBody = firstLive(all, ['humanoid', 'creature']);
	if (anyBody) return body(kindOf(anyBody));

	if (!personShaped) {
		const held = (h) => {
			for (let k = h.start - 1; k >= 0; k -= 1) {
				if (RIG_HELD_MARKERS.has(tokens[k].w)) return true;
				if (!tokens[k].word) return false;
			}
			return false;
		};
		const loose = all.find((h) => live(h) && kindOf(h) === 'object' && !held(h));
		if (loose) return verdict('object', loose.term);
	}
	return verdict('unknown');
}
