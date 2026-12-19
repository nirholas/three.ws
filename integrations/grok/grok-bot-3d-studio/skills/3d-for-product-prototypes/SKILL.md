---
name: 3d-for-product-prototypes
description: Use when a product or design team wants concept models, quick 3D mock-ups for a review, or a printable prototype from three.ws 3D Studio.
---

# Concept models and printable prototypes

1. Start from what the team has: a sketch (`create_model` with `sketch_url` and a `description`), a reference photo (`photo_urls`), or words (`prompt`). While the sketch engine is offline the studio makes the model from the description and says so.
2. Review in the thread with the viewer and AR links; AR shows the real size on a desk.
3. Iterate with `edit_model` in plain words, one change at a time ("thicker base", "rounder corners", "add a cable slot at the back").
4. `make_printable` with `height_mm` set to the real height. It closes the mesh into a watertight solid and returns an STL in millimetres (any slicer), a 3MF with colour and a report: watertight or not, volume in cm3, a printability score and what was repaired.
5. Good defaults: 80 to 150 mm for a desk prototype; print the STL in PLA at 0.2 mm layers. If the report says walls are thin, scale it up or ask for "thicker walls" with `edit_model` first.

Generated models are concept geometry, not engineering CAD: they have no tolerances. Say so when someone asks for a part that must fit another part.
