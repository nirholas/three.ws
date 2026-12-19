// Scene logic for the launch film. Every value set here is a setting a user
// can set in the studio (Scene tab ranges, sun, fog) or an action they can take.
(() => {
  const st = () => window.__studio;
  const F = () => window.__film;
  const TAU = Math.PI * 2;
  const h = (x, z) => st().field.heightAt(x, z);

  function maxQuality() {
    const { scatter, vp } = st();
    Object.assign(scatter.ranges, { detail: 90, mid: 260, draw: 1500, groundDetail: 30, ground: 120 });
    vp.env.shadowDistance = 200;
    scatter.dirty = true;
  }
  function plant(re) { return [...st().scatter.plants.values()].find((p) => re.test(p.entry.name)); }
  function groves() {
    const oak = plant(/oak/i); if (!oak) return [];
    const d = oak.store.data, n = oak.store.count, pts = [];
    for (let i = 0; i < n; i++) pts.push([d[i * 5], d[i * 5 + 2]]);
    const used = new Set(), out = [];
    for (let i = 0; i < n; i++) {
      if (used.has(i)) continue;
      const grp = [i];
      for (let j = 0; j < n; j++) if (j !== i && !used.has(j) && (pts[i][0] - pts[j][0]) ** 2 + (pts[i][1] - pts[j][1]) ** 2 < 900) grp.push(j);
      grp.forEach((k) => used.add(k));
      out.push({ x: grp.reduce((s, k) => s + pts[k][0], 0) / grp.length, z: grp.reduce((s, k) => s + pts[k][1], 0) / grp.length, n: grp.length });
    }
    return out.sort((a, b) => b.n - a.n);
  }

  function oakPts() { const oak = plant(/oak/i); const d = oak.store.data, out = []; for (let i = 0; i < oak.store.count; i++) out.push([d[i * 5], d[i * 5 + 2]]); return out; }
  function clearance(x, z, pts) { let m = Infinity; for (const [ox, oz] of pts) m = Math.min(m, Math.hypot(ox - x, oz - z)); return m; }
  function segClear(x0, z0, x1, z1, pts, upto = 0.7, r = 7) {
    for (let t = 0; t <= upto; t += 0.05) { const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t; if (clearance(x, z, pts) < r) return false; }
    return true;
  }
  const HALF = () => st().field.size / 2 - 6;
  const inside = (x, z) => Math.abs(x) < HALF() && Math.abs(z) < HALF();
  // Camera spot `dist` from target with no tree within `minClear` and a clear view.
  function clearSpot(tx, tz, dist, minClear = 20, prefer = 0) {
    const pts = oakPts(); let best = null;
    for (let k = 0; k < 72; k++) {
      const a = prefer + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 36);
      const x = tx + Math.cos(a) * dist, z = tz + Math.sin(a) * dist;
      if (!inside(x, z)) continue;
      const c = clearance(x, z, pts);
      if (c >= minClear && segClear(x, z, tx, tz, pts)) return { a, x, z };
      if (!best || c > best.c) best = { a, x, z, c };
    }
    return best;
  }
  function openPatch(minClear = 30) {
    const pts = oakPts(); let best = null;
    for (let x = -HALF() + 20; x < HALF() - 20; x += 6) for (let z = -HALF() + 20; z < HALF() - 20; z += 6) {
      const c = clearance(x, z, pts); const score = c - Math.hypot(x, z) * 0.15;
      if (c >= minClear && (!best || score > best.score)) best = { x, z, score };
    }
    return best;
  }
  function sun({ el, az, fog = 0.005 }) {
    const { vp } = st();
    vp.env.sunElevation = el; vp.env.sunAzimuth = ((az % 360) + 360) % 360; vp.env.fog = fog;
    vp.applyEnvironment(true);
  }
  const azFrom = (fx, fz, tx, tz) => (Math.atan2(tx - fx, tz - fz) * 180) / Math.PI;
  function look(px, py, pz, tx, ty, tz, fov = 40) {
    const { vp } = st();
    vp.camera.position.set(px, py, pz);
    vp.controls.target.set(tx, ty, tz);
    vp.camera.lookAt(tx, ty, tz);
    if (vp.camera.fov !== fov) { vp.camera.fov = fov; vp.camera.updateProjectionMatrix(); }
    vp.camera.near = 0.1; vp.camera.far = 4000; vp.camera.updateProjectionMatrix();
  }
  // Renders one frame at film time t: LOD buckets from this exact camera first.
  function render(t, { world = true } = {}) {
    const { vp, scatter } = st();
    vp.camera.updateMatrixWorld(true);
    vp.camera.matrixWorldInverse.copy(vp.camera.matrixWorld).invert();
    if (world) scatter.update(vp.camera);
    vp.frame(1 / 30, 20000 + t * 1000);
  }

  // ── World shots ──
  const plan = {};
  function prepA() {
    const g = groves()[0];
    const spot = clearSpot(g.x, g.z, 80, 22, Math.atan2(-g.z, -g.x));
    const ang = spot.a;
    plan.A = { g, ang };
    sun({ el: 10, az: azFrom(spot.x, spot.z, g.x, g.z) + 38, fog: 0.0055 });
  }
  function frameA(i, n) {
    const { g, ang } = plan.A, p = i / (n - 1), e = F().ease(p) * 0.6 + p * 0.4;
    const d = F().lerp(80, 64, e), side = F().lerp(-5, 5, e);
    const px = g.x + Math.cos(ang) * d - Math.sin(ang) * side, pz = g.z + Math.sin(ang) * d + Math.cos(ang) * side;
    look(px, h(px, pz) + F().lerp(1.8, 3.2, e), pz, g.x, h(g.x, g.z) + 6, g.z, 38);
    render(i / 30);
  }
  function prepD(lavenderId) {
    const gs = groves();
    const g = gs[0];
    const patch = openPatch(30);
    const cx = patch.x, cz = patch.z;
    const ang = clearSpot(cx, cz, 34, 16, Math.atan2(g.z - cz, g.x - cx) + Math.PI).a + Math.PI;
    const { scatter, field } = st();
    // clear a bed so the brush has room (the same as Shift-drag erase)
    const ground = [plant(/grass/i)?.id, plant(/poppy/i)?.id].filter(Boolean);
    for (let k = 0; k < 6; k++) scatter.erase(cx, cz, 13, { plantIds: ground, flow: 1 });
    plan.D = { cx, cz, ang, lavenderId, g, path: [] };
    for (let k = 0; k <= 80; k++) {
      const t = k / 80;
      plan.D.path.push([cx + Math.cos(ang + Math.PI / 2) * F().lerp(-11, 11, t) + Math.cos(ang) * Math.sin(t * TAU) * 4.5,
                        cz + Math.sin(ang + Math.PI / 2) * F().lerp(-11, 11, t) + Math.sin(ang) * Math.sin(t * TAU) * 4.5]);
    }
    sun({ el: 16, az: (ang * 180) / Math.PI + 140, fog: 0.004 });
  }
  function frameD(i, n) {
    const { cx, cz, ang, lavenderId, path } = plan.D;
    const { vp, scatter, field } = st();
    const W = window.__W;
    const k = Math.min(path.length - 1, Math.max(0, i - 12));
    if (i >= 12 && i - 12 < path.length) {
      const [x, z] = path[k];
      const poppy = plant(/poppy/i);
      scatter.paint(x, z, { ...W.brush, radius: 3.6, density: 0.95, flow: 0.9, spacing: 0.6, plantIds: [lavenderId, lavenderId, poppy?.id].filter(Boolean) });
    }
    const [bx, bz] = path[k];
    vp.placeCursor(field, bx, bz, 3.6, '#a6f28c');
    vp.cursor.visible = i >= 8 && i - 12 < path.length + 6;
    const p = i / (n - 1);
    const orbit = ang + Math.PI + F().lerp(-0.12, 0.12, p);
    const d = 34, px = cx + Math.cos(orbit) * d, pz = cz + Math.sin(orbit) * d;
    look(px, h(cx, cz) + 17, pz, cx, h(cx, cz) + 0.5, cz, 40);
    render(i / 30);
    return scatter.stats.instances;
  }
  function prepE() {
    const gs = groves();
    const g = gs[1] || gs[0];
    const spot = clearSpot(g.x, g.z, 58, 20, Math.atan2(-g.z, -g.x));
    plan.E = { g, a0: spot.a - 0.2 };
    sun({ el: 13, az: (plan.E.a0 * 180) / Math.PI + 200, fog: 0.005 });
  }
  function frameE(i, n) {
    const { g, a0 } = plan.E, p = i / (n - 1);
    const a = a0 + p * 0.4, d = 58;
    const px = g.x + Math.cos(a) * d, pz = g.z + Math.sin(a) * d;
    look(px, h(px, pz) + 8, pz, g.x, h(g.x, g.z) + 5, g.z, 40);
    render(i / 30);
  }
  function setSeason(season) {
    const { world, ctx } = st();
    ctx.state.season = season;
    world.setSeason(season, ctx);
    const sel = document.querySelector('#fs-season'); if (sel) sel.value = season;
  }

  // ── Design (Plants) shot ──
  async function openSpecies(name) {
    const { ctx } = st();
    const before = ctx.stage.stats;
    const card = document.querySelector(`#fs-left-body .fs-card[title="${name}"]`);
    if (!card) throw new Error('no card ' + name);
    card.click();
    const t0 = performance.now();
    while (performance.now() - t0 < 600000) {
      await new Promise((r) => setTimeout(r, 150));
      const s = ctx.stage.stats || '';
      if (s !== before && /built in/.test(s) && ctx.state.current.plants?.entry?.name === name) return s;
    }
    throw new Error('build timeout ' + name);
  }
  function frameB(i, ang) {
    const { vp } = st();
    // keep the studio's own framing distance, orbit around it
    const t = vp.controls.target, c = vp.camera.position;
    const dx = c.x - t.x, dz = c.z - t.z, dist = Math.hypot(dx, dz);
    vp.camera.position.set(t.x + Math.sin(ang) * dist, c.y, t.z + Math.cos(ang) * dist);
    vp.camera.lookAt(t);
    vp.setGrid(0);
    render(i / 30, { world: false });
  }

  window.__scene = { maxQuality, plant, groves, sun, look, render, prepA, frameA, prepD, frameD, prepE, frameE, setSeason, openSpecies, frameB, plan };
})();
