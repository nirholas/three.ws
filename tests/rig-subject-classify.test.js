/**
 * classifyRigSubject decides, from the words a model was made from, whether the
 * rig preflight (api/_lib/rig-preflight.js) refuses it as an object or sends it
 * to the human or the non-human rigger.
 *
 * Measured on 2026-12-07 against the 404 distinct prompts in the public Forge
 * archive (GET /api/forge-gallery?scope=archive): about 90 people were refused
 * as "no body to rig" because the props they hold or wear outnumbered the body
 * words ("a knight holding a sword and a shield", "a cricketer in whites with
 * pads, gloves and a bat"), "a dog walker" and "a horse jockey" were sent to the
 * animal rigger, "a scarf in camel plaid" was called an animal, and plain
 * objects the list did not name (sneakers, a trumpet, a toolbox) passed. Every
 * prompt below is a real archive prompt unless it is a short synthetic one.
 */
import { describe, it, expect } from 'vitest';
import { classifyRigSubject, classifyHumanoidPrompt } from '../mcp-server/src/tools/_humanoid.js';

const subject = (p) => classifyRigSubject(p).subject;

describe('classifyRigSubject: people are never refused for what they hold or wear', () => {
	it.each([
		'a knight holding a sword and a shield',
		'a paladin in polished plate armour with a tabard, gauntlets and a sheathed longsword',
		'an astronaut in a white hard-shell spacesuit with a gold-visored helmet and chest control panel',
		'a royal guard in ceremonial gold-trimmed armour with a tall plumed helmet and a spear',
		'a cricketer in whites with pads, gloves and a bat held down at the side',
		'a firefighter in full turnout gear with reflective stripes and a helmet held at the side',
		'a stylized cartoon adventurer with exaggerated proportions, a big backpack and chunky boots',
		'a roman legionary in segmented armour with a red tunic, rectangular shield and crested helmet',
		'a rock singer in a studded leather jacket, ripped jeans and heeled boots with a mic stand',
		'a road cyclist in a team kit with a slim helmet, sunglasses and cleated shoes',
		'a wind turbine technician in a climbing harness over a technical jacket with a helmet and gloves',
		'a female battle cleric in white and gold plate with a tabard and a heavy round shield',
	])('%s is humanoid', (p) => {
		expect(subject(p)).toBe('humanoid');
	});

	it.each([
		'a locksmith in a utility vest with many small pockets over a work shirt and cargo trousers',
		'a surgeon in green scrubs with a cap and a mask pulled down around the neck',
		'a bride in a fitted lace gown with a long veil and a small bouquet held low',
		'a wheelchair user in a smart casual shirt and jeans seated upright with hands on the rims',
		'a commuter in a wool overcoat over a jumper with a laptop bag and headphones around the neck',
		'a cel-shaded anime swordsman with spiky hair, a long coat and bold outlines',
	])('%s is humanoid, though no listed body word names it', (p) => {
		expect(subject(p)).toBe('humanoid');
	});
});

describe('classifyRigSubject: an animal word that only describes something else is not an animal', () => {
	it.each([
		'a dog walker in a padded jacket and beanie with a lead coiled in one hand',
		'a horse jockey in bright silks and white breeches with a peaked riding helmet and tall boots',
		'a woman in a 1950s swing dress with a cinched waist, petticoat and kitten heels',
		'a white woman in a long camel trench coat, fitted turtleneck and ankle boots, minimalist chic',
		'a mesoamerican eagle warrior in a feathered tunic with a beaked headdress and a wooden club',
	])('%s is humanoid', (p) => {
		expect(subject(p)).toBe('humanoid');
	});

	it('calls a scarf in camel plaid an object, not a camel', () => {
		expect(subject('a cashmere scarf in camel plaid, loosely folded to show the fringe ends, product shot')).toBe('object');
	});

	it.each([
		'a small brass rabbit paperweight with polished ears and a matte body',
		'a painted wooden duck decoy with a smooth body and glass eyes',
	])('%s is an object carved like an animal', (p) => {
		expect(subject(p)).toBe('object');
	});
});

describe('classifyRigSubject: animals and their likenesses go to the non-human rigger', () => {
	it.each([
		'a carved wooden elephant figurine standing on all four legs with detailed grain',
		'a ceramic sitting cat figurine in glossy white with painted eyes',
		'a detailed resin model of a standing wolf with a thick fur coat on a snow base',
		'a polished bronze horse statuette rearing on a rectangular plinth',
		'a stone owl garden statue perched on a short post with weathered texture',
		'a resin model of a coiled dragon with layered scales on a rocky base',
		'a cat in a wizard hat',
	])('%s is a creature', (p) => {
		expect(subject(p)).toBe('creature');
	});
});

describe('classifyRigSubject: objects with no body are refused, and named right', () => {
	it.each([
		['a pair of classic white low-top leather sneakers with clean soles and minimal branding', 'sneaker'],
		['a brass trumpet with three valves and a flared bell, polished lacquer finish', 'trumpet'],
		['a pair of studio headphones on a folding steel headband with leather ear cups', 'headphones'],
		['a pair of classic tortoiseshell wayfarer sunglasses with dark lenses, product shot', 'sunglasses'],
		['a pair of large gold hoop earrings with a polished finish, classic style', 'earring'],
		['a stack of three hardcover books with cloth-bound spines and gilt lettering', 'book'],
		['a red steel toolbox with a folding handle and two latching clasps, closed', 'toolbox'],
		['a pair of heavy-duty bolt cutters with long red rubber grips', 'bolt cutters'],
		['a classic tan trench coat laid flat, double-breasted with belt and epaulettes, clean product shot', 'trench coat'],
		['a quilted black puffer jacket with a high collar and elastic cuffs, puffer product shot', 'jacket'],
		['a pair of high-top canvas sneakers in off-white with black rubber toe cap', 'sneaker'],
		['a hiking backpack in slate blue with external straps, a hip belt and a top lid pocket', 'backpack'],
		['a matte black bicycle helmet with vent channels and an adjustable dial at the rear', 'helmet'],
		['a katana with sheath, clean minimalist modern, bold saturated', 'katana'],
		['a fighter jet', 'fighter jet'],
	])('%s is an object named %s', (p, named) => {
		const v = classifyRigSubject(p);
		expect(v.subject).toBe('object');
		expect(v.named).toBe(named);
	});
});

describe('classifyRigSubject: what stays as it was', () => {
	it('a knight on horseback is both a rider and a horse', () => {
		expect(subject('a knight on horseback')).toBe('figure');
	});

	it('a prompt that names nothing decisive is unknown, so the shape decides', () => {
		expect(subject('a smooth abstract shape')).toBe('unknown');
		expect(subject('')).toBe('unknown');
	});

	it('leaves the avatar gate (classifyHumanoidPrompt) reading exactly what it read before', () => {
		expect(classifyHumanoidPrompt('a locksmith in a utility vest with many small pockets over a work shirt and cargo trousers').humanoid).toBe(true);
		expect(classifyHumanoidPrompt('a pair of classic white low-top leather sneakers').confidence).toBe('low');
		expect(classifyHumanoidPrompt('a katana with sheath').humanoid).toBe(false);
	});
});
