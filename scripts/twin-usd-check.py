"""Run the OpenUSD validators (what the usdchecker command runs) on a factory twin export.

  python scripts/twin-usd-check.py <factory_twin.usda>

Prints one JSON line with the error and warning counts, the variant set and the
number of prims. Exit code 1 on any error or a missing `layout` variant set.
The pip `usd-core` wheel has the validation framework but not the CLI, so this
drives the same validators through the Python binding (as workers/usd-export does).
"""
import json
import sys

from pxr import Usd, UsdValidation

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
machines = stage.GetPrimAtPath("/Factory/Machines")
vset = machines.GetVariantSets().GetVariantSet("layout") if machines else None
report = {
    "errors": len(errors),
    "warnings": len(warnings),
    "variants": vset.GetVariantNames() if vset else [],
    "selected": vset.GetVariantSelection() if vset else None,
    "prims": len(list(stage.Traverse())),
    "details": errors[:10],
}
print(json.dumps(report))
sys.exit(1 if errors or not vset else 0)
