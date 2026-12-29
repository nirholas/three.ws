"""Keep the copies of the find-3d-assets skill the same as the skill pack.

``.agents/skills/find-3d-assets/SKILL.md`` is the one that gets edited. The
Cursor, Gemini, Grok, Hermes and Claude Code plugins each ship a byte-identical
copy, and ``.agents/skills/skills-pack.json`` repeats its description. This test
fails if any of them differs.

The @three-ws/assets CLI ships its own, shorter skill of the same name. It is not
a copy, but it and the CLI's README must give the same advice on characters.
"""

from __future__ import annotations

import json
import os
import re
import unittest
from pathlib import Path

_ROOT = Path(__file__).resolve().parent.parent
_PACK = _ROOT / ".agents" / "skills"
_SKILL = "find-3d-assets"
_SOURCE = _PACK / _SKILL / "SKILL.md"
_PLUGINS = [
    "apps/three-ws-cursor-plugin",
    "integrations/gemini/three-ws",
    "integrations/grok/three-ws",
    "integrations/hermes/three-ws",
    "marketplace/plugins/three-ws-3d",
]
_CLI = _ROOT / "packages" / "assets-cli"
_CLI_SKILL = _CLI / "plugins" / "three-ws-assets" / "skills" / _SKILL / "SKILL.md"


class SkillCopiesTest(unittest.TestCase):
    def test_plugin_copies_match_the_pack(self):
        source = _SOURCE.read_bytes()
        for plugin in _PLUGINS:
            copy = _ROOT / plugin / "skills" / _SKILL / "SKILL.md"
            with self.subTest(plugin=plugin):
                self.assertTrue(
                    copy.read_bytes() == source,
                    f"{copy} differs from the pack. Edit the pack, then: cp {_SOURCE} {copy}",
                )

    def test_index_description_matches_the_skill(self):
        text = _SOURCE.read_text(encoding="utf-8")
        description = re.search(r"^description: >-\n  (.+)$", text, re.M).group(1)
        index = json.loads((_PACK / "skills-pack.json").read_text(encoding="utf-8"))
        entry = next(s for s in index["skills"] if s["name"] == _SKILL)
        self.assertEqual(entry["description"], description)

    def test_character_files_are_not_handed_over(self):
        for path in (_SOURCE, _CLI_SKILL):
            with self.subTest(path=path):
                text = path.read_text(encoding="utf-8")
                self.assertIn("a downloaded file where the licence allows it", text)
        for path in (_SOURCE, _CLI_SKILL, _CLI / "README.md"):
            with self.subTest(path=path):
                text = path.read_text(encoding="utf-8")
                self.assertIn("Use `add` for props, not for Mixamo characters.", text)
                self.assertNotIn("add character:", text)

    def test_every_skill_with_this_name_is_checked(self):
        known = {_SOURCE, _CLI_SKILL}
        known.update(_ROOT / plugin / "skills" / _SKILL / "SKILL.md" for plugin in _PLUGINS)
        found = set()
        for folder, names, files in os.walk(_ROOT):
            names[:] = [n for n in names if n not in {".git", "node_modules", "dist"}]
            if Path(folder).name == _SKILL and "SKILL.md" in files:
                found.add(Path(folder) / "SKILL.md")
        self.assertEqual(found, known)


if __name__ == "__main__":
    unittest.main()
