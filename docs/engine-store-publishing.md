# Publishing the engine bridges to the stores

The Unity, Godot and Unreal bridges ([overview](./engine-bridges.md)) and the Blender add-on (`integrations/blender/three_ws`, published to Blender Extensions) are packaged and validated by one script. The owner submits the output to each store.

```sh
npm run package:engine-stores            # build everything into dist/engine-stores
npm run package:engine-stores -- --check # validate only, write nothing
npm run package:engine-stores -- --only godot   # unity | godot | unreal | blender
npm run package:engine-stores -- --sync  # first write the in-repo store files the validator requires, then package
npm run package:engine-stores -- --godot <bin> --blender <bin>  # also run the real engine's own validator
```

`--sync` writes missing Unity `.meta` files (GUIDs derived from the package name and path, so they are stable) and the committed icons (`packages/godot-bridge/media/icon.png`, `packages/unreal-bridge/Resources/Icon128.png`). `--godot` and `--blender` (or `GODOT_BIN` and `BLENDER_BIN`) run Godot headless against a fresh project with the archive unzipped as the Asset Library installs it, and `blender --command extension validate` on the Blender zip. Without a binary, the engine-side check is skipped and the script prints a note.

The script exits 1 if any validation fails. Zips are deterministic: sorted entries, fixed timestamps, so the same source tree always gives the same SHA-256. Output:

| Path | Content |
|---|---|
| `dist/engine-stores/manifest.json` | Per bridge: version, zip name, bytes, SHA-256, file count, every check that passed or failed |
| `dist/engine-stores/<engine>/<zip>` | The upload artifact |
| `dist/engine-stores/<engine>/listing.json` | Store listing text, copied from `docs/engine-store-listings/<engine>.json` |
| `dist/engine-stores/<engine>/artwork/` | Store key images rendered at each store's exact size: Unity icon 160x160, card 420x280, cover 1950x1300, social 1200x630; Godot icon 256x256; Unreal gallery 1920x1080 and icon 128x128; Blender icon 256x256 and featured 1920x1080 |

## What is validated

Per bridge: required files exist; version is `x.y.z` and the listing version and minimum engine version equal the engine's own manifest (`package.json`, `plugin.cfg` plus `project.godot`, `.uplugin`, `blender_manifest.toml`); the LICENSE matches the listing license (Apache-2.0 for Unity, Godot and Unreal, GPL-3.0-or-later for Blender); no en or em dash and no unfinished-work marker in any packaged text file; the listing has every required field, a tagline of at most 80 characters (64 for Blender, where it must equal the manifest tagline), a description of at least 200 characters, https links, and a data disclosure. Unity also requires `documentationUrl`, `changelogUrl`, `licensesUrl`, valid asmdefs, existing sample paths and a `.meta` with a unique GUID beside every asset. Godot requires a complete `plugin.cfg` whose script exists, an addon LICENSE identical to the package LICENSE, and a square icon of at least 128px. Unreal requires an integer `Version`, `DocsURL`, `EngineVersion` as `5.x.0`, the Interchange plugin declared, a `Build.cs` and a Win64, Mac and Linux allow list for each module, `README.md` and `LICENSE` in `Config/FilterPlugin.ini`, a 128x128 icon, the publisher copyright line at the top of every source file, and `FabURL` (not the retired `MarketplaceURL`) once set. Blender requires a valid extension manifest (`schema_version` 1.0.0, type `add-on`, tagline without trailing punctuation, permission reasons of at most 64 characters) and no leftover `bl_info`. Tests: `tests/package-engine-bridges.test.js`.

## Listing metadata

Edit `docs/engine-store-listings/{unity,godot,unreal,blender}.json`. They carry name, tagline, description, category, tags, price (Free), license, links, the data disclosure and the store-specific upload steps. When a bridge version changes, bump the engine manifest and the listing together; the validator rejects a mismatch.

## Submission checklist

All four: be signed in to the owner's publisher account; run `npm run package:engine-stores`; confirm every line says PASS; paste a three.ws API key from [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys) into the bridge's key box, because generating needs a free account and answers 401 without one; take 3 to 5 real screenshots of the editor window generating a model.

- [ ] **Unity Asset Store.** Create a Publisher Portal product (Package). In a Unity 2021.3 project containing `packages/unity-bridge`, run Asset Store Tools > Package Upload, validate, upload. Fill the page from `unity/listing.json`. Media: icon 160x160, card 420x280, cover 1950x1300, rendered into `unity/artwork`.
- [ ] **Godot Asset Library.** Create a GitHub release attaching `godot/three-ws-forge-bridge-godot-<version>.zip`. Asset Library > Submit Asset: provider Custom, download URL the release asset, Godot version 4.3, icon URL from `godot/artwork/icon.png` (or the committed `packages/godot-bridge/media/icon.png` on raw.githubusercontent.com), text from `godot/listing.json`.
- [ ] **Fab (Unreal).** Install Unreal 5.3 or later, run `RunUAT BuildPlugin -Plugin=<path>/packages/unreal-bridge/ThreeWsBridge.uplugin -Package=<out> -TargetPlatforms=Win64+Linux` once per supported engine version, create a Code Plugin listing in the Fab Publisher Portal, upload each build, fill the page from `unreal/listing.json`. After approval, set `FabURL` in the `.uplugin`.
- [ ] **Blender Extensions.** Run `blender --command extension build` in `integrations/blender/three_ws`, then upload the zip at extensions.blender.org/submit with the text from `blender/listing.json`, the icon and featured image from `blender/artwork`, and at least one screenshot of the sidebar panel. The sidebar panel and Generate operator need an interactive Blender window, so run the local smoke test and post-publish checks in [`integrations/blender/SUBMITTING.md`](../integrations/blender/SUBMITTING.md) first.

## Honest limits

Unreal binaries need an Unreal install, so Fab's per-version build runs on the owner's machine. Unity and Godot submissions need no engine installed beyond the Unity Editor for Asset Store Tools, and Blender needs Blender only to build the extension zip and run its validator. Review times and approval are the stores' decision.
