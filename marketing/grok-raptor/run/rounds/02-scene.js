// Raptor 3 - procedural, metres. Exit down (−Y), gimbal up.
// { object, update(t, dt), setExplode(k) }.
// Kept to a handful of materials and merged meshes so the software renderer can finish.

import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export default async function createEngine({ THREE, scene, renderer }) {
	const RT = 0.104;
	const RE = 0.655;
	const LN = 1.50;
	const EXIT_Y = 0.08;
	const THROAT_Y = EXIT_Y + LN; // 1.58
	const THETA_N = 33 * Math.PI / 180;
	const THETA_E = 8 * Math.PI / 180;
	const JOINT_T = 0.58;
	const BARREL_R = 0.228;
	const BARREL_BOT = THROAT_Y + 0.20;
	const CHAMBER_TOP = BARREL_BOT + 0.32; // ~2.10
	const BEARING_Y = 3.12;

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

	const white = new THREE.Color(0xffffff);
	function makeMetal(roughness, env = 1) {
		return new THREE.MeshStandardMaterial({
			color: 0xffffff,
			metalness: 1,
			roughness,
			vertexColors: true,
			envMapIntensity: env,
			roughness: roughness,
		});
	}
	const polished = makeMetal(0.2, 1.15);
	const warmMetal = makeMetal(0.34, 1.0);
	const regenMat = makeMetal(0.32, 1.05);
	const extMat = makeMetal(0.56, 0.8);
	const innerMat = new THREE.MeshStandardMaterial({
		color: 0x8a5a38,
		metalness: 0.9,
		roughness: 0.46,
		side: THREE.BackSide,
		envMapIntensity: 0.55,
		emissive: 0x3a1a08,
		emissiveIntensity: 0.22,
	});
	const boreMat = new THREE.MeshStandardMaterial({
		color: 0x07080c,
		metalness: 0.4,
		roughness: 0.6,
		side: THREE.DoubleSide,
	});

	function tint(geo, hex) {
		const c = new THREE.Color(hex);
		const n = geo.attributes.position.count;
		const arr = new Float32Array(n * 3);
		for (let i = 0; i < n; i++) {
			arr[i * 3] = c.r;
			arr[i * 3 + 1] = c.g;
			arr[i * 3 + 2] = c.b;
		}
		geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
		return geo;
	}
	function paintFn(geo, fn) {
		const pos = geo.attributes.position;
		const arr = new Float32Array(pos.count * 3);
		const c = new THREE.Color();
		for (let i = 0; i < pos.count; i++) {
			fn(c, pos.getX(i), pos.getY(i), pos.getZ(i));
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
		if (!geos.length) return null;
		const g = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
		const mesh = new THREE.Mesh(g, mat);
		mesh.castShadow = cast;
		mesh.receiveShadow = true;
		parent.add(mesh);
		return mesh;
	}
	function lathe(pts, segs = 72) {
		return new THREE.LatheGeometry(pts, segs, -Math.PI / 2, Math.PI * 2);
	}

	// Rao-like cubic bell. t=0 throat, t=1 exit.
	const ax1 = 0.28 * LN;
	const ar1 = RT + Math.tan(THETA_N) * ax1;
	const ax2 = 0.66 * LN;
	const ar2 = RE - Math.tan(THETA_E) * (LN - ax2);
	function bellPoint(t) {
		const u = 1 - t;
		const r = u * u * u * RT + 3 * u * u * t * ar1 + 3 * u * t * t * ar2 + t * t * t * RE;
		const x = 3 * u * u * t * ax1 + 3 * u * t * t * ax2 + t * t * t * LN;
		return { r, y: THROAT_Y - x, t };
	}
	function jacket(t) {
		return t < JOINT_T ? 0.042 * (1 - t * 0.45) : 0.012;
	}
	const jointY = bellPoint(JOINT_T).y;

	const cBlue = new THREE.Color('#8aa4c8');
	const cGold = new THREE.Color('#e4b45c');
	const cStraw = new THREE.Color('#c67d3a');
	const cBrown = new THREE.Color('#6a5044');
	const cExt = new THREE.Color('#4e463f');
	const cExit = new THREE.Color('#2c2926');

	function regenColor(c, x, y, z) {
		const t = THREE.MathUtils.clamp((THROAT_Y - y) / LN, 0, 1);
		const n = Math.sin(x * 17 + y * 9 + z * 13) * 0.5 + 0.5;
		if (t < 0.14) c.copy(cBlue).lerp(cGold, t / 0.14);
		else if (t < 0.36) c.copy(cGold);
		else c.copy(cGold).lerp(cStraw, (t - 0.36) / 0.24);
		c.offsetHSL(0, 0, (n - 0.5) * 0.08);
	}
	function extColor(c, x, y, z) {
		const t = THREE.MathUtils.clamp((THROAT_Y - y) / LN, 0, 1);
		const u = (t - JOINT_T) / (1 - JOINT_T);
		const n = Math.sin(x * 8 + z * 8 + y * 3) * 0.5 + 0.5;
		c.copy(cBrown).lerp(cExit, u);
		c.lerp(cExt, n * 0.45);
		c.offsetHSL(0, 0, (n - 0.5) * 0.05);
	}

	function bellSurface(tLo, tHi, colorFn, segs = 96) {
		const pts = [];
		const n = 42;
		let prev = tHi;
		for (let i = 0; i <= n; i++) {
			const t = tHi - ((tHi - tLo) * i) / n;
			if (prev > JOINT_T && t <= JOINT_T) {
				const j = bellPoint(JOINT_T);
				const base = j.r + jacket(JOINT_T);
				pts.push(new THREE.Vector2(base + 0.004, j.y - 0.012));
				pts.push(new THREE.Vector2(base + 0.042, j.y - 0.006));
				pts.push(new THREE.Vector2(base + 0.044, j.y + 0.03));
				pts.push(new THREE.Vector2(base + 0.008, j.y + 0.038));
			}
			const p = bellPoint(Math.min(1, Math.max(0, t)));
			pts.push(new THREE.Vector2(p.r + jacket(t), p.y));
			prev = t;
		}
		const geo = lathe(pts, segs);
		return paintFn(geo, colorFn);
	}

	// --- nozzle: regen jacket (gold / blue heat tint) + radiative skirt ------
	const regenGeo = bellSurface(0.0, JOINT_T + 0.01, regenColor, 96);
	// throat flange baked into a short extra lathe so the barrel joint reads
	{
		const y = THROAT_Y + 0.015;
		const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.292, 0.286, 0.046, 64), regenMat);
		flange.position.y = y;
		const g = baked(flange, 0xc8b49a);
		commit(nozzle, regenMat, [regenGeo, g]);
	}
	commit(nozzle, extMat, [bellSurface(JOINT_T - 0.008, 1, extColor, 96)]);
	// round lip
	{
		const lip = new THREE.Mesh(new THREE.TorusGeometry(RE + 0.01, 0.013, 10, 64), extMat);
		lip.rotation.x = Math.PI / 2;
		lip.position.y = EXIT_Y + 0.002;
		commit(nozzle, extMat, [baked(lip, 0x3a342f)]);
	}
	// stiffening hoops + coolant manifold, merged per material via small commits (few draws)
	{
		const geos = [];
		for (const t of [0.76, 0.9]) {
			const p = bellPoint(t);
			const ring = new THREE.Mesh(new THREE.TorusGeometry(p.r + jacket(t) + 0.01, 0.008, 6, 48));
			ring.rotation.x = Math.PI / 2;
			ring.position.y = p.y;
			geos.push(baked(ring, 0x5a5048));
		}
		commit(nozzle, extMat, geos);
		const m = bellPoint(0.12);
		const man = new THREE.Mesh(new THREE.TorusGeometry(m.r + jacket(0.12) + 0.022, 0.022, 8, 56));
		man.rotation.x = Math.PI / 2;
		man.position.y = m.y;
		const bosses = [baked(man, 0xd4b06a)];
		for (let i = 0; i < 4; i++) {
			const a = (i / 4) * Math.PI * 2 + 0.5;
			const boss = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 0.046, 12));
			const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
			boss.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
			boss.position.copy(dir).multiplyScalar(m.r + jacket(0.12) + 0.04);
			boss.position.y = m.y;
			bosses.push(baked(boss, 0xd0d4da));
		}
		commit(nozzle, polished, bosses);
	}
	// hollow interior
	{
		const pts = [];
		for (let i = 0; i <= 36; i++) {
			const t = 0.02 + (0.96 * i) / 36;
			const p = bellPoint(t);
			pts.push(new THREE.Vector2(Math.max(0.03, p.r - 0.006), p.y));
		}
		pts.reverse();
		const inner = new THREE.Mesh(lathe(pts, 64), innerMat);
		inner.castShadow = false;
		inner.receiveShadow = false;
		nozzle.add(inner);
	}
	const exitAnchor = new THREE.Object3D();
	exitAnchor.position.set(0, EXIT_Y, 0);
	nozzle.add(exitAnchor);

	const glowMat = new THREE.MeshBasicMaterial({
		color: 0x8eb0ff,
		transparent: true,
		opacity: 0.2,
		blending: THREE.AdditiveBlending,
		depthWrite: false,
		toneMapped: false,
		side: THREE.DoubleSide,
	});
	const innerGlow = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.48, 0.12, 32, 1, true), glowMat);
	innerGlow.position.y = EXIT_Y + 0.07;
	nozzle.add(innerGlow);

	// bolt sparkle on the throat flange - one instanced mesh, shared polished shader via standard mat without vc? 
	// skip extra shader: color the instances by using the regen material is wrong (needs vertex colors on the geo).
	{
		const head = new THREE.CylinderGeometry(0.012, 0.012, 0.01, 6);
		tint(head, 0xb7bdc6);
		const bolts = new THREE.InstancedMesh(head, regenMat, 32);
		const m4 = new THREE.Matrix4();
		const q = new THREE.Quaternion();
		const p = new THREE.Vector3();
		const s = new THREE.Vector3(1, 1, 1);
		for (let i = 0; i < 32; i++) {
			const a = (i / 32) * Math.PI * 2;
			p.set(Math.cos(a) * 0.268, THROAT_Y + 0.02, Math.sin(a) * 0.268);
			q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
			m4.compose(p, q, s);
			bolts.setMatrixAt(i, m4);
		}
		bolts.instanceMatrix.needsUpdate = true;
		bolts.castShadow = false;
		nozzle.add(bolts);
	}

	// --- chamber -----------------------------------------------------------
	{
		const pts = [];
		const y0 = THROAT_Y + 0.05;
		for (let i = 0; i <= 18; i++) {
			const u = i / 18;
			const s = u * u * (3 - 2 * u);
			const r = RT + 0.06 + (BARREL_R - RT - 0.06) * Math.pow(s, 0.75);
			pts.push(new THREE.Vector2(r, y0 + (BARREL_BOT - y0) * u));
		}
		pts.push(new THREE.Vector2(BARREL_R, CHAMBER_TOP));
		const geos = [tint(lathe(pts, 64), 0xc4bbae)];
		const dome = new THREE.Mesh(new THREE.SphereGeometry(BARREL_R, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2));
		dome.position.y = CHAMBER_TOP;
		geos.push(baked(dome, 0xd2d6dc));
		const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.30, 0.036, 48));
		flange.position.y = CHAMBER_TOP + 0.01;
		geos.push(baked(flange, 0xb7b1a6));
		// torch igniter
		const ign = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.034, 0.07, 16));
		ign.rotation.x = Math.PI / 2;
		ign.position.set(0.02, BARREL_BOT + 0.1, BARREL_R + 0.02);
		geos.push(baked(ign, 0xaeb6c0));
		const cap = new THREE.Mesh(new THREE.SphereGeometry(0.024, 14, 10));
		cap.position.set(0.02, BARREL_BOT + 0.1, BARREL_R + 0.055);
		geos.push(baked(cap, 0xd8dce2));
		commit(chamber, warmMetal, geos);
		// injector face (no texture - keeps the shader count down)
		const face = new THREE.Mesh(
			new THREE.CircleGeometry(0.175, 40),
			new THREE.MeshStandardMaterial({ color: 0xb8733a, metalness: 0.85, roughness: 0.4, emissive: 0x4a220c, emissiveIntensity: 0.35, side: THREE.DoubleSide }),
		);
		face.rotation.x = Math.PI / 2;
		face.position.y = CHAMBER_TOP - 0.03;
		face.castShadow = false;
		chamber.add(face);
	}

	// --- powerhead ---------------------------------------------------------
	{
		const pts = [
			new THREE.Vector2(0.20, CHAMBER_TOP - 0.02),
			new THREE.Vector2(0.255, CHAMBER_TOP + 0.05),
			new THREE.Vector2(0.30, 2.40),
			new THREE.Vector2(0.312, 2.56),
			new THREE.Vector2(0.29, 2.70),
			new THREE.Vector2(0.23, 2.86),
			new THREE.Vector2(0.16, 2.98),
			new THREE.Vector2(0.11, 3.06),
		];
		const geos = [tint(lathe(pts, 72), 0xd4d8de)];
		const ped = [
			new THREE.Vector2(0.12, 3.02),
			new THREE.Vector2(0.095, 3.08),
			new THREE.Vector2(0.078, BEARING_Y - 0.05),
		];
		geos.push(tint(lathe(ped, 40), 0xc8ccd2));
		const ball = new THREE.Mesh(new THREE.SphereGeometry(0.084, 36, 24));
		ball.position.y = BEARING_Y;
		geos.push(baked(ball, 0xf2f4f8));
		// valves on the hero-facing side
		function addValve(x, y, z, scale, hex) {
			const body = new THREE.Mesh(new THREE.CylinderGeometry(0.05 * scale, 0.05 * scale, 0.14 * scale, 24));
			body.rotation.x = Math.PI / 2;
			body.position.set(x, y, z);
			geos.push(baked(body, hex));
			const act = new THREE.Mesh(new THREE.CylinderGeometry(0.034 * scale, 0.038 * scale, 0.08 * scale, 18));
			act.position.set(x, y + 0.085 * scale, z);
			geos.push(baked(act, 0x9aa3ad));
		}
		addValve(0.05, 2.46, 0.30, 1.15, 0xd0d4da);
		addValve(-0.14, 2.34, 0.24, 0.82, 0xc2c6cc);
		// ribs
		for (let i = 0; i < 4; i++) {
			const a = (i * Math.PI) / 2 + Math.PI / 5;
			const rib = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.28, 0.07));
			rib.position.set(Math.sin(a) * 0.11, 2.92, Math.cos(a) * 0.11);
			rib.rotation.y = -a;
			geos.push(baked(rib, 0xc5cad1));
		}
		commit(power, polished, geos);
	}
	const lugA = new THREE.Object3D();
	lugA.position.set(Math.sin(0.2) * 0.30, 2.76, Math.cos(0.2) * 0.30);
	power.add(lugA);
	const lugB = new THREE.Object3D();
	lugB.position.set(Math.sin(1.35) * 0.30, 2.76, Math.cos(1.35) * 0.30);
	power.add(lugB);

	// --- turbopumps (methane larger / higher, oxygen smaller / lower) -------
	function buildPump(parent, side, opt) {
		const { r, length, y, z, flangeR } = opt;
		parent.position.set(side * 0.50, y, z);
		if (side < 0) parent.rotation.y = Math.PI;
		const geos = [];
		const shell = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.97, length, 36));
		shell.rotation.z = Math.PI / 2;
		geos.push(baked(shell, 0xd0d4da));
		for (const sx of [-1, 1]) {
			const cap = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 16));
			cap.position.x = (sx * length) / 2;
			geos.push(baked(cap, 0xd0d4da));
		}
		const split = new THREE.Mesh(new THREE.CylinderGeometry(r + 0.016, r + 0.016, 0.02, 28));
		split.rotation.z = Math.PI / 2;
		geos.push(baked(split, 0xb4bac2));
		const vol = new THREE.Mesh(new THREE.SphereGeometry(r * 0.7, 20, 14));
		vol.scale.set(1.2, 0.78, 1.0);
		vol.position.set(0.02, -r * 0.7, r * 0.2);
		geos.push(baked(vol, 0xc8ccd4));
		// preburner integrated on top of the turbine end
		const pb = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.58, r * 0.66, r * 1.05, 24));
		pb.position.set(length * 0.22, r * 0.9, 0);
		geos.push(baked(pb, 0xd8dce3));
		const dome = new THREE.Mesh(new THREE.SphereGeometry(r * 0.58, 20, 12));
		dome.position.set(length * 0.22, r * 0.9 + r * 0.62, 0);
		geos.push(baked(dome, 0xc0c5cc));
		// inlet elbow to an upward flange - the vehicle interface
		const yLift = 3.04 - y;
		const curve = new THREE.CubicBezierCurve3(
			new THREE.Vector3(-length * 0.12, r * 0.45, 0),
			new THREE.Vector3(-length * 0.2, r + 0.16, 0.01),
			new THREE.Vector3(-0.02, yLift - 0.1, 0.02),
			new THREE.Vector3(0.02, yLift, 0.01),
		);
		const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, flangeR * 0.58, 12, false));
		geos.push(baked(tube, 0xd0d4da));
		const flange = new THREE.Mesh(new THREE.CylinderGeometry(flangeR, flangeR * 0.96, 0.026, 24));
		flange.position.set(0.02, yLift, 0.01);
		geos.push(baked(flange, 0xe0e3e8));
		const neck = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.5, r * 0.58, 0.09, 20));
		neck.rotation.z = Math.PI / 2;
		neck.position.x = -length / 2 - 0.03;
		geos.push(baked(neck, 0xc5cad1));
		commit(parent, polished, geos);
		const bore = new THREE.Mesh(new THREE.CircleGeometry(flangeR * 0.68, 20), boreMat);
		bore.rotation.x = -Math.PI / 2;
		bore.position.set(0.02, yLift + 0.015, 0.01);
		parent.add(bore);
	}
	buildPump(fuelPump, 1, { r: 0.125, length: 0.34, y: 2.58, z: 0.14, flangeR: 0.10 });
	buildPump(oxPump, -1, { r: 0.108, length: 0.30, y: 2.36, z: -0.12, flangeR: 0.084 });

	// --- gimbal block ------------------------------------------------------
	{
		const geos = [];
		const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.155, 0.1, 32));
		sock.position.y = BEARING_Y + 0.03;
		geos.push(baked(sock, 0xd0d4da));
		const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.62, 16));
		beam.rotation.z = Math.PI / 2;
		beam.position.y = BEARING_Y + 0.11;
		geos.push(baked(beam, 0xc8ccd3));
		const beamZ = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.46, 16));
		beamZ.rotation.x = Math.PI / 2;
		beamZ.position.y = BEARING_Y + 0.11;
		geos.push(baked(beamZ, 0xc8ccd3));
		const hatPts = [
			new THREE.Vector2(0.09, BEARING_Y + 0.15),
			new THREE.Vector2(0.168, BEARING_Y + 0.17),
			new THREE.Vector2(0.17, BEARING_Y + 0.24),
			new THREE.Vector2(0.08, BEARING_Y + 0.26),
		];
		geos.push(tint(lathe(hatPts, 40), 0xe2e5ea));
		// clevis plates
		for (const angle of [0.2, 1.35]) {
			for (const s of [-1, 1]) {
				const plate = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.09, 0.014));
				plate.position.set(Math.sin(angle) * 0.36, BEARING_Y + 0.08, Math.cos(angle) * 0.36);
				plate.position.x += Math.cos(angle) * s * 0.026;
				plate.position.z += -Math.sin(angle) * s * 0.026;
				plate.rotation.y = angle;
				geos.push(baked(plate, 0xd5d9df));
			}
		}
		commit(gimbal, polished, geos);
	}
	const clevisA = new THREE.Object3D();
	clevisA.position.set(Math.sin(0.2) * 0.36, BEARING_Y + 0.06, Math.cos(0.2) * 0.36);
	gimbal.add(clevisA);
	const clevisB = new THREE.Object3D();
	clevisB.position.set(Math.sin(1.35) * 0.36, BEARING_Y + 0.06, Math.cos(1.35) * 0.36);
	gimbal.add(clevisB);

	function makeActuator() {
		const mesh = new THREE.Mesh(
			new THREE.CylinderGeometry(0.026, 0.03, 0.36, 16),
			polished,
		);
		// polished requires vertex colors - paint the cylinder
		tint(mesh.geometry, 0xb4bac3);
		mesh.castShadow = true;
		mesh.userData.len = 0.36;
		object.add(mesh);
		return mesh;
	}
	const actA = makeActuator();
	const actB = makeActuator();

	// --- plume (scene-level so it does not change the camera frame) --------
	const plume = new THREE.Group();
	scene.add(plume);
	function plumeMat(color, opacity) {
		const m = new THREE.MeshBasicMaterial({
			color,
			transparent: true,
			opacity,
			blending: THREE.AdditiveBlending,
			depthWrite: false,
			toneMapped: false,
			side: THREE.DoubleSide,
		});
		return m;
	}
	function plumeShell(r0, r1, len, color, opacity) {
		const pts = [];
		for (let i = 0; i <= 22; i++) {
			const t = i / 22;
			const neck = Math.exp(-t * 2.4);
			const pinch = 1 - 0.1 * Math.sin(Math.min(1, t * 2) * Math.PI);
			const r = (r1 + (r0 - r1) * neck) * pinch * (1 - t * 0.2);
			pts.push(new THREE.Vector2(Math.max(0.02, r), -0.025 - t * len));
		}
		const mesh = new THREE.Mesh(new THREE.LatheGeometry(pts, 40), plumeMat(color, opacity));
		plume.add(mesh);
		return mesh;
	}
	const sheath = plumeShell(0.44, 0.16, 1.7, 0x7048ff, 0.16);
	const mid = plumeShell(0.26, 0.07, 1.35, 0x3d78ff, 0.3);
	const core = plumeShell(0.1, 0.03, 1.5, 0xd0e4ff, 0.55);
	const diamonds = [];
	for (let i = 0; i < 4; i++) {
		const h = 0.16 - i * 0.02;
		const rad = 0.22 - i * 0.035;
		const pts = [];
		for (let k = 0; k <= 10; k++) {
			const t = k / 10;
			pts.push(new THREE.Vector2(Math.sin(t * Math.PI) * rad, (t - 0.5) * h));
		}
		const mat = plumeMat(i === 0 ? 0xf7fbff : 0xb7d2ff, 0.62 - i * 0.12);
		const d = new THREE.Mesh(new THREE.LatheGeometry(pts, 24), mat);
		d.position.y = -0.2 - i * 0.36;
		d.userData.baseOp = mat.opacity;
		plume.add(d);
		diamonds.push(d);
	}

	// --- lighting ----------------------------------------------------------
	renderer.setPixelRatio(1);
	const pmrem = new THREE.PMREMGenerator(renderer);
	pmrem._cubeSize = 16;
	pmrem.cubeSize = 16;
	const envScene = new RoomEnvironment();
	scene.environment = pmrem.fromScene(envScene, 0).texture;
	pmrem.dispose();
	if ('environmentIntensity' in scene) scene.environmentIntensity = 1.1;

	scene.background = new THREE.Color(0x080a10);

	const key = new THREE.DirectionalLight(0xfff3e6, 2.5);
	key.position.set(3.2, 6.4, 3.6);
	key.castShadow = true;
	key.shadow.mapSize.set(512, 512);
	key.shadow.camera.near = 1;
	key.shadow.camera.far = 18;
	key.shadow.camera.left = -2.4;
	key.shadow.camera.right = 2.4;
	key.shadow.camera.top = 2.4;
	key.shadow.camera.bottom = -2.4;
	key.shadow.bias = -0.0004;
	key.shadow.normalBias = 0.02;
	key.target.position.set(0, 1.5, 0);
	scene.add(key, key.target);

	const rim = new THREE.DirectionalLight(0xc9d7ff, 1.7);
	rim.position.set(-3.6, 3.2, -2.6);
	rim.target.position.set(0, 1.4, 0);
	scene.add(rim, rim.target);

	const kicker = new THREE.DirectionalLight(0xffe8d2, 0.85);
	kicker.position.set(1.4, -1.8, 2.8);
	kicker.target.position.set(0, 0.6, 0);
	scene.add(kicker, kicker.target);

	const floor = new THREE.Mesh(
		new THREE.CircleGeometry(4.5, 40),
		new THREE.MeshStandardMaterial({ color: 0x12141a, metalness: 0.65, roughness: 0.42, envMapIntensity: 0.55 }),
	);
	floor.rotation.x = -Math.PI / 2;
	floor.receiveShadow = true;
	scene.add(floor);

	// --- explode / animate -------------------------------------------------
	const parts = [];
	function register(obj, ex, ey, ez, rx = 0, ry = 0, rz = 0) {
		obj.userData.basePos = obj.position.clone();
		obj.userData.baseRot = new THREE.Euler(obj.rotation.x, obj.rotation.y, obj.rotation.z);
		obj.userData.expPos = new THREE.Vector3(ex, ey, ez);
		obj.userData.expRot = new THREE.Vector3(rx, ry, rz);
		parts.push(obj);
	}
	register(gimbal, 0, 0.46, 0);
	register(power, 0, 0.14, 0);
	register(fuelPump, 0.34, 0.24, 0.05, 0, 0, -0.18);
	register(oxPump, -0.32, 0.06, -0.04, 0, 0, 0.16);
	register(chamber, 0, -0.28, 0);
	register(nozzle, 0, -0.48, 0);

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
		actA.visible = explodeK < 0.04;
		actB.visible = explodeK < 0.04;
	}

	function update(t) {
		pivot.rotation.x = Math.sin(t * 0.42) * 0.06;
		pivot.rotation.z = Math.sin(t * 0.27 + 0.7) * 0.045;
		exitAnchor.getWorldPosition(plume.position);
		exitAnchor.getWorldQuaternion(plume.quaternion);
		const flick = 0.9 + 0.1 * Math.sin(t * 29);
		sheath.material.opacity = 0.15 * flick;
		mid.material.opacity = 0.28 * flick;
		core.material.opacity = 0.5 * (0.88 + 0.12 * Math.sin(t * 41));
		glowMat.opacity = 0.16 + 0.06 * Math.sin(t * 35);
		for (let i = 0; i < diamonds.length; i++) {
			const p = 0.75 + 0.25 * Math.sin(t * 24 - i * 0.9);
			diamonds[i].material.opacity = diamonds[i].userData.baseOp * p;
		}
		if (explodeK < 0.04) {
			placeActuator(actA, clevisA, lugA);
			placeActuator(actB, clevisB, lugB);
		}
	}

	setExplode(0);
	update(0);
	return { object, update, setExplode };
}
