import { ApiError } from "./errors.js";
import { stillUrl, turntableUrl } from "./render.js";

/**
 * Renders the model to a PNG and places it in the Express document.
 * `document` is `addOnUISdk.app.document`.
 */
export async function insertStill({ client, document, model, angle, background, signal }) {
  const blob = await client.fetchBlob(
    stillUrl({ glbUrl: model.glbUrl, angle, background }),
    signal,
  );
  if (blob.type !== "image/png") {
    throw new ApiError("bad_response", "three.ws did not return an image for this model.");
  }
  await document.addImage(blob, { title: `${model.title} (render)`, author: "three.ws" });
}

/** Renders the GIF turntable and places it as an animated image. */
export async function insertTurntable({ client, document, model, background, signal }) {
  const blob = await client.fetchBlob(
    turntableUrl({ glbUrl: model.glbUrl, background }),
    signal,
  );
  if (blob.type !== "image/gif") {
    throw new ApiError("bad_response", "three.ws did not return a turntable for this model.");
  }
  await document.addAnimatedImage(blob, {
    title: `${model.title} (turntable)`,
    author: "three.ws",
  });
}
