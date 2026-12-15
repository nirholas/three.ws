import { THREE, addRobot, loadEnv, sunAndShadow } from './robot.js';
const $ = (id) => document.getElementById(id), Q = new URLSearchParams(location.search), s = Q.get('s');
const renderer = new THREE.WebGLRenderer({ canvas: $('gl'), alpha: true, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(1920, 1080, false); renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 1.0; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.VSMShadowMap;
let scene = new THREE.Scene(); const cam = new THREE.PerspectiveCamera(28, 16 / 9, 0.05, 3000);
const look = (p, t, fov) => { cam.position.set(...p); if (fov) { cam.fov = fov; cam.updateProjectionMatrix(); } cam.lookAt(...t); };
const img = (u) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = u; });
const mark = '<img class="mark" src="three-ws-lockup-on-dark.png">';
const S = {
	async chat() {
		$('bg').innerHTML = '<div class="glow" style="width:900px;height:560px;left:510px;top:330px;opacity:.2"></div>';
		await loadEnv(renderer, scene, 'hdri/studio.hdr', 0.9); const r = await addRobot(scene, { clip: 'Wave', time: 1.0, face: { Surprised: 0.3 } });
		sunAndShadow(scene, { pos: [2, 3, 4], intensity: 1.8, opacity: 0 }); const rim = new THREE.DirectionalLight('#ff5fa2', 3); rim.position.set(-3, 2, -2); scene.add(rim);
		look([0, 0.75, 4.2], [0.03, 0.6, 0], 27); r.rotation.y = -0.1;
		const w = 1180, h = w * 140 / 760; $('fg').innerHTML = `<div style="position:absolute;left:0;right:0;top:800px;bottom:0;background:linear-gradient(#0a0a0b00,#0a0a0b 30%)"></div><img src="chat.png" style="position:absolute;left:${(1920 - w) / 2}px;top:740px;width:${w}px;height:${h}px;border-radius:38px;box-shadow:0 -10px 60px #000c,0 0 0 2px #ff5fa244">${mark}<h1 style="left:0;right:0;text-align:center;top:150px;font-size:108px">Your AI is stuck in a <span class="g">chat box.</span></h1>`;
	},
	async create() {
		$('bg').innerHTML = `<div class="glow" style="width:760px;height:760px;left:1060px;top:190px"></div><img src="create.png" style="position:absolute;left:96px;top:430px;width:900px;border-radius:20px;box-shadow:0 30px 90px #000">`;
		await loadEnv(renderer, scene, 'hdri/studio.hdr', 0.85); const r = await addRobot(scene, { clip: 'Idle', time: 1.2, shell: '#f1f2f5', eyes: '#1f7bff' });
		sunAndShadow(scene, { pos: [2, 4, 3], intensity: 1.5, opacity: 0.5 }); const rim = new THREE.DirectionalLight('#8b6cff', 4); rim.position.set(3, 2, -3); scene.add(rim); const rim2 = new THREE.DirectionalLight('#ff9a56', 2); rim2.position.set(-3, 1, -2); scene.add(rim2);
		look([0, 0.75, 3.4], [-0.6, 0.5, 0], 25); r.rotation.y = -0.35; $('fg').innerHTML = `${mark}<h1 style="left:96px;top:232px">Describe it.</h1>`;
	},
	async shop() {
		const p = [['potted_plant_01', 'The big leafy one', '$38'], ['potted_plant_02', 'The easygoing one', '$24'], ['potted_plant_04', 'The survivor', '$29']];
		$('bg').innerHTML = `<div style="position:absolute;inset:0;background:#e9e6df"></div><div style="position:absolute;left:96px;top:322px;width:1728px;height:900px;background:#fff;border-radius:22px 22px 0 0;box-shadow:0 40px 120px #0003;color:#1d2a20;overflow:hidden"><div style="height:56px;background:#f3f1ec;display:flex;align-items:center;gap:10px;padding:0 24px">${'<i style="width:14px;height:14px;border-radius:50%;background:#d5d1c8"></i>'.repeat(3)}<span style="margin-left:24px;background:#fff;border-radius:10px;padding:6px 20px;font:400 18px Inter;color:#667">fernandpot.example</span></div><div style="display:flex;gap:56px;align-items:center;padding:30px 56px;font-size:24px;color:#5b6a5e"><b style="font:700 36px SG;color:#1d2a20;margin-right:40px">Fern &amp; Pot</b><span>Plants</span><span>Pots</span><span>Care</span></div><div style="display:flex;gap:28px;padding:10px 56px">${p.map(([i, n, c]) => `<div style="width:340px"><div style="height:410px;border-radius:18px;background:#f0eee8 url(plants/${i}.png) center/84% no-repeat"></div><p style="margin-top:18px;display:flex;justify-content:space-between;font-size:26px"><span>${n}</span><span style="color:#5b6a5e">${c}</span></p></div>`).join('')}</div></div>`;
		await loadEnv(renderer, scene, 'hdri/studio.hdr', 1.0); const r = await addRobot(scene, { clip: 'Wave', time: 1.25 }); sunAndShadow(scene, { pos: [-1.2, 4, 2], intensity: 1.7, opacity: 0.25 });
		look([0, 0.84, 5.5], [-1.4, 0.83, 0], 28); r.rotation.y = -0.3;
		$('fg').innerHTML = `<h1 style="left:96px;top:66px;color:#141a15;font-size:108px">Put it on your website.</h1><div style="position:absolute;left:100px;top:204px;font:500 26px/1.5 JB;color:#4a564c">&lt;script type="module" src="https://three.ws/agent-3d/1/agent-3d.js"&gt;&lt;/script&gt;<br>&lt;agent-3d body="robot.glb"&gt;&lt;/agent-3d&gt;</div><div style="position:absolute;left:1262px;top:404px;white-space:nowrap;background:#141a15;color:#fff;border-radius:26px 26px 26px 6px;padding:20px 28px;font-size:27px;line-height:1.2">Hi! Want a plant that's hard to kill?</div>`;
	},
	async poses() { $('bg').style.background = '#16161a'; await loadEnv(renderer, scene, 'hdri/studio.hdr', 1); const c = Q.get('clip'); for (let i = 0; i < 8; i++) { const t = i * +(Q.get('dt') || 0.25); const r = await addRobot(scene, { clip: c, time: t }); r.position.x = (i - 3.5) * 0.95; } look([0, 0.5, 9], [0, 0.45, 0], 26); $('fg').innerHTML = `<h1 style="left:60px;top:40px;font-size:40px">${c} every ${Q.get('dt') || 0.25}s</h1>`; },
	async city() {
		const { createCityScene } = await import('./city/city-scene.js'); const { buildCity } = await import('./city/city-map.js');
		const c2 = document.createElement('canvas'); const made = createCityScene(c2); const src = made.scene; made.renderer.dispose(); scene = src; buildCity(scene, await (await fetch('osm.json')).json());
		renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.95; scene.fog = new THREE.Fog(0xa9bccb, 120, 900);
		const q = new URLSearchParams(location.search), x = +(q.get('x') ?? 0), z = +(q.get('z') ?? 0), a = +(q.get('a') ?? 0);
		const r = await addRobot(scene, { clip: 'Walking', time: 0.28 }); r.scale.setScalar(1.75); r.position.set(x, +(q.get('y') ?? 0.06), z); r.rotation.y = a;
		const d = new THREE.Vector3(Math.sin(a + 0.28), 0, Math.cos(a + 0.28)); const e = [x + d.x * 5, 0.8, z + d.z * 5]; const side = new THREE.Vector3(d.z, 0, -d.x).multiplyScalar(-1.0); look(e, [x + side.x, 1.35, z + side.z], 42); cam.far = 9000; cam.updateProjectionMatrix();
		const mark = '<img src="three-ws-lockup-on-dark.png" style="position:absolute;right:72px;bottom:60px;height:44px">'; const k = new THREE.PointLight('#fff1dd', 26, 14); k.position.set(e[0], 3, e[2]); scene.add(k); $('fg').innerHTML = `${mark}<h1 style="left:96px;top:890px;font-size:100px">Or anywhere else.</h1>`;
	},
	async farm(phone) {
		const tex = await new THREE.TextureLoader().loadAsync('hdri/belfast_farmhouse.jpg'); tex.colorSpace = THREE.SRGBColorSpace; tex.mapping = THREE.EquirectangularReflectionMapping; scene.background = tex; renderer.toneMapping = THREE.NoToneMapping;
		const yaw = +(new URLSearchParams(location.search).get('yaw') ?? 0); scene.backgroundRotation.y = yaw; await loadEnv(renderer, scene, 'hdri/belfast_farmhouse.hdr', 0.55); scene.environmentRotation.y = yaw;
		const r = await addRobot(scene, { clip: 'Wave', time: 1.0 }); r.scale.setScalar(1.15); r.rotation.y = 0.1; if (phone) { r.scale.setScalar(1.05); r.position.x = 0.1; } sunAndShadow(scene, { pos: [-3, 4, -2.4], color: '#fff0d8', intensity: 2.6, opacity: 0.55, radius: 3 });
		look([0, 1.25, 4.6], [phone ? 0 : -0.85, 0.72, 0], 34);
		if (phone) { r.visible = false; renderer.render(scene, cam); const bg = $('gl').toDataURL('image/jpeg', 0.95); r.visible = true; renderer.render(scene, cam); const on = $('gl').toDataURL('image/jpeg', 0.95); renderer.setClearColor(0, 0); scene = new THREE.Scene();
			$('bg').innerHTML = `<div style="position:absolute;inset:-20px;background:url(${bg}) center/cover;filter:blur(5px) brightness(.62) saturate(.85)"></div>`;
			$('fg').innerHTML = `<div style="position:absolute;left:1060px;top:54px;width:508px;height:972px;border-radius:74px;background:#0c0c0e;box-shadow:0 50px 140px #000c,0 0 0 3px #47474d"><div style="position:absolute;inset:14px;border-radius:60px;overflow:hidden"><div style="position:absolute;left:-720px;top:-68px;width:1920px;height:1080px;background:url(${on})"></div><i style="position:absolute;left:50%;top:18px;width:124px;height:34px;margin-left:-62px;border-radius:20px;background:#0c0c0e"></i></div></div><h1 style="left:96px;top:412px;font-size:128px;line-height:1">Even<br>right here.</h1>${mark}`; } else $('fg').innerHTML = `${mark}<h1 style="left:96px;top:800px;text-shadow:0 4px 40px #0007">Or anywhere else.</h1>`;
	},
	phone() { return S.farm(true); },
	async wall() {
		const list = await (await fetch('pages.json')).json(), L = new THREE.TextureLoader(), R = 10, w = 2.5, h = w * 9 / 16, jobs = []; scene.fog = new THREE.Fog('#0a0a0b', 9, 19); scene.background = new THREE.Color('#0a0a0b'); let i = 0;
		for (let row = 0; row < 8; row++) for (let c = 0; c < 17; c++) { const n = list[(i++ * 11 + row * 5) % list.length], a = (c - 8) * 0.268; jobs.push(L.loadAsync('pages/' + n).then((t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t, toneMapped: false, color: new THREE.Color(1.9, 1.9, 1.9) })); m.position.set(Math.sin(a) * R, -1.1 + row * 1.56, -Math.cos(a) * R + 5); m.lookAt(0, m.position.y, 5); scene.add(m); const e = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color: '#4a4a55' })); e.position.copy(m.position); e.quaternion.copy(m.quaternion); scene.add(e); })); }
		await Promise.all(jobs); await loadEnv(renderer, scene, 'hdri/studio.hdr', 0.7); const r = await addRobot(scene, { clip: 'Idle', time: 0.4 }); r.scale.setScalar(2.1); r.rotation.y = Math.PI * 0.9; r.position.set(1.75, 0.1, 3.4); const f = sunAndShadow(scene, { pos: [2, 5, 8], intensity: 1.4, opacity: 0 }); f.floor.visible = false; const rim = new THREE.DirectionalLight('#ff9a56', 4); rim.position.set(-3, 4, -2); scene.add(rim); look([0, 1.9, 9], [0, 2.5, 0], 46);
		const n = (await (await fetch('count.json')).json()).pages; $('fg').innerHTML = `<div style="position:absolute;inset:0;background:linear-gradient(0deg,#0a0a0bf5 16%,#0a0a0b00 48%),linear-gradient(180deg,#0a0a0bcc,#0a0a0b00 18%)"></div>${mark}<h1 style="left:96px;top:770px;line-height:1.02">${n.toLocaleString('en-US')} pages<br>to explore.</h1>`;
	},
	async end() {
		$('bg').innerHTML = `<div class="glow" style="width:820px;height:820px;left:1060px;top:150px"></div>`; await loadEnv(renderer, scene, 'hdri/studio.hdr', 1); const r = await addRobot(scene, { clip: 'ThumbsUp', time: 0.85 }); sunAndShadow(scene, { pos: [2, 4, 3], intensity: 1.7, opacity: 0.45 }); const rim = new THREE.DirectionalLight('#ff5fa2', 4); rim.position.set(3, 2, -3); scene.add(rim); look([0, 0.75, 3.2], [-0.62, 0.5, 0], 25); r.rotation.y = -0.3;
		$('fg').innerHTML = `<h1 style="left:96px;top:330px;font-size:150px;line-height:.98">Give your AI<br>a <span class="g">body.</span></h1><img src="three-ws-lockup-on-dark.png" style="position:absolute;left:96px;top:742px;height:76px">`;
	},
};
try { await document.fonts.load('700 100px SG'); await document.fonts.load('500 20px JB'); await document.fonts.load('500 20px Inter'); await S[s](); await Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); renderer.render(scene, cam); window.__ready = true; } catch (e) { window.__error = String(e?.stack || e); }
