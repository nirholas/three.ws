"""The spin is rendered by several processes: they must draw the same frame for the same angle."""

import numpy as np
import pytest

from forge_bot.render import turntable
from tests.conftest import colored_glb

pytestmark = pytest.mark.render


def test_every_renderer_draws_the_same_frame():
    """The contact shadow was six transparent discs with one center. pyrender orders transparent meshes by
    distance, they tied, and each process broke the tie its own way: the stand's brightness jumped at every
    chunk boundary and where the loop closes (raw wrap step 1.21x its neighbors; the eval failed two rows)."""
    glb = colored_glb()
    angle = [float(np.radians(28.0))]
    frames = {turntable._render_chunk(glb, 120, 214, angle)[0] for _ in range(6)}
    assert len(frames) == 1


def test_the_stand_shadow_has_no_steps():
    shadow = turntable._shadow(1.0)
    alpha = np.asarray(shadow.color_0)[:, 3].reshape(-1, 96)[:, 0]  # along one spoke, center to rim
    assert alpha[0] > 0.3 and alpha[-1] == 0.0
    assert np.all(np.diff(alpha) <= 0) and np.abs(np.diff(alpha)).max() < 0.03
