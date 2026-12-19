// In-page compositor for the Asset Studio launch film: the studio's own WebGL
// frame, a light grade, vignette, captions, badges and an end card.
(() => {
  const W = 1080, H = 1350;
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const g = out.getContext('2d');
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  const keep = document.createElement('canvas'); keep.width = W; keep.height = H;
  const kg = keep.getContext('2d');
  const clamp = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const ease = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
  const lerp = (a, b, t) => a + (b - a) * t;
  const DISPLAY = '"Space Grotesk", "Inter", system-ui, sans-serif';
  const BODY = '"Inter", system-ui, sans-serif';
  const MONO = '"JetBrains Mono", ui-monospace, monospace';

  function vignette(strength = 0.42) {
    const v = g.createRadialGradient(W / 2, H * 0.46, H * 0.3, W / 2, H * 0.5, H * 0.8);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, `rgba(8,6,4,${strength})`);
    g.fillStyle = v; g.fillRect(0, 0, W, H);
  }
  function scrim() {
    const s = g.createLinearGradient(0, H * 0.6, 0, H);
    s.addColorStop(0, 'rgba(0,0,0,0)'); s.addColorStop(1, 'rgba(0,0,0,0.6)');
    g.fillStyle = s; g.fillRect(0, H * 0.6, W, H * 0.4);
  }
  // p = shot progress 0..1
  function caption(text, p, { sub = '', inAt = 0.06, outAt = 0.94 } = {}) {
    const a = Math.min(ease((p - inAt) / 0.12), 1 - ease((p - outAt) / 0.06));
    if (a <= 0) return;
    const rise = (1 - ease((p - inAt) / 0.18)) * 22;
    g.save(); g.globalAlpha = a; g.fillStyle = '#fff';
    g.shadowColor = 'rgba(0,0,0,0.5)'; g.shadowBlur = 28;
    g.textBaseline = 'alphabetic'; g.textAlign = 'left';
    g.font = `600 68px ${DISPLAY}`;
    const lines = text.split('\n');
    let y = H - 132 - (lines.length - 1) * 78 - (sub ? 52 : 0) + rise;
    for (const line of lines) { g.fillText(line, 72, y); y += 78; }
    if (sub) { g.font = `500 36px ${BODY}`; g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillText(sub, 72, y - 4); }
    g.restore();
  }
  function badge(text, a = 1, y = 72) {
    if (a <= 0 || !text) return;
    g.save(); g.globalAlpha = a;
    g.font = `500 28px ${MONO}`;
    const w = g.measureText(text).width + 40;
    g.fillStyle = 'rgba(12,12,12,0.58)';
    g.beginPath(); g.roundRect(72, y, w, 56, 28); g.fill();
    g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(text, 92, y + 29);
    g.restore();
  }
  function fromGl({ blendPrev = 0 } = {}) {
    const src = window.__studio.vp.renderer.domElement;
    g.filter = 'contrast(1.06) saturate(1.1) brightness(1.02)';
    g.drawImage(src, 0, 0, W, H);
    g.filter = 'none';
    if (blendPrev > 0) { g.globalAlpha = blendPrev; g.drawImage(keep, 0, 0); g.globalAlpha = 1; }
  }
  function remember() { kg.clearRect(0, 0, W, H); kg.drawImage(out, 0, 0); }
  function encode(q = 0.94) { return out.toDataURL('image/jpeg', q); }
  const images = {};
  async function loadImage(key, url) { const im = new Image(); im.src = url; await im.decode(); images[key] = im; return im; }

  // A real UI capture shown as a card, with a slow push-in toward (fx, fy).
  function uiCard(img, p, { fx = 0.5, fy = 0.5, zoomFrom = 1, zoomTo = 1.3, aspect = null, cursor = null, bg = '#0c0e10', top = 150 } = {}) {
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const glow = g.createRadialGradient(W / 2, H * 0.35, 40, W / 2, H * 0.35, H * 0.7);
    glow.addColorStop(0, 'rgba(120,170,110,0.20)'); glow.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = glow; g.fillRect(0, 0, W, H);
    const ar = aspect || img.height / img.width;
    const cw = W - 96, ch = cw * ar;
    const x0 = 48, y0 = top;
    const z = lerp(zoomFrom, zoomTo, ease(p));
    g.save();
    g.beginPath(); g.roundRect(x0, y0, cw, ch, 22); g.clip();
    // zoom about the focus point inside the card
    const sw = img.width / z, sh = Math.min(img.height, sw * ar);
    const sx = Math.min(Math.max(fx * img.width - sw / 2, 0), img.width - sw);
    const sy = Math.min(Math.max(fy * img.height - sh / 2, 0), img.height - sh);
    g.drawImage(img, sx, sy, sw, sh, x0, y0, cw, ch);
    if (cursor) {
      const cx = x0 + ((cursor.x - sx) / sw) * cw, cy = y0 + ((cursor.y - sy) / sh) * ch;
      g.translate(cx, cy); g.scale(1.6, 1.6);
      g.beginPath(); g.moveTo(0, 0); g.lineTo(0, 22); g.lineTo(6, 17); g.lineTo(10, 26); g.lineTo(14, 24); g.lineTo(10, 15); g.lineTo(17, 15); g.closePath();
      g.fillStyle = '#fff'; g.strokeStyle = '#111'; g.lineWidth = 1.6; g.fill(); g.stroke();
    }
    g.restore();
    g.save(); g.strokeStyle = 'rgba(255,255,255,0.14)'; g.lineWidth = 2; g.beginPath(); g.roundRect(x0, y0, cw, ch, 22); g.stroke(); g.restore();
    return { x0, y0, cw, ch };
  }

  function endCard(p, heroKey) {
    const hero = images[heroKey];
    g.fillStyle = '#0b0c0d'; g.fillRect(0, 0, W, H);
    if (hero) { g.globalAlpha = 0.35; g.filter = 'blur(14px)'; g.drawImage(hero, -40, -50, W + 80, H + 100); g.filter = 'none'; g.globalAlpha = 1; }
    vignette(0.6);
    const a = ease(p / 0.25);
    g.save(); g.globalAlpha = a; g.fillStyle = '#fff'; g.textAlign = 'center';
    g.font = `700 104px ${DISPLAY}`; g.fillText('Asset Studio', W / 2, H * 0.43);
    g.font = `500 40px ${BODY}`; g.fillStyle = 'rgba(255,255,255,0.86)';
    g.fillText('Plants, buildings, materials and worlds', W / 2, H * 0.43 + 82);
    g.fillText('for your game, made in the browser.', W / 2, H * 0.43 + 134);
    g.restore();
    const b = ease((p - 0.2) / 0.25);
    g.save(); g.globalAlpha = b; g.textAlign = 'center';
    g.font = `600 52px ${MONO}`; g.fillStyle = '#b9f28c'; g.fillText('three.ws/asset-studio', W / 2, H * 0.68);
    g.font = `500 34px ${BODY}`; g.fillStyle = 'rgba(255,255,255,0.75)'; g.fillText('Free  ·  No install  ·  No account', W / 2, H * 0.68 + 70);
    g.restore();
  }

  window.__film = { W, H, g, ease, lerp, clamp, vignette, scrim, caption, badge, fromGl, remember, encode, images, loadImage, uiCard, endCard };
})();
