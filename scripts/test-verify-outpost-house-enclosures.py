# /// script
# requires-python = ">=3.11"
# dependencies = ["shapely>=2.1,<3"]
# ///
"""The enclosure oracle's --plan interface on one real planned long house. Needs Bun; run with
`uv run scripts/test-verify-outpost-house-enclosures.py`."""

import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
ORACLE = ROOT / "scripts/verify-outpost-house-enclosures.py"
# The long house is 10 x 6 m, eaves to the front; its front elevation (window, half wall, window) puts the door bay 5 m from the left.
CASE = ["--length", "10", "--span", "6", "--roofline", "eaves-front", "--door-slot", "5", "--entry", "recessed", "--attachment", "none"]
REQUEST = {"variant": "long-house", "set": {"entryProfile": "recessed", "flooring": "planks", "attachment": "none"}, "seeds": {"layout": 7}}


class PlanFile(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        planned = subprocess.run(["bun", "scripts/build-outpost-house.ts", "plan"], cwd=ROOT, input=json.dumps({"requests": [REQUEST]}),
                                 text=True, stdout=subprocess.PIPE, check=True)
        cls.wrapped = json.loads(planned.stdout)["plans"][0]
        cls.scratch = tempfile.TemporaryDirectory()

    @classmethod
    def tearDownClass(cls):
        cls.scratch.cleanup()

    def oracle(self, document, *case):
        path = Path(self.scratch.name) / f"{self.id()}.json"
        path.write_text(json.dumps(document))
        result = subprocess.run([sys.executable, ORACLE, "--plan", path, *(case or CASE)], text=True, capture_output=True)
        return result.returncode, json.loads(result.stdout) if result.stdout else None, result.stderr

    def assertRejected(self, document, reason, *case):
        code, verdict, _ = self.oracle(document, *case)
        self.assertEqual(code, 1)
        self.assertEqual(verdict["verdict"], "rejected")
        self.assertIn(reason, verdict["reason"])

    def test_the_planned_house_passes_wrapped_or_bare(self):
        for document in (self.wrapped, self.wrapped["plan"]):
            code, verdict, _ = self.oracle(document)
            self.assertEqual((code, verdict["verdict"], verdict["enclosedArea"]), (0, "pass", 58))
            self.assertEqual(verdict["case"], {"length": 10, "span": 6, "gable_front": False, "slot": 5, "entry": "recessed", "porch": False})
            self.assertTrue(verdict["shapely"] and verdict["geos"])

    def test_the_requested_case_is_checked_not_inferred(self):
        moved = [*CASE]
        moved[moved.index("--door-slot") + 1] = "3"
        self.assertRejected(self.wrapped, "expected side of the threshold", *moved)

    def test_a_missing_wall_is_rejected(self):
        broken = copy.deepcopy(self.wrapped)
        items = broken["plan"]["items"]
        items.pop(next(index for index, item in enumerate(items) if item["key"] == "outpost.kit.wall"))
        self.assertRejected(broken, "0 closed rooms, expected one")

    def test_the_case_options_are_required(self):
        result = subprocess.run([sys.executable, ORACLE, "--plan", "plan.json", "--length", "10"], text=True, capture_output=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("--plan needs --span, --roofline, --door-slot, --entry, --attachment", result.stderr)


if __name__ == "__main__":
    unittest.main()
