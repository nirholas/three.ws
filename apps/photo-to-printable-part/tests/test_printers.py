"""The printer list behind --printer."""

from __future__ import annotations

import pytest

from photo_to_part.cli import make_parser, make_rebuild_parser
from photo_to_part.printers import PRINTERS, get_printer

ARGS = ["photo.jpg", "--known", "hole = 5 mm"]


def test_every_printer_has_a_plausible_bed() -> None:
    for key, printer in PRINTERS.items():
        assert key == key.lower() and " " not in key
        assert len(printer.bed_mm) == 3 and all(100 <= s <= 500 for s in printer.bed_mm), key


def test_a_printer_is_found_by_id_or_name() -> None:
    assert get_printer("bambu-a1") == get_printer("Bambu Lab A1")
    assert get_printer(" Prusa-MK4S ")[1].bed_mm == (250, 210, 220)
    with pytest.raises(ValueError, match="use --bed WxDxH"):
        get_printer("makerbot")


def test_printer_and_bed_exclude_each_other(capsys: pytest.CaptureFixture[str]) -> None:
    assert make_parser().parse_args([*ARGS, "--printer", "prusa-mini"]).printer == "prusa-mini"
    with pytest.raises(SystemExit):
        make_parser().parse_args([*ARGS, "--printer", "prusa-mini", "--bed", "180x180x180"])
    with pytest.raises(SystemExit):
        make_rebuild_parser().parse_args(["part.py", "--printer", "makerbot"])
    assert "no printer called 'makerbot'" in capsys.readouterr().err
