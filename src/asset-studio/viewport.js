// The Asset Studio viewport: renderer, sky, sun and shadows, fog, the
// design turntable and the world terrain, the brush cursor and the render
// loop. The editor (main.js) owns state and calls into this.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { createRenderer } from '../webgl-support.js';
import { createRenderLoop } from '../render/index.js';
import { LENS, ORBIT } from '../render/standards.js';
import { ENV, updateSunView } from './materials.js';
import { IMPOSTOR_LIGHT } from './impostor.js';
import { Heightfield, TerrainMesh, TERRAIN_COLORS } from './terrain.js';

export class Viewport {
	constructor(canvas, { onFrame }) {
		this.canvas = canvas;
		this.onFrame = onFrame;
		this.renderer = createRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false }, { fallback: canvas.parentElement });
		const r = this.renderer;
		r.outputColorSpace = THREE.SRGBColorSpace;
		r.toneMapping = THREE.ACESFilmicToneMapping;
		r.toneMappingExposure = 0.8; // 3d-ok: daylit outdoor grade under the physical Sky, which runs hot at the neutral rung
		r.shadowMap.enabled = true;
		r.shadowMap.type = THREE.PCFShadowMap;

		this.scene = new THREE.Scene();
		this.camera = new THREE.PerspectiveCamera(LENS.standard, 1, 0.05, 4000);
		this.camera.position.set(9, 6, 14);
		this.controls = new OrbitControls(this.camera, canvas);
		this.controls.enableDamping = true;
		this.controls.dampingFactor = ORBIT.dampingFactor;
		this.controls.maxPolarAngle = Math.PI * 0.495;
		this.controls.screenSpacePanning = false;

		// Sky and lights.
		this.sky = new Sky();
		this.sky.scale.setScalar(3000);
		const su = this.sky.material.uniforms;
		su.turbidity.value = 4;
		su.rayleigh.value = 1.4;
		su.mieCoefficient.value = 0.004;
		su.mieDirectionalG.value = 0.8;
		this.scene.add(this.sky);
		this.sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
		this.sun.castShadow = true;
		this.sun.shadow.mapSize.set(2048, 2048);
		this.sun.shadow.bias = -0.0004;
		this.sun.shadow.normalBias = 0.04;
		this.scene.add(this.sun, this.sun.target);
		this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x4a4632, 1.1);
		this.scene.add(this.hemi);
		this.scene.fog = new THREE.FogExp2(0xbfcfdc, 0.004);
		this.pmrem = new THREE.PMREMGenerator(r);
		this.envScene = new THREE.Scene();
		this.envSky = new Sky();
		this.envSky.scale.setScalar(1000);
		this.envScene.add(this.envSky);
		this.envTarget = null;

		// Design turntable.
		this.designRoot = new THREE.Group();
		this.designField = new Heightfield(60, 48);
		this.designGround = new TerrainMesh(this.designField);
		this.designRoot.add(this.designGround.mesh);
		this.plantHolder = new THREE.Group();
		this.designRoot.add(this.plantHolder);
		this.scene.add(this.designRoot);

		// World.
		this.worldRoot = new THREE.Group();
		this.scene.add(this.worldRoot);

		// Brush cursor: a ring draped over the ground plus a centre dot.
		const ringGeo = new THREE.BufferGeometry();
		ringGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(97 * 3), 3));
		this.cursor = new THREE.LineLoop(ringGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthTest: false, fog: false }));
		this.cursor.renderOrder = 999;
		this.cursor.frustumCulled = false;
		this.cursor.visible = false;
		this.scene.add(this.cursor);

		this.env = {
			sunElevation: 32,
			sunAzimuth: 55,
			exposure: 0.8,
			fog: 0.0025,
			shadows: true,
			shadowDistance: 60,
		};
		this.sunDir = new THREE.Vector3();
		this.mode = 'design';
		this.loop = createRenderLoop({
			renderer: r,
			frame: (dt, now) => this.frame(dt, now),
			maxPixelRatio: 2,
			onContextRestored: () => this.applyEnvironment(true),
		});
		this.resizeObserver = new ResizeObserver(() => this.resize());
		this.resizeObserver.observe(canvas.parentElement);
		this.resize();
		this.applyEnvironment(true);
	}

	resize() {
		const el = this.canvas.parentElement;
		const w = Math.max(1, el.clientWidth);
		const h = Math.max(1, el.clientHeight);
		this.renderer.setSize(w, h, false);
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
	}

	setMode(mode) {
		this.mode = mode;
		this.designRoot.visible = mode === 'design';
		this.worldRoot.visible = mode === 'world';
		this.cursor.visible = false;
	}

	/** Sun, sky, fog and image-based light from the current env settings. */
	applyEnvironment(rebuildIbl = false) {
		const e = this.env;
		const phi = THREE.MathUtils.degToRad(90 - e.sunElevation);
		const theta = THREE.MathUtils.degToRad(e.sunAzimuth);
		this.sunDir.setFromSphericalCoords(1, phi, theta);
		this.sky.material.uniforms.sunPosition.value.copy(this.sunDir);
		this.envSky.material.uniforms.sunPosition.value.copy(this.sunDir);
		for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) {
			this.envSky.material.uniforms[k].value = this.sky.material.uniforms[k].value;
		}
		const day = THREE.MathUtils.smoothstep(e.sunElevation, -4, 18);
		const warm = 1 - THREE.MathUtils.smoothstep(e.sunElevation, 2, 30);
		this.sun.intensity = 3.4 * day;
		this.sun.color.setRGB(1, 0.93 - warm * 0.3, 0.84 - warm * 0.5);
		this.hemi.intensity = 0.35 + 0.85 * day;
		ENV.uSunColor.value.copy(this.sun.color);
		IMPOSTOR_LIGHT.value = 0.35 + 0.75 * day;
		this.renderer.toneMappingExposure = e.exposure;
		const fogColor = new THREE.Color().setHSL(0.58, 0.25 - warm * 0.1, 0.18 + 0.55 * day);
		fogColor.lerp(new THREE.Color(1, 0.75, 0.55), warm * 0.25 * day);
		this.scene.fog.color.copy(fogColor);
		this.scene.fog.density = e.fog;
		this.renderer.shadowMap.enabled = e.shadows;
		this.sun.castShadow = e.shadows;
		if (rebuildIbl) {
			const prev = this.envTarget;
			this.envTarget = this.pmrem.fromScene(this.envScene, 0.04);
			this.scene.environment = this.envTarget.texture;
			this.scene.environmentIntensity = 0.45;
			if (prev) prev.dispose();
		}
	}

	/** Keeps the shadow frustum hugging what the camera is looking at. */
	fitShadow(center, radius) {
		const cam = this.sun.shadow.camera;
		const r = Math.max(4, radius);
		cam.left = -r;
		cam.right = r;
		cam.top = r;
		cam.bottom = -r;
		cam.near = 0.5;
		cam.far = r * 6 + 200;
		cam.updateProjectionMatrix();
		// Snap to shadow texels so shadows don't shimmer while orbiting.
		const texel = (2 * r) / this.sun.shadow.mapSize.x;
		const c = center.clone();
		c.x = Math.round(c.x / texel) * texel;
		c.z = Math.round(c.z / texel) * texel;
		this.sun.target.position.copy(c);
		this.sun.position.copy(c).addScaledVector(this.sunDir, r * 3 + 80);
		this.sun.target.updateMatrixWorld();
	}

	/** Drapes the brush ring over `field` at (x, z). */
	placeCursor(field, x, z, radius, color) {
		const pos = this.cursor.geometry.attributes.position;
		for (let i = 0; i < 97; i++) {
			const a = (i / 96) * Math.PI * 2;
			const px = x + Math.cos(a) * radius;
			const pz = z + Math.sin(a) * radius;
			pos.setXYZ(i, px, field.heightAt(px, pz) + 0.08, pz);
		}
		pos.needsUpdate = true;
		this.cursor.material.color.set(color);
		this.cursor.visible = true;
	}

	pickRay(clientX, clientY) {
		const rect = this.canvas.getBoundingClientRect();
		const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
		const ray = new THREE.Raycaster();
		ray.setFromCamera(ndc, this.camera);
		return ray.ray;
	}

	frame(dt, now) {
		ENV.uTime.value = now / 1000;
		this.controls.update(dt);
		updateSunView(this.camera, this.sunDir);
		this.onFrame(dt, now);
		this.renderer.render(this.scene, this.camera);
	}

	start() {
		this.loop.start();
	}

	setGrid(size) {
		TERRAIN_COLORS.uGrid.value = size;
	}
}
