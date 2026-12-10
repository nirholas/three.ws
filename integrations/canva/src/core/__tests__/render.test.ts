import { stillUrl, turntableUrl } from "src/core/render";

const GLB = "https://three.ws/cdn/forge/479ca32889f6/3ddf10f4.glb";

describe("render URLs", () => {
  it("builds a still render URL with the angle and background", () => {
    const url = new URL(
      stillUrl({ glbUrl: GLB, angle: "side", background: "transparent" }),
    );
    expect(url.origin + url.pathname).toBe("https://three.ws/api/render/glb");
    expect(url.searchParams.get("glbUrl")).toBe(GLB);
    expect(url.searchParams.get("azimuth")).toBe("90");
    expect(url.searchParams.get("background")).toBe("transparent");
    expect(url.searchParams.get("width")).toBe("1536");
  });

  it("builds a GIF turntable URL that satisfies Canva's upload rules", () => {
    const raw = turntableUrl({ glbUrl: GLB, background: "white" });
    const url = new URL(raw);
    expect(url.protocol).toBe("https:");
    expect(url.pathname).toBe("/api/render/animate");
    expect(url.searchParams.get("format")).toBe("gif");
    expect(url.searchParams.get("spin")).toBe("360");
    expect(url.searchParams.get("bg")).toBe("#ffffff");
    expect(raw.length).toBeLessThan(4096);
    expect(raw).not.toMatch(/[\s<>{}^`]/);
  });
});
