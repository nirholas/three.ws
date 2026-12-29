"""Read the facts of a USD stage with the reference OpenUSD: units, axis, layers,
composition arcs, variant sets and size."""

from __future__ import annotations

from pxr import Pcp, Usd, UsdGeom, UsdShade

MAX_LISTED = 200


def _layer_name(layer) -> str:
    return layer.realPath.rsplit("/", 1)[-1] if layer.realPath else layer.identifier.rsplit("/", 1)[-1]


def _direct_arcs(prim) -> list:
    """The references and payloads authored on the prim itself."""
    Query = Usd.PrimCompositionQuery
    only = Query.Filter()
    only.arcTypeFilter = Query.ArcTypeFilter.ReferenceOrPayload
    only.dependencyTypeFilter = Query.DependencyTypeFilter.Direct
    return Query(prim, only).GetCompositionArcs()


def inspect_stage(path: str) -> dict:
    stage = Usd.Stage.Open(path)
    up = str(UsdGeom.GetStageUpAxis(stage))
    mpu = float(UsdGeom.GetStageMetersPerUnit(stage))
    default_prim = stage.GetDefaultPrim()

    counts = {"prims": 0, "meshes": 0, "materials": 0, "xforms": 0, "skeletons": 0}
    types: dict[str, int] = {}
    variants, arcs = [], []
    for prim in stage.Traverse():
        counts["prims"] += 1
        t = prim.GetTypeName() or "(untyped)"
        types[t] = types.get(t, 0) + 1
        if prim.IsA(UsdGeom.Mesh):
            counts["meshes"] += 1
        if prim.IsA(UsdShade.Material):
            counts["materials"] += 1
        if prim.IsA(UsdGeom.Xform):
            counts["xforms"] += 1
        if t == "Skeleton":
            counts["skeletons"] += 1
        vsets = prim.GetVariantSets()
        for name in vsets.GetNames():
            vs = vsets.GetVariantSet(name)
            variants.append({"prim": str(prim.GetPath()), "set": name, "selection": vs.GetVariantSelection(), "variants": vs.GetVariantNames()})
        if prim.HasAuthoredReferences() or prim.HasAuthoredPayloads():
            for arc in _direct_arcs(prim):
                target = arc.GetTargetNode()
                kind = "payload" if arc.GetArcType() == Pcp.ArcTypePayload else "reference"
                arcs.append({"prim": str(prim.GetPath()), "kind": kind, "asset": _layer_name(target.layerStack.identifier.rootLayer), "target": str(target.path)})

    bounds = None
    root = default_prim if default_prim else stage.GetPseudoRoot()
    cache = UsdGeom.BBoxCache(Usd.TimeCode.Default(), [UsdGeom.Tokens.default_, UsdGeom.Tokens.render], useExtentsHint=False)
    rng = cache.ComputeWorldBound(root).ComputeAlignedRange()
    if not rng.IsEmpty():
        bounds = {"size_m": [round(float(v) * mpu, 6) for v in (rng.GetMax() - rng.GetMin())]}

    layers = [_layer_name(l) for l in stage.GetUsedLayers()]
    return {
        "openusd": ".".join(str(x) for x in Usd.GetVersion()),
        "stage": {
            "up_axis": up,
            "meters_per_unit": mpu,
            "default_prim": str(default_prim.GetPath()) if default_prim else None,
            "animated": stage.HasAuthoredTimeCodeRange(),
            "start_time": stage.GetStartTimeCode() if stage.HasAuthoredTimeCodeRange() else None,
            "end_time": stage.GetEndTimeCode() if stage.HasAuthoredTimeCodeRange() else None,
        },
        "counts": counts,
        "prim_types": dict(sorted(types.items(), key=lambda kv: -kv[1])[:20]),
        "bounds": bounds,
        "layers": layers[:MAX_LISTED],
        "variant_sets": variants[:MAX_LISTED],
        "arcs": arcs[:MAX_LISTED],
        "truncated": len(variants) > MAX_LISTED or len(arcs) > MAX_LISTED or len(layers) > MAX_LISTED,
    }
