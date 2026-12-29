# three.ws 3D Studio

**Author:** three-ws
**Version:** 0.2.0
**Type:** tool
**Source:** <https://github.com/nirholas/three.ws/tree/main/integrations/dify/three_ws>

Free text-to-3D for Dify agents and workflows. Describe an object or a
character and get back a real, downloadable GLB file plus a browser viewer link.
No payment. It does need a free three.ws account, so every model has an owner
who can publish or delete it (new models are unlisted until you publish them).

## Tools

| Tool | What it does |
| --- | --- |
| **Generate 3D Model** | Text to a textured 3D model (GLB). Draft, standard or high quality. |
| **Create 3D Avatar** | Text or a reference image to a rigged, animation-ready humanoid character. |
| **Rig 3D Model** | Adds a humanoid skeleton and skin weights to a GLB you already have. |
| **Search 3D Assets** | Searches free props and motion clips (CC0) and rigged characters (Mixamo licence). |

Each generation tool returns:

- a text summary with the GLB URL and viewer link (for chat apps),
- a JSON object with `status`, `glb_url`, `viewer_url`, `ar_url`,
  `poster_png_url` and `embed_html` (for workflow variables),
- optionally the GLB itself as a file output (turn on **Attach GLB file**).

## Setup

1. Install the plugin from the Dify Marketplace.
2. Sign in to three.ws (free) and create an API key at
   <https://three.ws/dashboard/api-keys>.
3. In Dify, open the three.ws plugin's authorization settings and paste the key.
   Dify checks it against three.ws before saving it.
4. Add any of the four tools to an agent or a workflow.

## Usage notes

- A draft model usually takes about a minute; standard, high and avatars take a
  few minutes. If a generation is still running after nine minutes, the tool
  returns `status: "pending"` with a viewer link that opens the model by itself
  the moment it is ready.
- Search the catalog first: a ready-made CC0 asset is instant.
- The free service caps generations per account per hour. When the cap is
  reached, the tool says when to try again.
- If the key is missing, revoked or mistyped, the tool says so and links to the
  API keys page. Your models also appear at <https://three.ws/creations>.
- Generated GLB files are public at unguessable URLs. Do not put private details
  in a prompt.

## Privacy

Prompts, image URLs, GLB URLs and your API key are sent to three.ws over HTTPS to
run the tools. The plugin itself stores nothing: Dify keeps your key. See the
three.ws privacy policy at <https://three.ws/legal/privacy>.

## Contact

- Issues: <https://github.com/nirholas/three.ws/issues>
- Website: <https://three.ws>
- Docs: <https://three.ws/docs>
