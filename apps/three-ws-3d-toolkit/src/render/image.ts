import sharp from 'sharp';
import type { Page } from 'playwright-core';
import { dataUrlToBuffer } from './engine.js';

export interface Raw {
  data: Buffer;
  width: number;
  height: number;
}

/** Decode to RGB over a solid background (transparent pixels are flattened). */
export async function toRaw(png: Buffer, background = '#ffffff'): Promise<Raw> {
  const { data, info } = await sharp(png).flatten({ background }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

function luma(r: Raw): Float32Array {
  const out = new Float32Array(r.width * r.height);
  for (let i = 0, j = 0; i < out.length; i++, j += 3) out[i] = 0.299 * r.data[j] + 0.587 * r.data[j + 1] + 0.114 * r.data[j + 2];
  return out;
}

/**
 * Mean structural similarity (Wang et al. 2004) on luma, 8x8 windows with stride 4,
 * constants for 8-bit images. 1 = identical. Above ~0.98 differences are hard to see.
 */
export function ssim(a: Raw, b: Raw, opts: { background?: [number, number, number] } = {}): number {
  if (a.width !== b.width || a.height !== b.height) throw new Error('ssim: image sizes differ');
  // With a background colour, only windows that contain the object (in either image) count, so a
  // small model on a large empty background cannot hide a regression behind thousands of perfect
  // background windows.
  const mask = opts.background ? foregroundMask(a, b, opts.background) : null;
  const x = luma(a);
  const y = luma(b);
  const W = a.width;
  const H = a.height;
  const C1 = (0.01 * 255) ** 2;
  const C2 = (0.03 * 255) ** 2;
  const win = 8;
  const step = 4;
  let total = 0;
  let n = 0;
  for (let wy = 0; wy + win <= H; wy += step) {
    for (let wx = 0; wx + win <= W; wx += step) {
      if (mask && !windowHasForeground(mask, W, wx, wy, win)) continue;
      let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
      for (let j = 0; j < win; j++) {
        const row = (wy + j) * W + wx;
        for (let i = 0; i < win; i++) {
          const p = x[row + i];
          const q = y[row + i];
          sx += p;
          sy += q;
          sxx += p * p;
          syy += q * q;
          sxy += p * q;
        }
      }
      const N = win * win;
      const mx = sx / N;
      const my = sy / N;
      const vx = sxx / N - mx * mx;
      const vy = syy / N - my * my;
      const cxy = sxy / N - mx * my;
      total += ((2 * mx * my + C1) * (2 * cxy + C2)) / ((mx * mx + my * my + C1) * (vx + vy + C2));
      n++;
    }
  }
  return n ? total / n : 1;
}

function foregroundMask(a: Raw, b: Raw, bg: [number, number, number], tol = 6): Uint8Array {
  const m = new Uint8Array(a.width * a.height);
  for (let i = 0; i < m.length; i++) {
    const j = i * 3;
    const fa = Math.abs(a.data[j] - bg[0]) > tol || Math.abs(a.data[j + 1] - bg[1]) > tol || Math.abs(a.data[j + 2] - bg[2]) > tol;
    const fb = Math.abs(b.data[j] - bg[0]) > tol || Math.abs(b.data[j + 1] - bg[1]) > tol || Math.abs(b.data[j + 2] - bg[2]) > tol;
    m[i] = fa || fb ? 1 : 0;
  }
  return m;
}

function windowHasForeground(m: Uint8Array, W: number, wx: number, wy: number, win: number): boolean {
  for (let j = 0; j < win; j++) {
    const row = (wy + j) * W + wx;
    for (let i = 0; i < win; i++) if (m[row + i]) return true;
  }
  return false;
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [parseInt(f.slice(0, 2), 16), parseInt(f.slice(2, 4), 16), parseInt(f.slice(4, 6), 16)];
}

/** Share of pixels that belong to the object (differ from the background) in either image. */
export function foregroundFraction(a: Raw, b: Raw, bg: [number, number, number]): number {
  const m = foregroundMask(a, b, bg);
  let n = 0;
  for (const v of m) n += v;
  return n / m.length;
}

/**
 * Share of pixels whose largest channel difference exceeds `threshold` (0-255). With a
 * background colour, the share is of object pixels, not of the whole image.
 */
export function changedFraction(a: Raw, b: Raw, threshold = 16, bg?: [number, number, number]): number {
  let changed = 0;
  const total = a.width * a.height;
  const mask = bg ? foregroundMask(a, b, bg) : null;
  let px = 0;
  for (let i = 0; i < total; i++) {
    if (mask && !mask[i]) continue;
    px++;
    const j = i * 3;
    const d = Math.max(Math.abs(a.data[j] - b.data[j]), Math.abs(a.data[j + 1] - b.data[j + 1]), Math.abs(a.data[j + 2] - b.data[j + 2]));
    if (d > threshold) changed++;
  }
  return px ? changed / px : 0;
}

/** Heatmap: dimmed grayscale of `a`, with differences painted red (amplified 4x). */
export async function diffImage(a: Raw, b: Raw): Promise<Buffer> {
  const out = Buffer.alloc(a.width * a.height * 3);
  for (let i = 0; i < a.width * a.height; i++) {
    const j = i * 3;
    const g = (0.299 * a.data[j] + 0.587 * a.data[j + 1] + 0.114 * a.data[j + 2]) * 0.35 + 150;
    const d = Math.min(255, 4 * Math.max(Math.abs(a.data[j] - b.data[j]), Math.abs(a.data[j + 1] - b.data[j + 1]), Math.abs(a.data[j + 2] - b.data[j + 2])));
    const t = d / 255;
    out[j] = Math.round(g * (1 - t) + 255 * t);
    out[j + 1] = Math.round(g * (1 - t) + 20 * t);
    out[j + 2] = Math.round(g * (1 - t) + 20 * t);
  }
  return sharp(out, { raw: { width: a.width, height: a.height, channels: 3 } }).png().toBuffer();
}

const toDataUrl = (b: Buffer) => `data:image/png;base64,${b.toString('base64')}`;

/** Compose a labelled grid in the renderer page (it has fonts). */
export async function composeGrid(
  page: Page,
  opts: { rows: Array<Array<Buffer | null>>; colLabels?: string[]; rowLabels?: string[]; cellWidth: number; cellHeight: number; title?: string },
): Promise<Buffer> {
  const url = await page.evaluate(
    (o) => (window as unknown as { __toolkit: { compose: (o: unknown) => Promise<string> } }).__toolkit.compose(o),
    { ...opts, rows: opts.rows.map((r) => r.map((b) => (b ? toDataUrl(b) : null))) },
  );
  return dataUrlToBuffer(url);
}
