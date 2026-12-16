# The three.ws 3D Library for the Claude directory

A read-only connector that finds public-domain 3D objects, shows them inside a Claude conversation, checks 3D files and describes sign language. It needs no account.

| Part | Where |
|---|---|
| Server | `https://three.ws/api/mcp-3d-library`, in [`api/mcp-3d-library.js`](../api/mcp-3d-library.js) and [`api/_mcp-3d-library/`](../api/_mcp-3d-library) |
| Public page and documentation link | [three.ws/3d-library](https://three.ws/3d-library), in [`public/3d-library.html`](../public/3d-library.html) |
| Check of the live server | [`scripts/mcp-3d-library-preflight.mjs`](../scripts/mcp-3d-library-preflight.mjs) |
| Tests | [`tests/mcp-3d-library.test.js`](../tests/mcp-3d-library.test.js) |

## Why it is separate from the plugin

[The plugin](chatgpt-plugin.md) has 31 tools, and 23 of them read crypto data. Anthropic's [directory policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy) says it does not generally allow cryptocurrency software without written permission. This server has only the other eight: `search_3d_models`, `view_3d_model`, `get_3d_model_code`, `inspect_3d_model`, `check_3d_print`, `show_sign_language`, `list_signs` and `speak_as_guide`.

Do not add a crypto tool here unless Anthropic agrees in writing (`mcp-review@anthropic.com`). A test fails if one appears. The policy also rules out AI-made images, video and audio, so nothing here generates media.

## What Claude needs that other hosts do not

- **The view's origin.** Claude shows an error instead of a view unless the view names `{hash}.claudemcpcontent.com`, where the hash comes from the exact server address. [`widgets.js`](../api/_mcp-3d-library/widgets.js) computes it. A test copy on another address needs `APP_ORIGIN` set to that address.
- **No per-person limit.** Claude calls from its own shared addresses and sends no code for the person, so the limit is 3,000 requests a minute for each address.
- **Textures as images.** A strict content policy blocks the way three.js normally loads textures. The model view turns that off.

## Submit it

Only a person with a paid Claude account can do steps 3 to 5.

1. Deploy the server, page and privacy policy.
2. Run `npm run library:preflight`. Continue only when it ends with "Ready".
3. In Claude, add `https://three.ws/api/mcp-3d-library` as a custom connector and run each prompt in the table below. The form asks you to confirm that you ran every tool.
4. While there, take 3 to 5 PNG screenshots, at least 1000 pixels wide, cropped to the 3D view without the prompt.
5. Open [claude.ai/directory/manage](https://claude.ai/directory/manage), choose **Submit new**, then **MCP connector**, and fill it in from the next section.

| Tool | Prompt |
|---|---|
| `search_3d_models` | Find a wooden chair in the 3D library. |
| `view_3d_model` | Show me the Arm Chair 01 model. |
| `get_3d_model_code` | Give me the React code to put that chair on my website. |
| `inspect_3d_model` | What is in this model, and how can I make it smaller? https://three.ws/cdn/objects/polyhaven/glb/ArmChair_01.glb |
| `check_3d_print` | Can I 3D print this? https://three.ws/cdn/objects/polyhaven/glb/ArmChair_01.glb |
| `show_sign_language` | How do I sign "hello" and "thank you" in American Sign Language? |
| `list_signs` | Which words starting with H do you have signs for? |
| `speak_as_guide` | Have the 3D guide say "Welcome to the team, we are glad you are here!" |

The first three and the last make good screenshots.

## What to enter

**Connection:** `https://three.ws/api/mcp-3d-library`

**Name:** three.ws 3D Library

**One-liner:** Find public-domain 3D objects, view them in the conversation, and check 3D files for the web or 3D printing.

**Description:**

> Search about 500 public-domain (CC0) 3D objects and see them right in the conversation, where you can turn them, zoom in and download them. Get working code to put an object on a website with a web component, three.js or React.
>
> Have a model of your own? Give a public link to a GLB or glTF file to see its triangles, materials, textures and animations with suggestions for making it smaller, or check whether a GLB can be 3D printed.
>
> You can also look up American Sign Language signs word by word, and have a 3D robot present a short message.
>
> Every tool is read-only and no account is needed. The library finds existing objects and does not generate new ones.

**Documentation:** `https://three.ws/3d-library`

**Privacy policy:** `https://three.ws/legal/privacy#3d-library`

**Support:** `https://three.ws/support`

**Link name (permanent):** `three-ws-3d-library`

**Icon:** [`chatgpt-plugin/three-ws/assets/logo.svg`](../chatgpt-plugin/three-ws/assets/logo.svg). Export a PNG if the form asks for one.

**Use cases:**

1. Find a ready-made 3D object for a game, website or scene and see it before using it.
2. Get the code to show that object on a web page.
3. Check why a 3D file is large, or whether it can be 3D printed.
4. Look up how words are signed in American Sign Language.

**Needed before connecting:** nothing. **Reads or writes:** reads only. **Sign-in:** none.

**Data handling:** our own API. No health data and no sponsored content.

**Allowed link addresses:** `https://three.ws`

**Compliance:** read each of the seven statements before ticking it. These facts are true of this server: it moves no money, it generates no media with AI, it does not read or store conversations, and its documentation is public.

## After it is listed

Anthropic scans the submission and, by default, lists it as a Community connector. Some submissions are also read by a person. The status and any feedback appear in the same portal.

Keep the address, the tool names and their inputs the same. If a view changes in a way an open conversation could not use, give it a new number in its `ui://` address.
