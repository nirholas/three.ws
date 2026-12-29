import { upload } from "@canva/asset";
import { createClient } from "src/core/client";
import { insertStill, insertTurntable } from "src/core/insert";
import type { ModelItem } from "src/core/types";
import { sequenceFetch } from "./helpers";

const model: ModelItem = {
  id: "3ddf10f4",
  title: "A small marble chair",
  prompt: "a small marble chair",
  previewImageUrl: null,
  glbUrl: "https://three.ws/cdn/forge/479ca32889f6/3ddf10f4.glb",
};

function blobResponse(type: string): Response {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    blob: async () => new Blob(["bytes"], { type }),
  } as unknown as Response;
}

const mockUpload = jest.mocked(upload);

beforeEach(() => {
  jest.resetAllMocks();
  mockUpload.mockResolvedValue({
    ref: "ref-1",
    whenUploaded: async () => undefined,
  } as never);
});

describe("insertStill", () => {
  it("renders the PNG, uploads it as an AI-disclosed image and places it", async () => {
    const { fetchImpl, calls } = sequenceFetch([
      blobResponse("image/png"),
      blobResponse("image/png"),
    ]);
    const addElement = jest.fn().mockResolvedValue(undefined);
    await insertStill({
      client: createClient({ apiKey: "k", fetchImpl }),
      model,
      background: "transparent",
      angle: "front",
      addElement,
    });

    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.url.includes("/api/render/glb?"))).toBe(true);
    const options = mockUpload.mock.calls[0]?.[0];
    expect(options).toMatchObject({
      type: "image",
      mimeType: "image/png",
      aiDisclosure: "app_generated",
    });
    expect((options as { url: string }).url).toMatch(
      /^data:image\/png;base64,/,
    );
    expect((options as { thumbnailUrl: string }).thumbnailUrl).toMatch(
      /^data:image\/png;base64,/,
    );
    expect(addElement).toHaveBeenCalledWith(
      expect.objectContaining({ type: "image", ref: "ref-1" }),
    );
  });
});

describe("insertTurntable", () => {
  it("verifies the GIF renders, then uploads it by public URL as a video", async () => {
    const { fetchImpl, calls } = sequenceFetch([
      blobResponse("image/png"),
      blobResponse("image/gif"),
    ]);
    const addElement = jest.fn().mockResolvedValue(undefined);
    await insertTurntable({
      client: createClient({ apiKey: "k", fetchImpl }),
      model,
      background: "dark",
      addElement,
    });

    expect(calls[1]?.url).toContain("/api/render/animate?");
    const options = mockUpload.mock.calls[0]?.[0] as {
      type: string;
      mimeType: string;
      url: string;
    };
    expect(options).toMatchObject({ type: "video", mimeType: "image/gif" });
    expect(options.url).toBe(calls[1]?.url);
    expect(addElement).toHaveBeenCalledWith(
      expect.objectContaining({ type: "video", ref: "ref-1" }),
    );
  });

  it("stops before uploading when the server does not return a GIF", async () => {
    const { fetchImpl } = sequenceFetch([
      blobResponse("image/png"),
      blobResponse("text/html"),
    ]);
    const addElement = jest.fn();
    await expect(
      insertTurntable({
        client: createClient({ apiKey: "k", fetchImpl }),
        model,
        background: "white",
        addElement,
      }),
    ).rejects.toMatchObject({ code: "bad_response" });
    expect(mockUpload).not.toHaveBeenCalled();
    expect(addElement).not.toHaveBeenCalled();
  });
});
