// IFC4 writer for a scanned plan: one IfcBuildingStorey holding an IfcWall per
// traced wall (an extruded rectangle on the wall's own centreline) and an
// IfcSpace per closed room (an extruded polygon). The file is plain STEP text,
// written with no IFC library so it runs in the browser and the API alike; the
// worker tests open it in IfcOpenShell and run its schema validator.

const GUID_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

/** IFC's 22 character compressed GUID for 16 random bytes. */
export function ifcGuid(bytes) {
	let n = 0n;
	for (const b of bytes) n = (n << 8n) | BigInt(b);
	// 128 bits -> 22 symbols of 6 bits; the first carries only 2 bits.
	let out = '';
	for (let i = 0; i < 22; i++) {
		out = GUID_CHARS[Number(n & 63n)] + out;
		n >>= 6n;
	}
	return out;
}

const randomGuid = () => ifcGuid(crypto.getRandomValues(new Uint8Array(16)));

const str = (s) =>
	`'${String(s ?? '')
		.replace(/\\/g, '\\\\')
		.replace(/'/g, "''")
		.replace(/[^\x20-\x7e]/g, (c) => `\\X2\\${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}\\X0\\`)}'`;
const num = (v) => {
	const s = Number(v).toFixed(6).replace(/0+$/, '');
	return s === '-0.' ? '0.' : s;
};
const list = (items) => `(${items.join(',')})`;

/**
 * @param {object} p
 * @param {object} p.plan        Plan from scanToPlan.
 * @param {object[]} p.rooms     Rooms from scanToPlan (closed polygons in plan pixels).
 * @param {(px:number, py:number) => object} p.toWorld
 * @param {string} p.upAxis      'x' | 'y' | 'z'
 * @param {number} p.floorHeight Floor elevation along the up axis, metres.
 * @param {number} p.ceilingHeight Floor to ceiling, metres.
 * @param {number} p.pixelM      Metres per plan pixel.
 * @param {string} [p.name]
 * @param {(() => string)} [p.guid]  Override for deterministic output in tests.
 */
