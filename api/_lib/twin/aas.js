// Asset Administration Shell import: names and groups tags.
//
// The Asset Administration Shell (IDTA Part 1, JSON serialization, v3) is how
// plants describe a machine: its submodels and the properties inside them. A
// raw OPC UA NodeId like ns=2;s=Line1.M3.Temp tells an operator nothing; the
// shell says it is "Motor 3 / Temperature, degC". This module reads that
// description and returns a name, a unit and a group for each tag it can tie to
// a source address. It follows the BaSyx metamodel (Eclipse BaSyx, MIT)
// field-for-field (idShort, modelType, submodelElements, extensions,
// qualifiers, embeddedDataSpecifications) and parses the standard JSON the
// BaSyx SDKs emit and accept, so a file exported by any BaSyx tool loads here.
//
// A property is tied to a tag by, in order: an extension or qualifier named
// `tag`, `nodeId`, `opcua.nodeId`, `topic` or `mqtt.topic`; or a sibling
// property with one of those idShorts inside the same collection. A property
// with no source address is not a tag and is skipped, never guessed.

const ADDRESS_NAMES = new Set(['tag', 'nodeid', 'opcua.nodeid', 'topic', 'mqtt.topic', 'tagid']);
const LEAF_TYPES = new Set(['Property', 'Range', 'MultiLanguageProperty']);
const MAX_ELEMENTS = 20_000;
const MAX_DEPTH = 24;

function text(v, max = 200) {
	return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
}

function lang(value) {
	if (typeof value === 'string') return text(value);
	if (Array.isArray(value)) {
		const en = value.find((e) => /^en/i.test(e?.language || '')) || value[0];
		return text(en?.text);
	}
	return '';
}

function addressOf(el) {
	for (const list of [el.extensions, el.qualifiers]) {
		if (!Array.isArray(list)) continue;
		for (const item of list) {
			const key = String(item?.name ?? item?.type ?? '').toLowerCase();
			if (ADDRESS_NAMES.has(key) && typeof item.value === 'string' && item.value.trim()) return text(item.value, 400);
		}
	}
	return '';
}

function unitOf(el) {
	for (const spec of el.embeddedDataSpecifications || []) {
		const u = spec?.dataSpecificationContent?.unit;
		if (typeof u === 'string' && u) return text(u, 16);
	}
	return '';
}

/**
 * @param {unknown} doc a parsed AAS JSON environment
 * @returns {{ ok: true, model: { assets: object[], tags: Record<string, {name: string, group: string, path: string, unit: string, description: string}>, groups: string[] } } | { ok: false, errors: string[] }}
 */
export function parseAas(doc) {
	if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false, errors: ['The file is not an AAS JSON environment.'] };
	const shells = Array.isArray(doc.assetAdministrationShells) ? doc.assetAdministrationShells : [];
	const submodels = Array.isArray(doc.submodels) ? doc.submodels : [];
	if (!submodels.length) return { ok: false, errors: ['The environment has no submodels, so there is nothing to name.'] };

	const assets = shells.map((s) => ({
		id: text(s.id, 400),
		idShort: text(s.idShort, 80),
		name: lang(s.displayName) || text(s.idShort, 80),
		assetKind: text(s.assetInformation?.assetKind, 20),
	}));

	const tags = {};
	const groups = new Set();
	let seen = 0;

	const visit = (elements, trail, depth) => {
		if (!Array.isArray(elements) || depth > MAX_DEPTH) return;
		const siblingAddress = {};
		for (const el of elements) {
			if (el?.modelType === 'Property' && ADDRESS_NAMES.has(String(el.idShort || '').toLowerCase()) && typeof el.value === 'string' && el.value.trim()) {
				siblingAddress.value = text(el.value, 400);
			}
		}
		for (const el of elements) {
			if (!el || typeof el !== 'object' || ++seen > MAX_ELEMENTS) return;
			const idShort = text(el.idShort, 80);
			if (el.modelType === 'SubmodelElementCollection' || el.modelType === 'SubmodelElementList' || el.modelType === 'Entity') {
				visit(el.value ?? el.statements, [...trail, lang(el.displayName) || idShort], depth + 1);
				continue;
			}
			if (!LEAF_TYPES.has(el.modelType)) continue;
			if (ADDRESS_NAMES.has(idShort.toLowerCase())) continue;
			const address = addressOf(el) || siblingAddress.value || '';
			if (!address) continue;
			const group = trail.slice(0, -1).join(' / ') || trail[0] || '';
			groups.add(group);
			tags[address] = {
				name: lang(el.displayName) || idShort,
				group,
				path: [...trail, idShort].join('/'),
				unit: unitOf(el),
				description: lang(el.description),
			};
		}
	};

	for (const sm of submodels) visit(sm.submodelElements, [lang(sm.displayName) || text(sm.idShort, 80)], 0);

	if (!Object.keys(tags).length) {
		return { ok: false, errors: ['No property carries a source address. Add an extension named "tag" (or "nodeId" or "topic") to each property you want on the twin.'] };
	}
	return { ok: true, model: { assets, tags, groups: [...groups].filter(Boolean).sort() } };
}
