import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export default async function createEngine({ THREE, scene, renderer }) {
	const object = new THREE.Group();
	object.name = 'Raptor3';
	const mesh = new THREE.Mesh(
		new THREE.CylinderGeometry(0.3, 0.6, 2.4, 24),
		new THREE.MeshStandardMaterial({ color: 0xc0a070, metalness: 1, roughness: 0.35 }),
	);
	mesh.position.y = 1.4;
	object.add(mesh);
	scene.add(object);

	const pmrem = new THREE.PMREMGenerator(renderer);
	pmrem._cubeSize = 16;
	scene.environment = pmrem.fromScene(new RoomEnvironment(), 0).texture;
	pmrem.dispose();

	const key = new THREE.DirectionalLight(0xffffff, 2);
	key.position.set(3, 6, 4);
	scene.add(key);
	scene.add(new THREE.AmbientLight(0xffffff, 0.3));
	return { object, update() {}, setExplode() {} };
}
