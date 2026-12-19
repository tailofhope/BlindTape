"""Offline extension tests. Run python3 -m unittest discover -s tests -p 'test_extend_cases.py'."""

from contextlib import redirect_stderr, redirect_stdout
from collections import defaultdict
from copy import deepcopy
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from scripts import extend_cases as ext


def run(*args, error=False):
    log = io.StringIO()
    with redirect_stdout(log), redirect_stderr(log):
        try:
            ext.main(list(map(str, args)))
        except SystemExit as exc:
            if not error or exc.code != 2:
                raise AssertionError(log.getvalue()) from exc
        else:
            if error:
                raise AssertionError("Invalid extension command succeeded")
    return log.getvalue()


class ExtensionTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # A user may have installed an extended deck. Keep fixtures independent
        # of the live application and run every write against a temporary path.
        tmp = TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.base, _ = ext.source.build(ext.source.SNAPSHOT)
        path = Path(tmp.name) / "base.json"
        path.write_text(json.dumps(cls.base), encoding="utf-8")
        app = patch.object(ext.source, "OUT", path)
        app.start()
        cls.addClassCleanup(app.stop)
        cls.snapshot = ext.Snapshot()

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.first = Path(tmp.name) / "first.json"
        self.second = Path(tmp.name) / "second.json"

    def test_preview_and_incremental_export(self):
        original = ext.source.OUT.read_bytes()
        self.assertIn("仅预览", run("--board", "star", "--count", 12))
        run("--board", "star", "--count", 12, "--output", self.first)
        first = ext.read_json(self.first)
        self.assertEqual(first[:-12], self.base)
        self.assertTrue(all(c["board"] == "star" for c in first[-12:]))
        run("--input", self.first, "--board", "bse", "--count", 6, "--output", self.second)
        second = ext.read_json(self.second)
        self.assertEqual(second[:-6], first)
        self.assertTrue(all(c["board"] == "bse" and c["legacySymbol"] for c in second[-6:]))
        self.assertIn("校验通过", run("--input", self.first, "--verify", self.second))
        self.assertEqual(original, ext.source.OUT.read_bytes())
        self.assertEqual(first, ext.read_json(self.first))
        self.assertEqual(len({c["id"] for c in second}), len(second))
        self.assertEqual(len({c["bars"][59][0] for c in second}), len(second))
        self.assertEqual(len({(c["symbol"], bar[0]) for c in second for bar in c["bars"]}),
                         len(second) * 70)

    def test_filters_codes_and_repeatability(self):
        args = ("--symbol", "688981", "--symbol", "bj835185", "--board", "star",
                "--board", "bse", "--theme", "冲高回落", "--theme", "放量突破",
                "--seed", 42, "--count", 10)
        self.assertIn("仅选出 3 题", run(*args, "--output", self.first))
        run(*args, "--output", self.second)
        self.assertEqual(self.first.read_bytes(), self.second.read_bytes())
        extra = ext.read_json(self.first)[len(self.base):]
        # A late December cut now has its final validation bars in January.
        self.assertTrue(any(c["bars"][59][0] == "2025-12-23" and
                            c["bars"][-1][0].startswith("2026-") for c in extra))
        self.assertEqual({c["symbol"] for c in extra}, {"688981", "920185"})
        self.assertEqual({c["theme"] for c in extra}, {"冲高回落", "放量突破"})
        for case in extra:
            self.assertEqual(len(case["warmup"]), 59)
            self.assertEqual(len(case["warmupVolume"]), 5)
            self.assertEqual(len(case["bars"]), 70)
        self.assertEqual(ext.ticker_for("sh688981"), ext.ticker_for("688981"))
        self.assertEqual(ext.ticker_for("835185"), ext.ticker_for("920185"))

    def test_write_guards(self):
        self.first.write_text("unchanged", encoding="utf-8")
        run("--count", 1, "--output", self.first, error=True)
        self.assertEqual(self.first.read_text(), "unchanged")
        for args in [("--count", -1), ("--symbol", "unknown"), ("--board", "bse",
                     "--symbol", "688981"), ("--verify", self.first)]:
            run(*args, "--output", self.second, error=True)
            self.assertFalse(self.second.exists())

    def test_reject_corruption_and_reordering(self):
        run("--count", 2, "--output", self.first)
        deck = ext.read_json(self.first)
        for field in ("bars", "warmup", "warmupVolume"):
            broken = deepcopy(deck[-1])
            if field == "bars":
                broken[field][-1][4] += 1
            else:
                broken[field][0] += 1
            with self.assertRaises(ValueError):
                self.snapshot.validate(deck[:-1] + [broken], self.base)
        deck[0], deck[1] = deck[1], deck[0]
        self.second.write_text(json.dumps(deck), encoding="utf-8")
        self.assertIn("顺序", run("--verify", self.second, error=True))

    def test_duplicate_day_and_overlapping_windows(self):
        # Both candidates are genuine classified windows. Only the combination is invalid.
        by_day, by_symbol = {}, {}
        violations = set()
        for cut, item in self.snapshot.candidates((set(), defaultdict(set)), None, None, None):
            for kind, previous in [("day", by_day.get(cut)), ("symbol", by_symbol.get(item["symbol"]))]:
                if previous is not None and cut - previous[0] < 70:
                    with self.assertRaisesRegex(ValueError, "重复"):
                        self.snapshot.validate([previous[1], item], [])
                    violations.add(kind)
            by_day[cut] = by_symbol[item["symbol"]] = (cut, item)
            if len(violations) == 2:
                break
        self.assertEqual(violations, {"day", "symbol"})

    def test_outcomes_do_not_drive_selection(self):
        pool = list(self.snapshot.candidates(self.snapshot.validate(self.base, self.base),
                                             ["star"], None, None))
        prior = [item["id"] for item in ext.select(pool, 10, 3)]
        changed = deepcopy(pool)
        for _, item in changed:
            for bar in item["bars"][60:]:
                bar[4] *= 2
        self.assertEqual(prior, [item["id"] for item in ext.select(changed, 10, 3)])


if __name__ == "__main__":
    unittest.main()
