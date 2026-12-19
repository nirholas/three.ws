"""Nothing the model's code can name leads to a module through public attributes.

The AST layer refuses every attribute that starts with an underscore, so the
only way from a build123d name to ``os`` would be a chain of public
attributes. This walks those chains three levels deep from every name the
sandbox hands out and fails if any of them reaches a module or a builtin that
reads files or runs code.
"""

from __future__ import annotations

import builtins
import types

from photo_to_part.sandbox_child import _filtered_build123d, _filtered_math

DANGEROUS = {id(getattr(builtins, n)) for n in ("open", "exec", "eval", "compile", "__import__")}


def _public_attrs(value: object) -> list[tuple[str, object]]:
    out: list[tuple[str, object]] = []
    try:
        names = [n for n in dir(value) if not n.startswith("_")]
    except Exception:
        return out
    for name in names:
        try:
            out.append((name, getattr(value, name)))
        except Exception:
            continue
    return out


def test_no_module_or_dangerous_builtin_is_reachable() -> None:
    roots = {**vars(_filtered_build123d()), **vars(_filtered_math())}
    roots.pop("__all__", None)
    frontier = [(name, value) for name, value in roots.items()]
    seen: set[int] = set()
    problems = []
    for _depth in range(3):
        nxt: list[tuple[str, object]] = []
        for path, value in frontier:
            if id(value) in seen:
                continue
            seen.add(id(value))
            if isinstance(value, types.ModuleType):
                problems.append(f"{path} is the module {value.__name__}")
                continue
            if id(value) in DANGEROUS:
                problems.append(f"{path} is a dangerous builtin")
                continue
            if isinstance(value, (int, float, str, bytes, bool)) or value is None:
                continue
            nxt.extend((f"{path}.{n}", v) for n, v in _public_attrs(value))
        frontier = nxt
    assert not problems, problems[:20]
    assert len(seen) > 1000  # the walk really covered the namespace
