import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
export const loadEnv = async (renderer, scene, url, intensity = 1) => { const t = await new HDRLoader().loadAsync(url); t.mapping = THREE.EquirectangularReflectionMapping; const p = new THREE.PMREMGenerator(renderer); scene.environment = p.fromEquirectangular(t).texture; scene.environmentIntensity = intensity; };
// Adds the robot, 1 unit tall, posed at `time` seconds into `clip`.
// The eyes and eyebrows share one mesh. Returns a copy of the geometry holding only the eyes (or only the brows).
function splitEyes(geo, wantEyes) { const ix = geo.index.array, P = geo.attributes.position, key = (i) => `${P.getX(i).toFixed(5)},${P.getY(i).toFixed(5)},${P.getZ(i).toFixed(5)}`; const ids = new Map(), par = []; const f = (a) => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; };
	const v = Array.from({ length: P.count }, (_, i) => { const k = key(i); if (!ids.has(k)) { ids.set(k, par.length); par.push(par.length); } return ids.get(k); });
	for (let i = 0; i < ix.length; i += 3) { par[f(v[ix[i]])] = f(v[ix[i + 1]]); par[f(v[ix[i + 1]])] = f(v[ix[i + 2]]); }
	const n = {}; for (let i = 0; i < ix.length; i += 3) n[f(v[ix[i]])] = (n[f(v[ix[i]])] || 0) + 1; const max = Math.max(...Object.values(n)); const out = []; for (let i = 0; i < ix.length; i += 3) if ((n[f(v[ix[i]])] > max / 2) === wantEyes) out.push(ix[i], ix[i + 1], ix[i + 2]);
	const g = geo.clone(); g.setIndex(out); return g; }
export async function addRobot(scene, { clip, time = 0, shell, eyes, face = {} } = {}) {
	const g = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('models/robot.glb');
	const r = g.scene; const extra = []; r.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
		const m = o.material = new THREE.MeshPhysicalMaterial({ name: o.material.name, color: o.material.color });
		if (m.name === 'Main') { m.color.set(shell || '#f5a51c'); m.roughness = 0.36; m.clearcoat = 0.6; m.clearcoatRoughness = 0.25; }
		else if (m.name === 'Black') { m.color.set('#0b0c10'); m.roughness = 0.12; m.clearcoat = 1; if (eyes && o.geometry.index) { const e = o.clone(); e.geometry = splitEyes(o.geometry, true); e.material = m.clone(); e.material.color.set('#0a2a66'); e.material.emissive.set(eyes); e.material.emissiveIntensity = 0.5; e.name = 'Eyes'; o.geometry = splitEyes(o.geometry, false); extra.push([o.parent, e]); } }
		else { m.color.set('#c9ccd2'); m.roughness = 0.3; m.metalness = 0.55; }
		if (!o.morphTargetInfluences) o.geometry = toCreasedNormals(o.geometry, 0.75);
		if (o.morphTargetDictionary) for (const [k, v] of Object.entries(face)) { const i = o.morphTargetDictionary[k]; if (i !== undefined) o.morphTargetInfluences[i] = v; } } });
	for (const [par, e] of extra) par.add(e);
	const mixer = new THREE.AnimationMixer(r); const pose = Boolean(clip); if (pose) { mixer.clipAction(THREE.AnimationClip.findByName(g.animations, clip)).play(); mixer.setTime(time); }
	r.updateMatrixWorld(true); const idle = 4.6; const s = 1 / idle; const root = new THREE.Group(); r.scale.multiplyScalar(s); root.add(r); root.userData = { mixer, clips: g.animations }; if (pose) { } else mixer.stopAllAction(); scene.add(root); return root;
}
export function sunAndShadow(scene, { pos = [2, 4, 3], color = '#ffffff', intensity = 2, opacity = 0.4, size = 2, radius = 8 } = {}) {
	const l = new THREE.DirectionalLight(color, intensity); l.position.set(...pos); l.castShadow = true; const sm = +(new URLSearchParams(location.search).get('sm') || 2048); l.shadow.mapSize.set(sm, sm); l.shadow.radius = Math.max(1.5, radius * sm / 2048); l.shadow.blurSamples = sm < 1024 ? 8 : 20; l.shadow.bias = -0.0004; l.shadow.normalBias = 0.01;
	Object.assign(l.shadow.camera, { left: -size, right: size, top: size, bottom: -size, near: 0.1, far: 30 }); scene.add(l, l.target);
	const f = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity })); f.rotation.x = -Math.PI / 2; f.receiveShadow = true; f.position.y = 0.001; scene.add(f); return { light: l, floor: f };
}
export { THREE };
