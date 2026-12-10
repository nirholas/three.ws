import { API_BASE } from "./config";

export type AnglePreset = "three-quarter" | "front" | "side" | "back";
export type Background = "transparent" | "white" | "dark";

export const ANGLES: Record<
  AnglePreset,
  { azimuth: number; elevation: number }
> = {
  "three-quarter": { azimuth: 35, elevation: 12 },
  front: { azimuth: 0, elevation: 8 },
  side: { azimuth: 90, elevation: 8 },
  back: { azimuth: 180, elevation: 8 },
};

const BACKGROUND_VALUE: Record<Background, string> = {
  transparent: "transparent",
  white: "#ffffff",
  dark: "#14161a",
};

export const STILL_SIZE = 1536;
export const STILL_THUMB_SIZE = 256;
export const TURNTABLE_SIZE = 480;

export type StillOptions = {
  glbUrl: string;
  angle: AnglePreset;
  background: Background;
  size?: number;
  baseUrl?: string;
};

/** URL of the PNG render of a model from a chosen angle. */
export function stillUrl(options: StillOptions): string {
  const { azimuth, elevation } = ANGLES[options.angle];
  const size = options.size ?? STILL_SIZE;
  const params = new URLSearchParams({
    glbUrl: options.glbUrl,
    width: String(size),
    height: String(size),
    background: BACKGROUND_VALUE[options.background],
    azimuth: String(azimuth),
    elevation: String(elevation),
  });
  return `${options.baseUrl ?? API_BASE}/api/render/glb?${params}`;
}

export type TurntableOptions = {
  glbUrl: string;
  background: Background;
  size?: number;
  baseUrl?: string;
};

/** URL of the looping GIF turntable of a model. Public, https, no redirect, as Canva requires. */
export function turntableUrl(options: TurntableOptions): string {
  const params = new URLSearchParams({
    src: options.glbUrl,
    clip: "idle",
    spin: "360",
    frames: "24",
    fps: "12",
    size: String(options.size ?? TURNTABLE_SIZE),
    bg: BACKGROUND_VALUE[options.background],
    format: "gif",
  });
  return `${options.baseUrl ?? API_BASE}/api/render/animate?${params}`;
}

/** Reads a Blob as a base64 data URL, which Canva accepts for images up to 10 MB. */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read the rendered image."));
    };
    reader.onerror = () =>
      reject(new Error("Could not read the rendered image."));
    reader.readAsDataURL(blob);
  });
}
