import math
import unittest

from build_dataset import profit_observation, series_statistics


class ProfitComparisonTests(unittest.TestCase):
    def test_fields_and_units_preserved(self):
        result = profit_observation({"PARENT_NETPROFIT": 150181000000, "DEDUCT_PARENT_NETPROFIT": 150007000000, "NOTICE_DATE": "2026-03-28 00:00:00"})
        self.assertEqual(result, {"profit": 150181000000, "deduct_profit": 150007000000, "profit_gap": 174000000, "profit_notice": "2026-03-28"})

    def test_zero_losses_and_negative_gap(self):
        result = profit_observation({"PARENT_NETPROFIT": -5, "DEDUCT_PARENT_NETPROFIT": 0})
        self.assertEqual(result["profit"], -5)
        self.assertEqual(result["deduct_profit"], 0)
        self.assertEqual(result["profit_gap"], -5)

    def test_missing_not_substituted(self):
        for value in [None, "12", math.nan, math.inf]:
            with self.subTest(value=value):
                result = profit_observation({"PARENT_NETPROFIT": 12, "DEDUCT_PARENT_NETPROFIT": value})
                self.assertIsNone(result["deduct_profit"])
                self.assertIsNone(result["profit_gap"])
        result = profit_observation({"DEDUCT_PARENT_NETPROFIT": -12})
        self.assertIsNone(result["profit"])
        self.assertEqual(result["deduct_profit"], -12)
        self.assertIsNone(profit_observation({})["profit_gap"])

    def test_statistics_use_independent_samples(self):
        rows = [{"year": 2023, "profit": 3, "deduct_profit": None}, {"year": 2024, "profit": None, "deduct_profit": -1}, {"year": 2025, "profit": 7, "deduct_profit": 1}]
        self.assertEqual(series_statistics(rows, "profit")["mean"], 5)
        self.assertEqual(series_statistics(rows, "deduct_profit")["mean"], 0)
        self.assertEqual(series_statistics(rows, "deduct_profit")["std"], 1)
        self.assertIsNone(series_statistics(rows[:2], "deduct_profit")["std"])


if __name__ == "__main__":
    unittest.main()
