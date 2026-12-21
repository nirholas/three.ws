"""Parameters in part.py, the known measurement, and safe output names.

A parameter is any top-level assignment of a plain number, such as
``hole_d = 8.0  # measured: given``. ``rebuild --set hole_d=8.4`` changes that
number in place, keeping the comment and the rest of the file as they were, and
builds again without calling the model.
"""

from __future__ import annotations

import ast
import io
import re
import tokenize
from dataclasses import dataclass


@dataclass(frozen=True)
class Parameter:
    name: str
    value: float
    comment: str
    line: int


def _number(node: ast.expr) -> float | None:
    if (
        isinstance(node, ast.Constant)
        and isinstance(node.value, (int, float))
        and not isinstance(node.value, bool)
    ):
        return float(node.value)
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
        inner = _number(node.operand)
        return -inner if inner is not None else None
    return None


def _constant(node: ast.expr) -> object:
    """The literal behind a parameter's value, looking through a leading minus."""
    if isinstance(node, ast.UnaryOp):
        return _constant(node.operand)
    return node.value if isinstance(node, ast.Constant) else None


def _comments(source: str) -> dict[int, str]:
    out: dict[int, str] = {}
    try:
        for token in tokenize.generate_tokens(io.StringIO(source).readline):
            if token.type == tokenize.COMMENT:
                out[token.start[0]] = token.string.lstrip("#").strip()
    except (tokenize.TokenError, IndentationError):
        pass
    return out


def find_parameters(source: str) -> list[Parameter]:
    """Every top-level ``name = <number>`` in the program, in order."""
    tree = ast.parse(source)
    comments = _comments(source)
    found = []
    for stmt in tree.body:
        if (
            isinstance(stmt, ast.Assign)
            and len(stmt.targets) == 1
            and isinstance(stmt.targets[0], ast.Name)
        ):
            value = _number(stmt.value)
            if value is not None:
                found.append(
                    Parameter(stmt.targets[0].id, value, comments.get(stmt.lineno, ""), stmt.lineno)
                )
    return found


def format_number(value: float) -> str:
    text = f"{value:.4f}".rstrip("0")
    return text + "0" if text.endswith(".") else text


def set_parameters(source: str, changes: dict[str, float]) -> str:
    """Return ``source`` with each named parameter's number replaced."""
    tree = ast.parse(source)
    lines = source.splitlines(keepends=True)
    targets: dict[str, ast.expr] = {}
    for stmt in tree.body:
        if (
            isinstance(stmt, ast.Assign)
            and len(stmt.targets) == 1
            and isinstance(stmt.targets[0], ast.Name)
            and _number(stmt.value) is not None
        ):
            targets[stmt.targets[0].id] = stmt.value
    unknown = sorted(set(changes) - set(targets))
    if unknown:
        known = ", ".join(sorted(targets)) or "none"
        raise KeyError(f"no parameter named {', '.join(unknown)}; parameters are: {known}")
    # Replace from the bottom up so earlier offsets stay valid.
    for name in sorted(
        changes, key=lambda n: (targets[n].lineno, targets[n].col_offset), reverse=True
    ):
        node = targets[name]
        value = changes[name]
        was_int = isinstance(_constant(node), int)
        # A count, such as a number of holes, stays an int.
        text = str(int(value)) if was_int and float(value).is_integer() else format_number(value)
        assert node.end_lineno == node.lineno and node.end_col_offset is not None
        row = node.lineno - 1
        line = lines[row]
        # col offsets are in UTF-8 bytes; parameters lines are ASCII up to the value.
        encoded = line.encode("utf-8")
        new = encoded[: node.col_offset] + text.encode() + encoded[node.end_col_offset :]
        lines[row] = new.decode("utf-8")
    return "".join(lines)


def set_comments(source: str, comments: dict[str, str]) -> str:
    """Return ``source`` with the comment after each named parameter's number replaced."""
    lines = source.splitlines(keepends=True)
    for p in find_parameters(source):
        if p.name in comments:
            code = lines[p.line - 1].rstrip("\n")
            if p.comment and "#" in code:
                code = code[: code.index("#")]
            note = " ".join(comments[p.name].split())
            lines[p.line - 1] = f"{code.rstrip()}  # {note}\n"
    return "".join(lines)


def parse_assignments(items: list[str]) -> dict[str, float]:
    """Parse ``--set name=value`` arguments."""
    out = {}
    for item in items:
        name, sep, value = item.partition("=")
        name = name.strip()
        if not sep or not re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", name):
            raise ValueError(f"--set expects name=value, got {item!r}")
        try:
            out[name] = float(value)
        except ValueError as error:
            raise ValueError(f"--set {name}: {value!r} is not a number") from error
    return out


# --- the known measurement --------------------------------------------------------------------

_UNITS = {"mm": 1.0, "cm": 10.0, "m": 1000.0, "in": 25.4, "inch": 25.4, "inches": 25.4, '"': 25.4}
_KNOWN = re.compile(
    r"^\s*(?P<what>[^=:]{2,80}?)\s*[=:]\s*(?P<value>\d+(?:\.\d+)?)\s*(?P<unit>mm|cm|m|in|inch|inches|\")\s*$",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class Known:
    what: str
    value_mm: float
    text: str  # as the person wrote it

    def describe(self) -> str:
        return f"{self.what} = {format_number(self.value_mm)} mm"


def parse_known(text: str) -> Known:
    """Parse ``"hole diameter = 8 mm"`` or ``"width: 1.5 in"``."""
    match = _KNOWN.match(text)
    if not match:
        raise ValueError(
            f"could not read {text!r}. Write it as 'what = number unit', for example "
            "'hole diameter = 8 mm' or 'overall width = 1.5 in'."
        )
    value = float(match["value"]) * _UNITS[match["unit"].lower()]
    if not 0.1 <= value <= 2000:
        raise ValueError(f"{text!r} is {value} mm; give a size between 0.1 mm and 2 m")
    return Known(match["what"].strip(), value, text.strip())


# --- output names -----------------------------------------------------------------------------


def safe_name(text: str, fallback: str = "part") -> str:
    """A folder name made only of a-z, 0-9 and single hyphens, at most 48 characters.

    Anything else, including path separators and dots, becomes a hyphen, so the
    name can never point outside the output folder.
    """
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:48].strip("-")
    return slug or fallback
