---
name: find-3d-model
description: Find a ready-made public-domain 3D object, show it, and help the user put it in a game, website or print. Use when the user needs a 3D model of an everyday object.
---

# Find and use a 3D object

1. Call `search_3d_models` with one or two plain words. If nothing matches, try one broader word.
2. Call `view_3d_model` with the id of the closest match so the user can turn it around.
3. If the user wants it on a website, call `get_3d_model_code` with the same id and give the code unchanged.
4. If the user has their own GLB file at a public link, use `inspect_3d_model` for size and detail, or `check_3d_print` for printing.

The library holds about 500 existing objects. It cannot create a new model, so say so when nothing fits.
