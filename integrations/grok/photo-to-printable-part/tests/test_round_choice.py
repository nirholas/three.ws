"""Printability is checked every round: failures become mismatches, and printable rounds win."""

from __future__ import annotations

import trimesh

from photo_to_part.materials import DEFAULT_BED_MM, get_material
from photo_to_part.pipeline import RoundRecord, _add_printability, best_round
from photo_to_part.printability import analyze
from photo_to_part.spec import Review


def _thin_sheet() -> trimesh.Trimesh:
    # 0.4 mm thick: under the 0.8 mm FDM minimum, so the wall check fails.
    sheet: trimesh.Trimesh = trimesh.creation.box(extents=(30.0, 30.0, 0.4))
    sheet.apply_translation((0, 0, 0.2))
    return sheet


def _cube() -> trimesh.Trimesh:
    cube: trimesh.Trimesh = trimesh.creation.box(extents=(10.0, 10.0, 10.0))
    cube.apply_translation((0, 0, 5))
    return cube


def test_a_failed_check_becomes_a_high_mismatch_for_the_revise_step() -> None:
    pla = get_material("PLA")
    record = RoundRecord(1, built=True, high=0)
    check = analyze(_thin_sheet(), pla, DEFAULT_BED_MM, [])
    assert not check.printable
    review = _add_printability(Review(summary="matches", mismatches=[]), check, pla, record)
    assert record.printable is False and record.high == len(review.mismatches) >= 1
    first = review.mismatches[0]
    assert first.severity == "high" and first.feature == "printability"
    assert first.parameter == "" and first.suggested_value_mm is None  # the code must change
    assert "0.8 mm" in first.description and "PLA" in first.description
    assert record.review is not None
    recorded = record.review["mismatches"]
    assert isinstance(recorded, list) and len(recorded) == record.high


def test_a_printable_round_adds_nothing() -> None:
    pla = get_material("PLA")
    record = RoundRecord(1, built=True)
    review = Review(summary="matches", mismatches=[])
    assert (
        _add_printability(review, analyze(_cube(), pla, DEFAULT_BED_MM, []), pla, record) is review
    )
    assert record.printable is True and record.high == 0 and record.print_failures == []


def test_the_kept_round_is_printable_first() -> None:
    matches_but_thin = RoundRecord(2, built=True, high=0, medium=0, printable=False)
    printable_but_off = RoundRecord(1, built=True, high=1, medium=2, printable=True)
    assert best_round([printable_but_off, matches_but_thin]).number == 1
    later = RoundRecord(3, built=True, high=1, medium=2, printable=True)
    assert best_round([printable_but_off, later]).number == 3  # ties go to the latest
