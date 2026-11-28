### Does it cost anything?

The plugin is free and MIT licensed. Generations run on your three.ws account and use its quota. A free account includes a daily allowance; when it runs out, queued models wait and resume automatically when the allowance resets.

### Where is the 3D model stored?

On three.ws, which serves the GLB and the viewer from its CDN. EmDash's media library accepts images, video, audio and PDF, not 3D models, so the plugin imports the preview render there and links to the hosted GLB.

### How long does a model take?

Draft quality usually takes one to three minutes. Standard and High take longer. Models are checked every minute in the background; **Check progress** on the 3D models page checks right away.

### Can I generate from an AI assistant?

Yes. Enable the plugin's MCP tools and ask your assistant to generate a model. `generate_3d_model` is marked destructive because it spends account quota, so clients can ask you to confirm before calling it.

### What happens if three.ws is busy?

Busy lanes, rate limits and timeouts are retried automatically with the same idempotency key, so a retry never starts a second generation. Only a rejected key or a failed generation marks a model as failed, and **Generate again** starts a fresh attempt.
