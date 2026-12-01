import math
import unittest

from build_dataset import series_statistics


class SeriesStatisticsTests(unittest.TestCase):
    def summarize(self, values):
        return series_statistics([{"year": 2006 + index, "yield": value} for index, value in enumerate(values)], "yield")

    def test_population_deviation(self):
        result = self.summarize([1, 2, 3])
        self.assertEqual(result["mean"], 2)
        self.assertAlmostEqual(result["std"], math.sqrt(2 / 3))
        self.assertAlmostEqual(result["lower"], 2 - math.sqrt(2 / 3))
        self.assertEqual(result["count"], 3)

    def test_missing_values_are_not_zero(self):
        result = self.summarize([None, 2, float("nan"), float("inf"), 4])
        self.assertEqual(result, {"count": 2, "first_year": 2007, "last_year": 2010, "mean": 3, "std": 1, "lower": 2, "upper": 4})

    def test_one_year_has_no_deviation(self):
        result = self.summarize([5])
        self.assertEqual(result["mean"], 5)
        self.assertIsNone(result["std"])
        self.assertIsNone(result["lower"])
        self.assertIsNone(result["upper"])

    def test_empty_and_all_missing(self):
        for values in [[], [None, None]]:
            result = self.summarize(values)
            self.assertEqual(result["count"], 0)
            self.assertTrue(all(value is None for key, value in result.items() if key != "count"))

    def test_constant_series(self):
        result = self.summarize([3, 3, 3])
        self.assertEqual(result["std"], 0)
        self.assertEqual(result["lower"], result["upper"])

    def test_negative_bounds_and_losses_remain(self):
        result = self.summarize([0, 0, 12])
        self.assertLess(result["lower"], 0)
        losses = self.summarize([-5, -1, 3])
        self.assertEqual(losses["mean"], -1)
        self.assertLess(losses["lower"], -1)


if __name__ == "__main__":
    unittest.main()