export function writeIfc({ plan, rooms = [], toWorld, upAxis = 'z', floorHeight, ceilingHeight, pixelM, name = 'Scanned floor', guid = randomGuid }) {
	const h = ['x', 'y', 'z'].filter((a) => a !== upAxis);
	const flip = upAxis === 'y' ? -1 : 1; // (x, z, y) is left handed
	const xy = (px, py) => {
		const w = toWorld(px, py);
		return [w[h[0]], w[h[1]] * flip];
	};

	const lines = [];
	let id = 0;
	const add = (body) => {
		lines.push(`#${++id}=${body};`);
		return `#${id}`;
	};

	const origin = add('IFCCARTESIANPOINT((0.,0.,0.))');
	const zDir = add('IFCDIRECTION((0.,0.,1.))');
	const xDir = add('IFCDIRECTION((1.,0.,0.))');
	const worldPlacement3 = add(`IFCAXIS2PLACEMENT3D(${origin},${zDir},${xDir})`);
	const dirNorth = add('IFCDIRECTION((0.,1.))');
	const context = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${worldPlacement3},${dirNorth})`);
	const body = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${context},$,.MODEL_VIEW.,$)`);
	const units = add(
		`IFCUNITASSIGNMENT(${list([
			add('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)'),
			add('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)'),
			add('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)'),
		])})`,
	);
	const project = add(`IFCPROJECT(${str(guid())},$,${str(name)},$,$,$,$,${list([context])},${units})`);

	const placement = (relTo, x, y, z, angle = 0) => {
		const pt = add(`IFCCARTESIANPOINT(${list([num(x), num(y), num(z)])})`);
		const dx = add(`IFCDIRECTION(${list([num(Math.cos(angle)), num(Math.sin(angle)), '0.'])})`);
		const axis = add(`IFCAXIS2PLACEMENT3D(${pt},${zDir},${dx})`);
		return add(`IFCLOCALPLACEMENT(${relTo},${axis})`);
	};

	const sitePlacement = placement('$', 0, 0, 0);
	const site = add(`IFCSITE(${str(guid())},$,'Site',$,$,${sitePlacement},$,$,.ELEMENT.,$,$,$,$,$)`);
	const buildingPlacement = placement(sitePlacement, 0, 0, 0);
	const building = add(`IFCBUILDING(${str(guid())},$,'Building',$,$,${buildingPlacement},$,$,.ELEMENT.,$,$,$)`);
	const storeyPlacement = placement(buildingPlacement, 0, 0, floorHeight);
	const storey = add(`IFCBUILDINGSTOREY(${str(guid())},$,'Level 0',$,$,${storeyPlacement},$,$,.ELEMENT.,${num(floorHeight)})`);
	const rel = (parent, children, label) => add(`IFCRELAGGREGATES(${str(guid())},$,${str(label)},$,${parent},${list(children)})`);
	rel(project, [site], 'Project to site');
	rel(site, [building], 'Site to building');
	rel(building, [storey], 'Building to storey');

	const contained = [];
	const spaces = [];

	const extrude = (profile, depth) => {
		const pos = add(`IFCAXIS2PLACEMENT3D(${origin},${zDir},${xDir})`);
		const dir = add('IFCDIRECTION((0.,0.,1.))');
		const solid = add(`IFCEXTRUDEDAREASOLID(${profile},${pos},${dir},${num(depth)})`);
		const rep = add(`IFCSHAPEREPRESENTATION(${body},'Body','SweptSolid',${list([solid])})`);
		return add(`IFCPRODUCTDEFINITIONSHAPE($,$,${list([rep])})`);
	};

	for (const w of plan.walls) {
		const [x1, y1] = xy(w.x1, w.y1);
		const [x2, y2] = xy(w.x2, w.y2);
		const length = Math.hypot(x2 - x1, y2 - y1);
		if (length < 0.05) continue;
		const thick = Math.max((w.t || 4) * pixelM, 0.05);
		const angle = Math.atan2(y2 - y1, x2 - x1);
		const lp = placement(storeyPlacement, x1, y1, 0, angle);
		const c = add(`IFCCARTESIANPOINT(${list([num(length / 2), '0.'])})`);
		const dx = add('IFCDIRECTION((1.,0.))');
		const p2 = add(`IFCAXIS2PLACEMENT2D(${c},${dx})`);
		const profile = add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${p2},${num(length)},${num(thick)})`);
		const shape = extrude(profile, ceilingHeight);
		contained.push(add(`IFCWALL(${str(guid())},$,${str(`Wall ${contained.length + 1}`)},$,$,${lp},${shape},$,.STANDARD.)`));
	}

	rooms.forEach((r, i) => {
		const ring = r.polygon.map(([px, py]) => xy(px, py));
		if (ring.length < 3) return;
		const [ox, oy] = ring[0];
		const pts = [...ring, ring[0]].map(([x, y]) => add(`IFCCARTESIANPOINT(${list([num(x - ox), num(y - oy)])})`));
		const curve = add(`IFCPOLYLINE(${list(pts)})`);
		const profile = add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${curve})`);
		const shape = extrude(profile, ceilingHeight);
		const lp = placement(storeyPlacement, ox, oy, 0);
		const label = r.name || `Room ${i + 1}`;
		spaces.push(add(`IFCSPACE(${str(guid())},$,${str(label)},$,$,${lp},${shape},${str(label)},.ELEMENT.,.INTERNAL.,$)`));
	});

	if (contained.length) {
		add(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${str(guid())},$,'Storey contents',$,${list(contained)},${storey})`);
	}
	if (spaces.length) rel(storey, spaces, 'Storey to spaces');

	const head = [
		'ISO-10303-21;',
		'HEADER;',
		`FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');`,
		`FILE_NAME(${str(`${name}.ifc`)},${str(new Date().toISOString().slice(0, 19))},(''),(''),'three.ws','three.ws reality capture','');`,
		`FILE_SCHEMA(('IFC4'));`,
		'ENDSEC;',
		'DATA;',
	];
	return `${[...head, ...lines, 'ENDSEC;', 'END-ISO-10303-21;'].join('\n')}\n`;
}
