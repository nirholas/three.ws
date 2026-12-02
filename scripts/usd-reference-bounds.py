"""Independent ground truth for the /usd viewer test: opens each USD with the reference
OpenUSD (pxr) and prints up axis, metersPerUnit and the world-space size in meters.

    python usd-reference-bounds.py <root.usd[z]> [...]    ->  JSON on stdout
"""
import json
import sys

from pxr import Usd, UsdGeom


def measure(path):
    stage = Usd.Stage.Open(path)
    cache = UsdGeom.BBoxCache(Usd.TimeCode.Default(), [UsdGeom.Tokens.default_, UsdGeom.Tokens.render], useExtentsHint=False)
    root = stage.GetDefaultPrim() or stage.GetPseudoRoot()
    rng = cache.ComputeWorldBound(root).ComputeAlignedRange()
    mpu = UsdGeom.GetStageMetersPerUnit(stage)
    size = [float(v) * mpu for v in (rng.GetMax() - rng.GetMin())]
    variants = {}
    for prim in stage.Traverse():
        vs = prim.GetVariantSets()
        for name in vs.GetNames():
            variants[f"{prim.GetPath()}:{name}"] = vs.GetVariantSet(name).GetVariantNames()
    return {
        "upAxis": str(UsdGeom.GetStageUpAxis(stage)),
        "metersPerUnit": mpu,
        "sizeMeters": size,
        "variants": variants,
    }


if __name__ == "__main__":
    print(json.dumps({p: measure(p) for p in sys.argv[1:]}, indent=2, sort_keys=True))
