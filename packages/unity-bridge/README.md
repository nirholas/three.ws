# com.three-ws.forge-bridge

Unity UPM package that calls the public [three.ws](https://three.ws) Forge API
to generate a 3D mesh from a text prompt or reference image and imports the
result into your scene with [glTFast](https://github.com/atteneder/glTFast).

Implements [`specs/ENGINE_BRIDGE.md`](https://github.com/nirholas/three.ws/blob/main/specs/ENGINE_BRIDGE.md), the
contract shared with [`packages/godot-bridge`](../godot-bridge) and
[`packages/unreal-bridge`](../unreal-bridge). No glTF parsing lives in this
package: `ThreeWsForgeImporter` hands the downloaded `.glb` straight to
glTFast.

## Install

### Option A: Git URL (recommended)

In Unity, open **Window > Package Manager > + > Add package from git URL**
and enter:

```
https://github.com/nirholas/three.ws.git?path=/packages/unity-bridge
```

### Option B: Local path

Clone this repository, then in Package Manager choose
**+ > Add package from disk** and select
`packages/unity-bridge/package.json`.

Unity resolves the `com.unity.cloud.gltfast` and
`com.unity.nuget.newtonsoft-json` dependencies automatically from the
registry.

## Runnable example

1. After installing, open **Window > Package Manager**, select
   **Forge Bridge by three.ws** in the *In Project* list, and import the
   **Generate From Prompt** sample.
2. Open **Window > three.ws > Forge Bridge**.
3. Paste your three.ws API key into the **API key** field. Generating needs a
   free three.ws account: create a key at
   <https://three.ws/dashboard/api-keys>. The window keeps it in
   `EditorPrefs` on your machine, never in the project.
4. Type a prompt (e.g. "a weathered lighthouse"), pick a tier, and click
   **Generate and import**. The window submits the prompt to
   `POST /api/forge`, polls `GET /api/forge?job=<id>` until it finishes,
   downloads the `.glb`, and imports it into the open scene as a selected,
   undo-able `GameObject`.

The imported sample script
(`Samples~/GenerateFromPrompt/GenerateFromPromptSample.cs`) shows the same
flow driven at runtime instead of from editor tooling: attach it to any
`GameObject`, set its **Api Key** field (or the `THREE_WS_API_KEY`
environment variable, so no key is saved in a scene), enter Play mode, and
press **Space** to generate and drop a mesh in front of the main camera.

## API surface

- `ThreeWsClient` (`Runtime/ThreeWsClient.cs`): `GetCatalogAsync`,
  `GetHealthAsync`, `UploadReferenceImageAsync`, `SubmitTextAsync`,
  `SubmitImageAsync`, `WaitForGlbAsync`, `DownloadGlbAsync`.
- `ThreeWsForgeImporter` (`Runtime/ThreeWsForgeImporter.cs`):
  `ImportGlbAsync(path, parent, settings)` wraps glTFast's
  `GltfImport.Load` / `InstantiateMainSceneAsync` and applies the shared
  import settings (`generate_colliders`, `import_materials`, `scale`) from
  the spec.

## Authentication

Generating a model needs a free three.ws account. Create an API key at
<https://three.ws/dashboard/api-keys> and set it on the client:

```csharp
var client = new ThreeWsClient { ApiKey = "<your three.ws API key>" };
var submitted = await client.SubmitTextAsync("a weathered lighthouse", "draft");
```

The client sends it as `Authorization: Bearer <key>`. Without a key,
`SubmitTextAsync` and `SubmitImageAsync` come back with `Ok == false` and
the server's sign-in message in `Error`, and `UploadReferenceImageAsync`
throws a `ForgeException` carrying the same message.
Browsing the catalog, reading lane health, polling a job and downloading a
finished `.glb` need no key. Do not commit a key to your project: read it
from `EditorPrefs`, an environment variable or your own secret store.

Each `ThreeWsClient` also generates a random `x-forge-client` handle, which
groups one session's calls for rate limiting and carries no authority. Set
`ThreeWsClient.ProviderKey` to use your own BYOK geometry provider key
instead of the free-tier lane; see section 1 of the spec.

## License

Apache-2.0, see [`LICENSE`](./LICENSE).
