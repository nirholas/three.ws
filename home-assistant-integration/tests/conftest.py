"""Shared fixtures: a real Home Assistant core from pytest-homeassistant-custom-component."""

from __future__ import annotations

import pytest


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations):
    """Let the test core load custom_components/three_ws."""
    yield
