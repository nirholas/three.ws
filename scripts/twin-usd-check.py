"""Run the OpenUSD validators (what the usdchecker command runs) on a factory twin export,
and checks that switching the layout variant really moves machines.

  python scripts/twin-usd-check.py <factory_twin.usda>

Prints one JSON line with the error and warning counts, the variant set and the
number of prims, plus the stage time range and animated prims when the simulated
shift was exported. Exit code 1 on any error or a missing `layout` variant set.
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
# The simulated shift, when exported: stage time range and the animated prims.
sim = None
scope = stage.GetPrimAtPath("/Factory/Simulation")
if scope:
    animated, buffers, state_at_end = 0, 0, {}
    end = stage.GetEndTimeCode()
    for prim in stage.Traverse():
        color = prim.GetAttribute("primvars:displayColor")
        if prim.GetName() == "body" and color and color.GetNumTimeSamples() > 1:
            animated += 1
        if prim.GetName() == "SimBuffer":
            buffers += 1
        state = prim.GetAttribute("twin:sim:state")
        if state and state.GetNumTimeSamples():
            state_at_end[prim.GetName()] = str(state.Get(end))
    completed = scope.GetAttribute("twin:sim:completed")
    sim = {
        "startTimeCode": stage.GetStartTimeCode(),
        "endTimeCode": end,
        "timeCodesPerSecond": stage.GetTimeCodesPerSecond(),
        "animatedBodies": animated,
        "bufferStacks": buffers,
        "completedAtEnd": completed.Get(end),
        "completedSamples": completed.GetNumTimeSamples(),
        "bottleneck": scope.GetAttribute("twin:sim:bottleneck").Get(),
        "stateAtEnd": state_at_end,
    }
# Machines whose position changes when the layout variant is switched, so a
# variant that composes but is overridden by a stronger opinion shows up as 0.
moved = 0
if vset and len(vset.GetVariantNames()) > 1:
    names = vset.GetVariantNames()
    selected = vset.GetVariantSelection()
    at = {}
    for v in (names[0], names[-1]):
        vset.SetVariantSelection(v)
        at[v] = {c.GetName(): c.GetAttribute("xformOp:translate").Get() for c in machines.GetChildren()}
    vset.SetVariantSelection(selected)
    moved = sum(1 for k, a in at[names[0]].items() if a is not None and at[names[-1]].get(k) is not None and a != at[names[-1]][k])
report = {
    "variantMoves": moved,
    "simulation": sim,
    "errors": len(errors),
    "warnings": len(warnings),
    "variants": vset.GetVariantNames() if vset else [],
    "selected": vset.GetVariantSelection() if vset else None,
    "prims": len(list(stage.Traverse())),
    "details": errors[:10],
}
print(json.dumps(report))
sys.exit(1 if errors or not vset else 0)
