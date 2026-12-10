import { upload } from "@canva/asset";
import type { addElementAtCursor, addElementAtPoint } from "@canva/design";
import type { Client } from "./client";
import { ApiError } from "./errors";
import {
  STILL_THUMB_SIZE,
  blobToDataUrl,
  stillUrl,
  turntableUrl,
} from "./render";
import type { AnglePreset, Background } from "./render";
import type { ModelItem } from "./types";

/** Whichever of addElementAtPoint or addElementAtCursor the current design supports. */
export type AddElement = typeof addElementAtPoint | typeof addElementAtCursor;

export type InsertOptions = {
  client: Client;
  model: ModelItem;
  background: Background;
  addElement: AddElement;
  signal?: AbortSignal;
};

function altText(
  model: ModelItem,
  kind: string,
): { text: string; decorative: false } {
  return { text: `${kind} of a 3D model: ${model.title}`, decorative: false };
}

function assetName(model: ModelItem, suffix: string): string {
  return `${model.title.slice(0, 200)} (${suffix})`;
}

/** Renders the model to a PNG from one angle, uploads it to the user's media library and places it on the page. */
export async function insertStill(
  options: InsertOptions & { angle: AnglePreset },
): Promise<void> {
  const { client, model, background, angle, addElement, signal } = options;
  const [full, thumb] = await Promise.all([
    client.fetchBlob(
      stillUrl({ glbUrl: model.glbUrl, angle, background }),
      signal,
    ),
    client.fetchBlob(
      stillUrl({
        glbUrl: model.glbUrl,
        angle,
        background,
        size: STILL_THUMB_SIZE,
      }),
      signal,
    ),
  ]);
  const [url, thumbnailUrl] = await Promise.all([
    blobToDataUrl(full),
    blobToDataUrl(thumb),
  ]);

  const queued = await upload({
    type: "image",
    mimeType: "image/png",
    url,
    thumbnailUrl,
    name: assetName(model, "render"),
    aiDisclosure: "app_generated",
  });
  await addElement({
    type: "image",
    ref: queued.ref,
    altText: altText(model, "Render"),
  });
}

/** Uploads the looping GIF turntable by public URL (Canva treats GIFs as video) and places it on the page. */
export async function insertTurntable(options: InsertOptions): Promise<void> {
  const { client, model, background, addElement, signal } = options;
  const thumb = await client.fetchBlob(
    stillUrl({
      glbUrl: model.glbUrl,
      angle: "three-quarter",
      background,
      size: STILL_THUMB_SIZE,
    }),
    signal,
  );
  const thumbnailImageUrl = await blobToDataUrl(thumb);

  // Canva fetches the GIF itself after upload() and reports nothing back to the
  // app. Rendering it once here surfaces a render failure to the user and warms
  // the edge cache so Canva's fetch is a hit.
  const url = turntableUrl({ glbUrl: model.glbUrl, background });
  const gif = await client.fetchBlob(url, signal);
  if (gif.type !== "image/gif") {
    throw new ApiError(
      "bad_response",
      "three.ws did not return a turntable for this model.",
    );
  }

  const queued = await upload({
    type: "video",
    mimeType: "image/gif",
    url,
    thumbnailImageUrl,
    name: assetName(model, "turntable"),
    aiDisclosure: "app_generated",
  });
  await addElement({
    type: "video",
    ref: queued.ref,
    altText: altText(model, "Turntable"),
  });
}
