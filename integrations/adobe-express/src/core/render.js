import { API_BASE } from "./config.js";

export const ANGLES = {
  "three-quarter": { azimuth: 35, elevation: 12 },
  front: { azimuth: 0, elevation: 8 },
  side: { azimuth: 90, elevation: 8 },
  back: { azimuth: 180, elevation: 8 },
};

const BACKGROUND_VALUE = {
  transparent: "transparent",
  white: "#ffffff",
  dark: "#14161a",
};

export const STILL_SIZE = 1536;
export const TURNTABLE_SIZE = 480;

/** URL of the PNG render of a model from a chosen angle. */
export function stillUrl({ glbUrl, angle, background, size = STILL_SIZE, baseUrl = API_BASE }) {
  const { azimuth, elevation } = ANGLES[angle];
  const params = new URLSearchParams({
    glbUrl,
    width: String(size),
    height: String(size),
    background: BACKGROUND_VALUE[background],
    azimuth: String(azimuth),
    elevation: String(elevation),
  });
  return `${baseUrl}/api/render/glb?${params}`;
}

/** URL of the looping GIF turntable of a model. */
export function turntableUrl({ glbUrl, background, size = TURNTABLE_SIZE, baseUrl = API_BASE }) {
  const params = new URLSearchParams({
    src: glbUrl,
    clip: "idle",
    spin: "360",
    frames: "24",
    fps: "12",
    size: String(size),
    bg: BACKGROUND_VALUE[background],
    format: "gif",
  });
  return `${baseUrl}/api/render/animate?${params}`;
}
