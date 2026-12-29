from __future__ import annotations

import pytest

from photo_to_part.params import (
    find_parameters,
    parse_assignments,
    parse_known,
    safe_name,
    set_parameters,
)

PROGRAM = """\
HOLE_CLEARANCE = 0.25  # PLA
hole_d = 8.0  # measured: given
offset = -2.5  # derived: left of centre
count = 4
label = "x"
size = hole_d * 2

def helper():
    inner = 3.0
    return inner
"""


def test_finds_top_level_numbers_with_comments() -> None:
    params = find_parameters(PROGRAM)
    assert [(p.name, p.value) for p in params] == [
        ("HOLE_CLEARANCE", 0.25), ("hole_d", 8.0), ("offset", -2.5), ("count", 4.0),
    ]  # fmt: skip
    assert params[1].comment == "measured: given"


def test_set_keeps_everything_else() -> None:
    changed = set_parameters(PROGRAM, {"hole_d": 8.4, "offset": 1})
    assert "hole_d = 8.4  # measured: given\n" in changed
    assert "offset = 1.0  # derived: left of centre\n" in changed
    assert changed.replace("8.4", "8.0").replace("offset = 1.0", "offset = -2.5") == PROGRAM


def test_set_refuses_unknown_names() -> None:
    with pytest.raises(KeyError, match="no parameter named size"):
        set_parameters(PROGRAM, {"size": 3})  # an expression, not a parameter
    with pytest.raises(KeyError, match="inner"):
        set_parameters(PROGRAM, {"inner": 3})  # not top level


def test_parse_assignments() -> None:
    assert parse_assignments(["hole_d=8.4", " wall = 2 "]) == {"hole_d": 8.4, "wall": 2.0}
    for bad in ("hole_d", "hole_d=wide", "1x=2", "a.b=3"):
        with pytest.raises(ValueError):
            parse_assignments([bad])


@pytest.mark.parametrize(
    ("text", "what", "mm"),
    [
        ("hole diameter = 8 mm", "hole diameter", 8.0),
        ("width: 1.5 in", "width", 38.1),
        ("Outer Diameter = 2.2cm", "Outer Diameter", 22.0),
        ('spacing = 1"', "spacing", 25.4),
    ],
)
def test_parse_known(text: str, what: str, mm: float) -> None:
    known = parse_known(text)
    assert known.what == what
    assert known.value_mm == pytest.approx(mm)


@pytest.mark.parametrize(
    "text", ["8 mm", "hole = 8", "hole = eight mm", "hole = 0.01 mm", "x = 5 km"]
)
def test_parse_known_refuses_unclear_input(text: str) -> None:
    with pytest.raises(ValueError):
        parse_known(text)


@pytest.mark.parametrize(
    ("text", "slug"),
    [
        ("Shelf Bracket", "shelf-bracket"),
        ("../../etc/passwd", "etc-passwd"),
        ("..", "part"),
        ("C:\\Windows\\x", "c-windows-x"),
        ("a" * 80, "a" * 48),
        ("M8 nut (ISO 4032)", "m8-nut-iso-4032"),
    ],
)
def test_safe_name(text: str, slug: str) -> None:
    assert safe_name(text) == slug


def test_set_keeps_whole_counts_as_ints() -> None:
    # range(hole_count) fails on a float, so a parameter that was an int stays one.
    source = "hole_count = 3  # assumed\nhole_d = 5.0\nresult = 1\n"
    changed = set_parameters(source, {"hole_count": 4.0, "hole_d": 6.0})
    assert "hole_count = 4  # assumed" in changed
    assert "hole_d = 6.0" in changed
    assert "hole_count = 2.5" in set_parameters(source, {"hole_count": 2.5})
