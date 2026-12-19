import { ToolError } from '../config.js';
/** Read image dimensions from headers only, without decoding pixels. */
export interface ImageHeader {
  mime: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/ktx2' | 'image/avif' | string;
  width: number;
  height: number;
  /** KTX2 only. */
  vkFormat?: number;
  supercompression?: number;
  levels?: number;
}

const u32be = (b: Uint8Array, o: number) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
const u32le = (b: Uint8Array, o: number) => b[o] + (b[o + 1] << 8) + (b[o + 2] << 16) + ((b[o + 3] << 24) >>> 0);
const u24le = (b: Uint8Array, o: number) => b[o] + (b[o + 1] << 8) + (b[o + 2] << 16);
const u16be = (b: Uint8Array, o: number) => (b[o] << 8) + b[o + 1];
const u16le = (b: Uint8Array, o: number) => b[o] + (b[o + 1] << 8);
const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));

const KTX2_MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];

export function sniffImageMime(b: Uint8Array): string | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'image/webp';
  if (b.length >= 12 && KTX2_MAGIC.every((v, i) => b[i] === v)) return 'image/ktx2';
  if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp') {
    // Major brand or any compatible brand (files with a "mif1" major brand list "avif" later).
    const end = Math.min(u32be(b, 0), b.length, 256);
    for (let i = 8; i + 4 <= end; i += 4) if (/avi[fs]/.test(ascii(b, i, 4))) return 'image/avif';
  }
  return null;
}

export function readImageHeader(b: Uint8Array): ImageHeader | null {
  const mime = sniffImageMime(b);
  try {
    switch (mime) {
      case 'image/png': {
        // Apple "CgBI" PNGs put IHDR one chunk later.
        const off = ascii(b, 12, 4) === 'CgBI' ? 32 : 16;
        return { mime, width: u32be(b, off), height: u32be(b, off + 4) };
      }
      case 'image/jpeg': {
        let i = 2;
        while (i + 9 < b.length) {
          if (b[i] !== 0xff) {
            i++;
            continue;
          }
          const marker = b[i + 1];
          if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
            i += 2;
            continue;
          }
          const len = u16be(b, i + 2);
          const isSOF = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
          if (isSOF) return { mime, height: u16be(b, i + 5), width: u16be(b, i + 7) };
          if (len < 2) return null;
          i += 2 + len;
        }
        return null;
      }
      case 'image/webp': {
        const chunk = ascii(b, 12, 4);
        if (chunk === 'VP8 ') return { mime, width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
        if (chunk === 'VP8L') {
          const bits = u32le(b, 21);
          return { mime, width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
        }
        if (chunk === 'VP8X') return { mime, width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
        return null;
      }
      case 'image/ktx2':
        return {
          mime,
          vkFormat: u32le(b, 12),
          width: u32le(b, 20),
          height: Math.max(1, u32le(b, 24)),
          levels: Math.max(1, u32le(b, 40)),
          supercompression: u32le(b, 44),
        };
      case 'image/avif': {
        // Image spatial extents ('ispe') boxes: size, 'ispe', version/flags, width, height. A file
        // can hold several (grid tiles, thumbnails, alpha); the largest one bounds what a decoder
        // allocates, so that is the size we check.
        const limit = Math.min(b.length - 16, 65536);
        let width = 0;
        let height = 0;
        for (let i = 4; i < limit; i++) {
          if (b[i] === 0x69 && b[i + 1] === 0x73 && b[i + 2] === 0x70 && b[i + 3] === 0x65) {
            const w = u32be(b, i + 8);
            const h = u32be(b, i + 12);
            if (w * h > width * height) [width, height] = [w, h];
          }
        }
        return { mime, width, height };
      }
      default:
        return mime ? { mime, width: 0, height: 0 } : null;
    }
  } catch {
    return null;
  }
}

/**
 * Estimated GPU memory for a texture once uploaded, including a full mip chain.
 * PNG/JPEG/WebP/AVIF decode to RGBA8 (4 bytes per pixel). KTX2 with Basis Universal
 * (vkFormat 0) transcodes to a block-compressed format, roughly 1 byte per pixel for
 * UASTC (BC7/ASTC 4x4) and 0.5 for ETC1S on opaque textures; we use 1 to stay conservative.
 */
/** GPU bytes per pixel of a KTX2 vkFormat. 0 = Basis Universal (transcoded, ~1 B/px). Unknown: 4. */
function ktx2BytesPerPixel(vk: number): number {
  if (vk === 0) return 1;
  if ([131, 132, 133, 134, 147, 148, 149, 150, 153, 154].includes(vk)) return 0.5; // BC1, BC4, ETC2 RGB/RGBA1, EAC R11
  if ((vk >= 135 && vk <= 146) || [151, 152, 155, 156, 157, 158].includes(vk)) return 1; // BC2/3/5/6H/7, ETC2 RGBA8, EAC RG11, ASTC 4x4
  if (vk >= 9 && vk <= 15) return 1; // R8
  if (vk >= 16 && vk <= 22) return 2; // R8G8
  if (vk >= 23 && vk <= 36) return 3; // R8G8B8 / B8G8R8 (uploaded padded on most GPUs, counted as 3)
  if (vk >= 37 && vk <= 50) return 4; // R8G8B8A8 / B8G8R8A8
  if (vk >= 70 && vk <= 76) return 2; // R16
  if (vk >= 77 && vk <= 83) return 4; // R16G16
  if (vk >= 84 && vk <= 90) return 6; // R16G16B16
  if (vk >= 91 && vk <= 97) return 8; // R16G16B16A16
  if (vk >= 98 && vk <= 100) return 4; // R32
  if (vk >= 101 && vk <= 103) return 8; // R32G32
  if (vk >= 104 && vk <= 106) return 12; // R32G32B32
  if (vk >= 107 && vk <= 109) return 16; // R32G32B32A32
  return 4;
}

export function estimateGpuBytes(h: ImageHeader): number {
  const px = h.width * h.height;
  const mip = 4 / 3;
  if (h.mime === 'image/ktx2') return Math.round(px * ktx2BytesPerPixel(h.vkFormat ?? 0) * mip);
  return Math.round(px * 4 * mip);
}

/**
 * Pixel count of an image, checked before anything decodes it. Refuses formats we cannot size
 * from the header (the browser would still decode them) and images over the per-texture limit.
 */
export function checkedImagePixels(b: Uint8Array, label: string, maxPixels: number): number {
  const mime = sniffImageMime(b);
  if (!mime) throw new ToolError(`${label} is not a PNG, JPEG, WebP, KTX2 or AVIF image.`, 'bad_image');
  const h = readImageHeader(b);
  if (!h || !(h.width > 0 && h.height > 0)) {
    throw new ToolError(`${label}: could not read its size from the ${mime} header, so it is not decoded (decompression bomb guard). The file is probably corrupt; run validate_model to see the problem.`, 'bad_image');
  }
  const px = h.width * h.height;
  if (px > maxPixels) throw new ToolError(`${label} is ${h.width}x${h.height}, over the per-texture limit of ${maxPixels} pixels.`, 'too_large');
  return px;
}

/** 1x1 transparent PNG, used in place of a texture that could not be found. */
export const PLACEHOLDER_PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
);
