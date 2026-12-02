#!/usr/bin/env python3
"""Open an IFC file in IfcOpenShell and check it against the IFC schema.

    python3 scripts/reality-validate-ifc.py file.ifc

Prints one JSON object: schema, entity counts, and every validation issue.
Exit code 0 when the file opens and validates clean, 1 otherwise. Used by the
reality-capture tests and by hand on files written by src/reality/ifc-writer.js.
"""
import json
import sys

import ifcopenshell
import ifcopenshell.validate


def main(path: str) -> int:
    f = ifcopenshell.open(path)
    logger = ifcopenshell.validate.json_logger()
    ifcopenshell.validate.validate(f, logger, express_rules=False)
    issues = [s["message"] if isinstance(s, dict) else str(s) for s in logger.statements]
    out = {
        "schema": f.schema,
        "walls": len(f.by_type("IfcWall")),
        "spaces": len(f.by_type("IfcSpace")),
        "storeys": len(f.by_type("IfcBuildingStorey")),
        "issues": issues[:50],
    }
    print(json.dumps(out))
    return 0 if not issues else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
