"""Validate a scene export from the team asset store (what usdchecker runs) and
prove the composition: every instance is a reference, every asset wrapper loads
its geometry as a payload.

  python scripts/asset-usd-check.py <scene.usda>

Prints one JSON line. Exit code 1 on any validation error, any instance without a
reference arc, or a payload that does not bring in geometry. The pip `usd-core`
wheel has the validation framework but not the CLI, so this drives the same
validators through the Python binding (as scripts/twin-usd-check.py does).
"""
import json
import sys

from pxr import Usd, UsdGeom, UsdValidation

path = sys.argv[1]
ctx = UsdValidation.ValidationContext(UsdValidation.ValidationRegistry().GetOrLoadAllValidators())
stage = Usd.Stage.Open(path)
errors, warnings = [], []
for err in ctx.Validate(stage):
    if err.HasNoError():
        continue
    entry = {"rule": str(err.GetIdentifier()), "message": err.GetMessage()}
    kind = err.GetType()
    if kind == UsdValidation.ValidationErrorType.Error:
        errors.append(entry)
    elif kind == UsdValidation.ValidationErrorType.Warn:
        warnings.append(entry)

assets = stage.GetPrimAtPath("/World/Assets")
instances = list(assets.GetChildren()) if assets else []
with_reference = 0
with_payload = 0
meshes = 0
versions = []
signatures = {}
for inst in instances:
    refs = [r for r in inst.GetPrimStack() if r.referenceList.GetAddedOrExplicitItems()]
    if refs:
        with_reference += 1
    # The payload lives on the referenced wrapper prim, so it shows in the composed arcs.
    if inst.HasAuthoredPayloads() or any(
        s.payloadList.GetAddedOrExplicitItems() for s in inst.GetPrimStack()
    ):
        with_payload += 1
    inst_meshes = [p for p in Usd.PrimRange(inst) if p.IsA(UsdGeom.Mesh)]
    meshes += len(inst_meshes)
    versions.append(inst.GetCustomDataByKey("threewsAssetVersion"))
    # What the composed stage really holds for this instance: the triangle and point
    # counts of every mesh under it, keyed by the asset the instance claims to be.
    shape = []
    for m in inst_meshes:
        mesh = UsdGeom.Mesh(m)
        shape.append((len(mesh.GetFaceVertexCountsAttr().Get() or []), len(mesh.GetPointsAttr().Get() or [])))
    asset_id = inst.GetCustomDataByKey("threewsAssetId")
    key = (asset_id, inst.GetCustomDataByKey("threewsAssetVersion"))
    signatures.setdefault(key, set()).add(tuple(sorted(shape)))

# One asset version must compose to one geometry, and two different assets must not
# compose to the same one (a wrapper that loaded the wrong asset's file).
inconsistent = [list(map(str, k)) for k, v in signatures.items() if len(v) > 1]
by_shape = {}
for (asset_id, _version), shapes in signatures.items():
    for sh in shapes:
        by_shape.setdefault(sh, set()).add(asset_id)
duplicated = [sorted(map(str, ids)) for ids in by_shape.values() if len(ids) > 1]
distinct_geometries = len({sh for shapes in signatures.values() for sh in shapes})
if inconsistent:
    errors.append({"rule": "asset-geometry-consistent", "message": f"instances of one asset version compose to different geometry: {inconsistent}"})
if duplicated:
    errors.append({"rule": "asset-geometry-distinct", "message": f"different assets compose to identical geometry (a wrapper loaded the wrong file): {duplicated}"})

ok = not errors and instances and with_reference == len(instances) and with_payload == len(instances) and meshes > 0
print(json.dumps({
    "errors": len(errors), "warnings": len(warnings),
    "instances": len(instances), "with_reference": with_reference, "with_payload": with_payload,
    "meshes": meshes, "versions": versions, "distinct_geometries": distinct_geometries, "details": errors + warnings,
}))
sys.exit(0 if ok else 1)
