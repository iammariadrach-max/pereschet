import json
from pathlib import Path
from unittest import TestCase

from calculation import preview

CASES = json.loads(Path(__file__).with_name("calculation_cases.json").read_text(encoding="utf-8"))


class CalculationTests(TestCase):
    def test_reference_transfers(self):
        for case in CASES["valid"]:
            with self.subTest(case=case["name"]):
                result = preview(case["input"])
                self.assertEqual(result, case["expected"])
                # Equality alone would also accept 1.0 or True in place of 1.
                for field, expected in case["expected"].items():
                    self.assertIs(type(result[field]), type(expected), field)

    def test_invalid_requests(self):
        for name, payload in CASES["invalid"].items():
            with self.subTest(case=name), self.assertRaises(ValueError):
                preview(payload)

    def test_whole_valued_floats_are_not_integers_in_python(self):
        with self.assertRaises(ValueError):
            preview({"amount": 1.0, "balance": None, "fee": {"kind": "none", "value": 0}})
