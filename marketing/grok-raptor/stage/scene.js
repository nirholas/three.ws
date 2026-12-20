// Grok writes this file. The stage (index.html) imports it and calls the
// default export once with { THREE, scene, renderer, camera }. The function
// builds the engine with its materials, lights and environment, adds it to the
// scene, and returns an object with three members:
//
//   object      the THREE.Object3D that is the engine; the stage frames its camera on it.
//   update      called every frame with (t, dt), time in seconds; animate the gimbal, exhaust and so on.
//   setExplode  called with k in 0..1; 0 is assembled, 1 is the fully exploded view.
//
// Addons import from 'three/addons/...', for example RoomEnvironment from
// 'three/addons/environments/RoomEnvironment.js'.

export default async function createEngine({ THREE, scene }) {
	const object = new THREE.Group();
	scene.add(object);
	return { object, update() {}, setExplode() {} };
}
