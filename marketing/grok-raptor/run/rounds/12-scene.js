// Raptor 3 - procedural, metres. Nozzle exit −Y, gimbal +Y.
// Contract: { object, update(t, dt), setExplode(k) }.

import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export default async function createEngine({ THREE, scene, renderer }) {
	// Sea-level Raptor: short curved bell, ~1.3 m exit, compact powerhead.
	const RT = 0.102;
	const RE = 0.66;
	const LN = 1.58;
	const EXIT_Y = 0.04;
	const THROAT_Y = EXIT_Y + LN;
	const JOINT_T = 0.52;
	const BARREL_R = 0.214;
	const CHAMBER_BOT = THROAT_Y - 0.02;
	const CHAMBER_TOP = THROAT_Y + 0.42;
	const BEARING_Y = CHAMBER_TOP + 0.72;

	const object = new THREE.Group();
	object.name = 'Raptor3';
	scene.add(object);

	const gimbal = new THREE.Group();
	gimbal.name = 'GimbalBlock';
	object.add(gimbal);
	const pivot = new THREE.Group();
	pivot.position.y = BEARING_Y;
	object.add(pivot);
	const swing = new THREE.Group();
	swing.position.y = -BEARING_Y;
	pivot.add(swing);

	const power = new THREE.Group();
	power.name = 'Powerhead';
	swing.add(power);
	const fuelPump = new THREE.Group();
	fuelPump.name = 'FuelTurbopump';
	swing.add(fuelPump);
	const oxPump = new THREE.Group();
	oxPump.name = 'OxTurbopump';
	swing.add(oxPump);
	const chamber = new THREE.Group();
	chamber.name = 'Chamber';
	swing.add(chamber);
	const nozzle = new THREE.Group();
	nozzle.name = 'Nozzle';
	swing.add(nozzle);

	function metal(roughness, opts = {}) {
		return new THREE.MeshStandardMaterial({
			color: 0xffffff,
			metalness: 1,
			roughness,
			vertexColors: true,
			envMapIntensity: opts.env ?? 1,
			side: opts.side ?? THREE.FrontSide,
		});
	}
	const machined = metal(0.38, { env: 0.8, side: THREE.DoubleSide });
	const bellMat = metal(0.4, { env: 0.95, side: THREE.DoubleSide });
	const innerMat = new THREE.MeshStandardMaterial({
		color: 0x6e452c,
		metalness: 0.88,
		roughness: 0.48,
		side: THREE.BackSide,
		emissive: 0x401808,
		emissiveIntensity: 0.28,
		envMapIntensity: 0.45,
	});
	const boreMat = new THREE.MeshStandardMaterial({
		color: 0x05060a,
		metalness: 0.25,
		roughness: 0.7,
		side: THREE.DoubleSide,
	});

	function tint(geo, hex) {
		const c = new THREE.Color(hex);
		const arr = new Float32Array(geo.attributes.position.count * 3);
		for (let i = 0; i < geo.attributes.position.count; i++) {
			arr[i * 3] = c.r;
			arr[i * 3 + 1] = c.g;
			arr[i * 3 + 2] = c.b;
		}
		geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
		return geo;
	}
	function baked(mesh, hex) {
		mesh.updateMatrix();
		const g = mesh.geometry.clone();
		g.applyMatrix4(mesh.matrix);
		return tint(g, hex);
	}
	function commit(parent, mat, geos, cast = true) {
		const g = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
		const mesh = new THREE.Mesh(g, mat);
		mesh.castShadow = cast;
		mesh.receiveShadow = true;
		parent.add(mesh);
		return mesh;
	}
	function lathe(pts, segs = 64) {
		return new THREE.LatheGeometry(pts, segs);
	}

	// Curved bell: fast expansion off the throat, then a shallow exit angle.
	function bellR(t) {
		// Exaggerated Rao bell so the bow reads at product-shot distance: fat mid-body, still opening at the lip.
		const u = THREE.MathUtils.clamp(t, 0, 1);
		const k = 1 - Math.pow(1 - u, 2.15);
		return RT + (RE - RT) * k;
	}
	function jacket(t) {
		return t < JOINT_T ? 0.04 * (1 - t * 0.4) : 0.011;
	}
	const cBlue = new THREE.Color('#93a8cc');
	const cGold = new THREE.Color('#e8b85a');
	const cStraw = new THREE.Color('#c67c38');
	const cBrown = new THREE.Color('#6b5144');
	const cDark = new THREE.Color('#5a5148');
	function bellColor(c, x, y, z) {
		if (y > THROAT_Y - 0.02) {
			c.set('#c5ccd4');
			return;
		}
		const t = THREE.MathUtils.clamp((THROAT_Y - y) / LN, 0, 1);
		const n = 0.5 + 0.5 * Math.sin(x * 6.5 + z * 5.5 + y * 2);
		const streak = 0.5 + 0.5 * Math.sin(Math.atan2(z, x) * 28);
		if (t < JOINT_T) {
			if (t < 0.12) c.copy(cBlue).lerp(cGold, t / 0.12);
			else if (t < 0.32) c.copy(cGold);
			else c.copy(cGold).lerp(cStraw, (t - 0.32) / 0.22);
			c.offsetHSL(0, 0, (n - 0.5) * 0.07 + (streak - 0.5) * 0.05);
		} else {
			const u = (t - JOINT_T) / (1 - JOINT_T);
			c.copy(cBrown).lerp(cDark, u);
			c.lerp(new THREE.Color('#4a4038'), n * 0.4);
			c.offsetHSL(0, 0, (n - 0.5) * 0.04);
		}
	}

	// --- one continuous outer bell, y monotonic so normals stay outward -----
	{
		const pts = [];
		const n = 56;
		for (let i = 0; i <= n; i++) {
			const t = i / n; // 0 throat (high y) → 1 exit (low y). Reverse so y increases.
			const tt = 1 - t;
			const y = THROAT_Y - tt * LN;
			let rad = bellR(tt) + jacket(tt);
			if (tt > 0.9) rad += 0.02 * ((tt - 0.9) / 0.1);
			pts.push(new THREE.Vector2(rad, y));
		}
		pts.push(new THREE.Vector2(RT + jacket(0) + 0.012, THROAT_Y + 0.012));
		pts.push(new THREE.Vector2(0.292, THROAT_Y + 0.028));
		pts.push(new THREE.Vector2(0.30, THROAT_Y + 0.078));
		const geo = lathe(pts, 96);
		const pos = geo.attributes.position;
		const col = new Float32Array(pos.count * 3);
		const c = new THREE.Color();
		for (let i = 0; i < pos.count; i++) {
			bellColor(c, pos.getX(i), pos.getY(i), pos.getZ(i));
			col[i * 3] = c.r;
			col[i * 3 + 1] = c.g;
			col[i * 3 + 2] = c.b;
		}
		geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
		const mesh = new THREE.Mesh(geo, bellMat);
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		nozzle.add(mesh);
	}
	// lip bead
	{
		const lip = new THREE.Mesh(new THREE.TorusGeometry(RE + 0.02, 0.016, 10, 72));
		lip.rotation.x = Math.PI / 2;
		lip.position.y = EXIT_Y + 0.004;
		commit(nozzle, bellMat, [baked(lip, 0x4a433c)]);
	}
	{
		const rings = [];
		for (const t of [0.62, 0.78, 0.92]) {
			const y = THROAT_Y - t * LN;
			const rad = bellR(t) + jacket(t) + 0.012;
			const ring = new THREE.Mesh(new THREE.TorusGeometry(rad, 0.007, 6, 56));
			ring.rotation.x = Math.PI / 2;
			ring.position.y = y;
			rings.push(baked(ring, 0x6a5e54));
		}
		commit(nozzle, bellMat, rings);
	}
	// hollow interior so the exit reads as an opening, not a solid cone
	{
		const pts = [];
		for (let i = 0; i <= 28; i++) {
			const t = 0.03 + (0.94 * i) / 28;
			pts.push(new THREE.Vector2(Math.max(0.04, bellR(t) - 0.01), THROAT_Y - t * LN));
		}
		pts.reverse();
		const inner = new THREE.Mesh(lathe(pts, 48), innerMat);
		inner.castShadow = false;
		nozzle.add(inner);
	}
	// coolant manifold on the upper jacket
	{
		const t = 0.14;
		const y = THROAT_Y - t * LN;
		const rad = bellR(t) + jacket(t) + 0.02;
		const ring = new THREE.Mesh(new THREE.TorusGeometry(rad, 0.02, 8, 48));
		ring.rotation.x = Math.PI / 2;
		ring.position.y = y;
		const geos = [baked(ring, 0xd7b56a)];
		for (let i = 0; i < 3; i++) {
			const a = (i / 3) * Math.PI * 2 + 0.8;
			const boss = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.026, 0.04, 10));
			const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
			boss.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
			boss.position.copy(dir).multiplyScalar(rad + 0.028);
			boss.position.y = y;
			geos.push(baked(boss, 0xd0d4da));
		}
		commit(nozzle, machined, geos);
	}
	const exitAnchor = new THREE.Object3D();
	exitAnchor.position.set(0, EXIT_Y, 0);
	nozzle.add(exitAnchor);
	const glowMat = new THREE.MeshBasicMaterial({
		color: 0x9eb6ff,
		transparent: true,
		opacity: 0.28,
		blending: THREE.AdditiveBlending,
		depthWrite: false,
		toneMapped: false,
		side: THREE.DoubleSide,
	});
	const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.46, 0.1, 28, 1, true), glowMat);
	glow.position.y = EXIT_Y + 0.055;
	nozzle.add(glow);

	// --- chamber: convergent + short barrel, overlapped onto the throat -----
	{
		const pts = [];
		const y0 = CHAMBER_BOT;
		const yB = THROAT_Y + 0.16;
		for (let i = 0; i <= 16; i++) {
			const u = i / 16;
			const s = u * u * (3 - 2 * u);
			const r = (RT + 0.05) + (BARREL_R - RT - 0.05) * Math.pow(s, 0.7);
			pts.push(new THREE.Vector2(r, y0 + (yB - y0) * u));
		}
		pts.push(new THREE.Vector2(BARREL_R, CHAMBER_TOP));
		const geos = [tint(lathe(pts, 64), 0xc8bfb2)];
		const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.318, 0.31, 0.05, 48));
		flange.position.y = THROAT_Y + 0.045;
		geos.push(baked(flange, 0xb7aea2));
		const topF = new THREE.Mesh(new THREE.CylinderGeometry(0.292, 0.292, 0.032, 40));
		topF.position.y = CHAMBER_TOP;
		geos.push(baked(topF, 0xb7aea2));
		const ign = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.03, 0.055, 12));
		ign.rotation.x = Math.PI / 2;
		ign.position.set(0.03, yB + 0.06, BARREL_R + 0.015);
		geos.push(baked(ign, 0xa8b0ba));
		commit(chamber, machined, geos);
		const face = new THREE.Mesh(
			new THREE.CircleGeometry(0.16, 32),
			new THREE.MeshStandardMaterial({
				color: 0xc4844a,
				metalness: 0.8,
				roughness: 0.42,
				emissive: 0x5a2810,
				emissiveIntensity: 0.4,
				side: THREE.DoubleSide,
			}),
		);
		face.rotation.x = Math.PI / 2;
		face.position.y = CHAMBER_TOP - 0.02;
		chamber.add(face);
	}

	// --- powerhead: compact bulb, not a tall vase ---------------------------
	{
		const y0 = CHAMBER_TOP - 0.04;
		const pts = [
			new THREE.Vector2(0.22, y0),
			new THREE.Vector2(0.25, y0 + 0.06),
			new THREE.Vector2(0.26, y0 + 0.16),
			new THREE.Vector2(0.22, y0 + 0.30),
			new THREE.Vector2(0.15, y0 + 0.42),
			new THREE.Vector2(0.10, BEARING_Y - 0.06),
		];
		const geos = [tint(lathe(pts, 64), 0xd5d8de)];
		const ball = new THREE.Mesh(new THREE.SphereGeometry(0.078, 28, 18));
		ball.position.y = BEARING_Y;
		geos.push(baked(ball, 0xf4f6f8));
		// main valves, hero-facing
		const v1 = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.13, 20));
		v1.rotation.x = Math.PI / 2;
		v1.position.set(0.04, y0 + 0.16, 0.28);
		geos.push(baked(v1, 0xd0d4da));
		const a1 = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.04, 0.07, 14));
		a1.position.set(0.04, y0 + 0.25, 0.28);
		geos.push(baked(a1, 0x9aa3ac));
		const v2 = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.1, 16));
		v2.rotation.x = Math.PI / 2;
		v2.position.set(-0.12, y0 + 0.1, 0.24);
		geos.push(baked(v2, 0xc4c8ce));
		commit(power, machined, geos);
	}
	const lugA = new THREE.Object3D();
	lugA.position.set(0.26, BEARING_Y - 0.28, 0.16);
	power.add(lugA);
	const lugB = new THREE.Object3D();
	lugB.position.set(0.16, BEARING_Y - 0.28, 0.26);
	power.add(lugB);

	// --- turbopumps --------------------------------------------------------
	function capsuleAlongX(r, length, hex) {
		const pts = [
			new THREE.Vector2(r * 0.55, -length / 2 - 0.02),
			new THREE.Vector2(r * 0.92, -length / 2 + 0.015),
			new THREE.Vector2(r, -length / 2 + 0.05),
			new THREE.Vector2(r, length / 2 - 0.04),
			new THREE.Vector2(r * 0.9, length / 2 + 0.01),
			new THREE.Vector2(r * 0.5, length / 2 + 0.03),
		];
		const g = lathe(pts, 36);
		g.rotateZ(Math.PI / 2);
		return tint(g, hex);
	}
	function buildPump(parent, side, opt) {
		const { r, length, y, z, flangeR } = opt;
		parent.position.set(side * 0.46, y, z);
		if (side < 0) parent.rotation.y = Math.PI;
		const geos = [capsuleAlongX(r, length, 0xd2d6dc)];
		// case split ring
		const split = new THREE.Mesh(new THREE.CylinderGeometry(r + 0.014, r + 0.014, 0.018, 24));
		split.rotation.z = Math.PI / 2;
		geos.push(baked(split, 0xb0b6be));
		// preburner can on top - faired, not a loose ball
		const pbPts = [
			new THREE.Vector2(r * 0.22, 0),
			new THREE.Vector2(r * 0.55, r * 0.25),
			new THREE.Vector2(r * 0.55, r * 1.05),
			new THREE.Vector2(r * 0.2, r * 1.22),
		];
		const pb = lathe(pbPts, 24);
		pb.translate(length * 0.18, 0, 0);
		geos.push(tint(pb, 0xd8dce2));
		// volute bulge under the housing
		const vol = new THREE.Mesh(new THREE.SphereGeometry(r * 0.55, 16, 12));
		vol.scale.set(1.35, 0.7, 0.95);
		vol.position.set(-0.02, -r * 0.62, r * 0.15);
		geos.push(baked(vol, 0xc8ccd3));
		// inlet elbow up to a vehicle flange
		const yLift = 0.42;
		const curve = new THREE.CubicBezierCurve3(
			new THREE.Vector3(-length * 0.02, r * 0.55, 0),
			new THREE.Vector3(-length * 0.08, r + 0.12, 0),
			new THREE.Vector3(0.02, yLift - 0.06, 0.02),
			new THREE.Vector3(0.04, yLift, 0.03),
		);
		geos.push(baked(new THREE.Mesh(new THREE.TubeGeometry(curve, 12, flangeR * 0.72, 12, false)), 0xd0d4da));
		const flange = new THREE.Mesh(new THREE.CylinderGeometry(flangeR * 1.15, flangeR, 0.028, 20));
		flange.position.set(0.04, yLift, 0.03);
		flange.rotation.z = -0.35;
		geos.push(baked(flange, 0xe4e7ec));
		const neck = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.42, r * 0.5, 0.08, 16));
		neck.rotation.z = Math.PI / 2;
		neck.position.x = -length / 2 - 0.02;
		geos.push(baked(neck, 0xc5cad1));
		commit(parent, machined, geos);
		const bore = new THREE.Mesh(new THREE.CircleGeometry(flangeR * 0.72, 18), boreMat);
		bore.position.set(0.04, yLift, 0.03);
		bore.rotation.z = -0.35;
		bore.rotateX(-Math.PI / 2);
		bore.translateY(0.016);
		parent.add(bore);
	}
	buildPump(fuelPump, 1, { r: 0.135, length: 0.40, y: CHAMBER_TOP + 0.16, z: 0.08, flangeR: 0.11 });
	buildPump(oxPump, -1, { r: 0.118, length: 0.34, y: CHAMBER_TOP + 0.02, z: -0.06, flangeR: 0.092 });

	// --- gimbal block ------------------------------------------------------
	{
		const geos = [];
		const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.145, 0.09, 28));
		sock.position.y = BEARING_Y + 0.02;
		geos.push(baked(sock, 0xd0d4da));
		const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.58, 16));
		beam.rotation.z = Math.PI / 2;
		beam.position.y = BEARING_Y + 0.1;
		geos.push(baked(beam, 0xc8ccd3));
		const beamZ = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.46, 16));
		beamZ.rotation.x = Math.PI / 2;
		beamZ.position.y = BEARING_Y + 0.1;
		geos.push(baked(beamZ, 0xc8ccd3));
		const hat = [
			new THREE.Vector2(0.07, BEARING_Y + 0.13),
			new THREE.Vector2(0.15, BEARING_Y + 0.15),
			new THREE.Vector2(0.152, BEARING_Y + 0.22),
			new THREE.Vector2(0.06, BEARING_Y + 0.24),
		];
		geos.push(tint(lathe(hat, 32), 0xe0e3e8));
		commit(gimbal, machined, geos);
	}
	const clevisA = new THREE.Object3D();
	clevisA.position.set(0.28, BEARING_Y + 0.08, 0.1);
	gimbal.add(clevisA);
	const clevisB = new THREE.Object3D();
	clevisB.position.set(0.1, BEARING_Y + 0.08, 0.24);
	gimbal.add(clevisB);

	function makeActuator() {
		const geo = new THREE.CylinderGeometry(0.024, 0.028, 0.32, 14);
		tint(geo, 0xb4bac2);
		const mesh = new THREE.Mesh(geo, machined);
		mesh.castShadow = true;
		mesh.userData.len = 0.32;
		object.add(mesh);
		return mesh;
	}
	const actA = makeActuator();
	const actB = makeActuator();

	// --- plume -------------------------------------------------------------
	const plume = new THREE.Group();
	scene.add(plume);
	function plumeMat(color, opacity) {
		return new THREE.MeshBasicMaterial({
			color,
			transparent: true,
			opacity,
			blending: THREE.AdditiveBlending,
			depthWrite: false,
			toneMapped: false,
			side: THREE.DoubleSide,
		});
	}
	function plumeShell(r0, r1, len, color, opacity) {
		const pts = [];
		for (let i = 0; i <= 18; i++) {
			const t = i / 18;
			const neck = Math.exp(-t * 2.2);
			const pinch = 1 - 0.08 * Math.sin(Math.min(1, t * 1.8) * Math.PI);
			pts.push(new THREE.Vector2(Math.max(0.025, (r1 + (r0 - r1) * neck) * pinch), -0.02 - t * len));
		}
		const mesh = new THREE.Mesh(new THREE.LatheGeometry(pts, 32), plumeMat(color, opacity));
		plume.add(mesh);
		return mesh;
	}
	// narrower than the 0.66 exit so the lip stays visible
	const sheath = plumeShell(0.5, 0.22, 1.5, 0x8040ff, 0.55);
	const mid = plumeShell(0.32, 0.1, 1.2, 0x4060ff, 0.48);
	const core = plumeShell(0.09, 0.03, 1.15, 0xdbe7ff, 0.55);
	const diamonds = [];
	for (let i = 0; i < 4; i++) {
		const rad = 0.26 - i * 0.04;
		const h = 0.1 - i * 0.012;
		const pts = [];
		for (let k = 0; k <= 8; k++) {
			const t = k / 8;
			pts.push(new THREE.Vector2(Math.sin(t * Math.PI) * rad, (t - 0.5) * h));
		}
		const mat = plumeMat(i === 0 ? 0xf2f7ff : 0x9ec4ff, 0.85 - i * 0.15);
		const d = new THREE.Mesh(new THREE.LatheGeometry(pts, 20), mat);
		d.scale.set(1.15, 0.35, 1.15);
		d.position.y = -0.14 - i * 0.26;
		d.userData.baseOp = mat.opacity;
		plume.add(d);
		diamonds.push(d);
	}

	// --- lights / env ------------------------------------------------------
	renderer.setPixelRatio(1);
	const pmrem = new THREE.PMREMGenerator(renderer);
	pmrem._cubeSize = 16;
	scene.environment = pmrem.fromScene(new RoomEnvironment(), 0).texture;
	pmrem.dispose();
	if ('environmentIntensity' in scene) scene.environmentIntensity = 0.72;
	scene.background = new THREE.Color(0x07090e);

	const key = new THREE.DirectionalLight(0xfff2e4, 2.8);
	key.position.set(2.8, 5.5, 3.4);
	key.castShadow = true;
	key.shadow.mapSize.set(512, 512);
	key.shadow.camera.near = 0.5;
	key.shadow.camera.far = 16;
	key.shadow.camera.left = -2.2;
	key.shadow.camera.right = 2.2;
	key.shadow.camera.top = 2.2;
	key.shadow.camera.bottom = -2.2;
	key.shadow.bias = -0.0003;
	key.shadow.normalBias = 0.02;
	key.target.position.set(0, 1.4, 0);
	scene.add(key, key.target);
	const rim = new THREE.DirectionalLight(0xc5d6ff, 1.9);
	rim.position.set(-3.2, 2.6, -2.4);
	rim.target.position.set(0, 1.3, 0);
	scene.add(rim, rim.target);
	const kicker = new THREE.DirectionalLight(0xffe4c8, 0.7);
	kicker.position.set(1.2, -1.6, 2.4);
	kicker.target.position.set(0, 0.5, 0);
	scene.add(kicker, kicker.target);

	// shadow catcher sits below the plume so it never hides the exhaust
	// No ground disc in frame - it was cropping the bell and the plume.

	const parts = [];
	function register(obj, ex, ey, ez, rx = 0, ry = 0, rz = 0) {
		obj.userData.basePos = obj.position.clone();
		obj.userData.baseRot = new THREE.Euler(obj.rotation.x, obj.rotation.y, obj.rotation.z);
		obj.userData.expPos = new THREE.Vector3(ex, ey, ez);
		obj.userData.expRot = new THREE.Vector3(rx, ry, rz);
		parts.push(obj);
	}
	chamber.position.y = -0.07;
	power.position.y = -0.07;
	gimbal.position.y = -0.07;
	fuelPump.position.y -= 0.07;
	oxPump.position.y -= 0.07;
	register(gimbal, 0, 0.42, 0);
	register(power, 0, 0.12, 0);
	register(fuelPump, 0.42, 0.28, 0.38, 0, 0.4, -0.35);
	register(oxPump, -0.4, 0.12, -0.36, 0, -0.35, 0.3);
	register(chamber, 0, -0.26, 0);
	register(nozzle, 0, -0.46, 0);

	let explodeK = 0;
	const tmpA = new THREE.Vector3();
	const tmpB = new THREE.Vector3();
	const yAxis = new THREE.Vector3(0, 1, 0);
	function placeActuator(mesh, topObj, botObj) {
		topObj.getWorldPosition(tmpA);
		botObj.getWorldPosition(tmpB);
		object.worldToLocal(tmpA);
		object.worldToLocal(tmpB);
		const dir = tmpB.clone().sub(tmpA);
		const len = dir.length();
		if (len < 1e-4) return;
		mesh.position.copy(tmpA).addScaledVector(dir, 0.5);
		mesh.quaternion.setFromUnitVectors(yAxis, dir.clone().multiplyScalar(1 / len));
		mesh.scale.set(1, len / mesh.userData.len, 1);
	}
	function setExplode(k) {
		explodeK = THREE.MathUtils.clamp(k, 0, 1);
		for (const obj of parts) {
			obj.position.copy(obj.userData.basePos).addScaledVector(obj.userData.expPos, explodeK);
			obj.rotation.set(
				obj.userData.baseRot.x + obj.userData.expRot.x * explodeK,
				obj.userData.baseRot.y + obj.userData.expRot.y * explodeK,
				obj.userData.baseRot.z + obj.userData.expRot.z * explodeK,
			);
		}
		actA.visible = explodeK < 0.05;
		actB.visible = explodeK < 0.05;
	}
	function update(t) {
		pivot.rotation.x = Math.sin(t * 0.4) * 0.055;
		pivot.rotation.z = Math.sin(t * 0.26 + 0.6) * 0.04;
		exitAnchor.getWorldPosition(plume.position);
		exitAnchor.getWorldQuaternion(plume.quaternion);
		const flick = 0.88 + 0.12 * Math.sin(t * 27);
		sheath.material.opacity = 0.32 * flick;
		mid.material.opacity = 0.48 * flick;
		core.material.opacity = 0.7 * (0.9 + 0.1 * Math.sin(t * 40));
		glowMat.opacity = 0.22 + 0.08 * Math.sin(t * 33);
		for (let i = 0; i < diamonds.length; i++) {
			diamonds[i].material.opacity = diamonds[i].userData.baseOp * (0.72 + 0.28 * Math.sin(t * 22 - i));
		}
		if (explodeK < 0.05) {
			placeActuator(actA, clevisA, lugA);
			placeActuator(actB, clevisB, lugB);
		}
	}
	setExplode(0);
	update(0);
	return { object, update, setExplode };
}
