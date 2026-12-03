"""MetaGPT's qianfan dependency must never open its pickle-backed disk cache.

    python3 -m unittest discover -s tests        (from examples/metagpt-3d-studio)

Standard library only and no network. MetaGPT imports Baidu's qianfan SDK on
every run, and qianfan caches through diskcache, which unpickles whatever is
in its cache directory (~/.qianfan_cache by default). That is
GHSA-w8v5-vhqr-4h9v / CVE-2025-69872, and diskcache has no patched release.
This team only talks to xAI, so a run turns qianfan's cache off before MetaGPT
is imported.
"""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import main  # noqa: E402


class QianfanCacheTest(unittest.TestCase):
    def _env_seen_by(self, flag: str) -> dict:
        seen: dict = {}

        def capture(*_args, **_kwargs) -> int:
            seen.update(os.environ)
            return main.EXIT_OK

        target = "check" if flag == "--check" else "run"
        with mock.patch.dict(os.environ, {}, clear=False), mock.patch.object(main, target, side_effect=capture):
            os.environ.pop("QIANFAN_DISABLE_CACHE", None)
            main.main([flag])
        return seen

    def test_a_team_run_disables_the_qianfan_disk_cache(self) -> None:
        self.assertEqual(self._env_seen_by("a brass desk lamp").get("QIANFAN_DISABLE_CACHE"), "True")

    def test_the_check_run_disables_the_qianfan_disk_cache(self) -> None:
        self.assertEqual(self._env_seen_by("--check").get("QIANFAN_DISABLE_CACHE"), "True")


if __name__ == "__main__":
    unittest.main()
