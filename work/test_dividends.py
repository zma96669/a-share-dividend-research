import unittest

from build_dataset import annual_cash_observation, dividend_profile, normalize_cash


class DividendProfileTests(unittest.TestCase):
    def records(self, values, first=2006):
        return [{"year": first + index, "cash_current": value} for index, value in enumerate(values)]

    def test_growth_and_decline_share_statistics_but_not_direction(self):
        growth = dividend_profile(self.records([0.2, 0.4, 0.6, 0.8, 1]))
        decline = dividend_profile(self.records([1, 0.8, 0.6, 0.4, 0.2]))
        self.assertAlmostEqual(growth["cv"], decline["cv"])
        self.assertEqual(growth["cut_count"], 0)
        self.assertEqual(decline["cut_count"], 4)
        self.assertGreater(growth["cagr_all"], 0)
        self.assertLess(decline["cagr_all"], 0)

    def test_cuts_maximum_and_trailing_streak(self):
        profile = dividend_profile(self.records([1, 0.5, 0.6, 0.3, 0.3, 0.4]))
        self.assertEqual(profile["comparisons"], 5)
        self.assertEqual(profile["cut_count"], 2)
        self.assertAlmostEqual(profile["max_cut"], 50)
        self.assertEqual(profile["noncut_streak"], 3)
        self.assertEqual([row["direction"] for row in profile["changes"]], ["减派", "增派", "减派", "持平", "增派"])

    def test_single_year_does_not_mean_zero_cuts(self):
        profile = dividend_profile(self.records([0.5]))
        for key in ["cut_count", "max_cut", "cv", "cagr_all", "cagr5", "cagr10"]:
            self.assertIsNone(profile[key])
        self.assertEqual(profile["noncut_streak"], 1)
        self.assertEqual(profile["comparisons"], 0)

    def test_constant_series(self):
        profile = dividend_profile(self.records([0.5] * 20))
        self.assertEqual(profile["cut_count"], 0)
        self.assertEqual(profile["max_cut"], 0)
        self.assertEqual(profile["cv"], 0)
        self.assertEqual(profile["noncut_streak"], 20)
        self.assertEqual(profile["cagr5"], 0)
        self.assertEqual(profile["cagr10"], 0)

    def test_five_year_cagr_requires_six_years(self):
        insufficient = dividend_profile(self.records([1] * 5, 2021))
        sufficient = dividend_profile(self.records([1.1 ** index for index in range(6)], 2020))
        self.assertIsNone(insufficient["cagr5"])
        self.assertAlmostEqual(sufficient["cagr5"], 10)
        self.assertIsNone(sufficient["cagr10"])

    def test_ten_year_cagr_requires_eleven_years(self):
        profile = dividend_profile(self.records([1.05 ** index for index in range(11)], 2015))
        self.assertAlmostEqual(profile["cagr10"], 5)
        self.assertAlmostEqual(profile["cagr5"], 5)

    def test_missing_value_or_gap_disables_comparisons(self):
        gap = [{"year": 2020, "cash_current": 1}, {"year": 2022, "cash_current": 2}]
        for records in [self.records([1, None, 2]), gap, []]:
            profile = dividend_profile(records)
            self.assertFalse(profile["available"])
            self.assertIsNone(profile["cut_count"])
            self.assertIsNone(profile["cagr_all"])
            self.assertIsNone(profile["cv"])
            self.assertEqual(profile["changes"], [])

    def test_zero_base_not_divided_and_zero_mean_has_no_cv(self):
        profile = dividend_profile(self.records([0, 0]))
        self.assertIsNone(profile["cagr_all"])
        self.assertIsNone(profile["cv"])
        self.assertEqual(profile["cut_count"], 0)
        growth = dividend_profile(self.records([0, 1]))
        self.assertIsNone(growth["changes"][0]["yoy"])

    def test_rounding_tolerance(self):
        profile = dividend_profile(self.records([1, 0.9999998, 1.0000001]))
        self.assertEqual(profile["cut_count"], 0)
        self.assertEqual([row["yoy"] for row in profile["changes"]], [0, 0])

    def test_share_transfer_does_not_create_false_cut(self):
        splits = [("2020-06-01", 2)]
        before = normalize_cash(1, "2019-06-01", "2026-11-30", splits)
        after = normalize_cash(0.5, "2021-06-01", "2026-11-30", splits)
        self.assertEqual(before, after)
        profile = dividend_profile(self.records([before, after]))
        self.assertEqual(profile["cut_count"], 0)
        self.assertEqual(profile["changes"][0]["direction"], "持平")

    def test_relative_volatility_independent_of_currency_scale(self):
        first = dividend_profile(self.records([0.2, 0.4, 0.3]))
        second = dividend_profile(self.records([2, 4, 3]))
        self.assertAlmostEqual(first["cv"], second["cv"])
        self.assertAlmostEqual(first["cagr_all"], second["cagr_all"])

    def test_observed_cash_does_not_require_ranking_eligibility(self):
        events = [{"cash10": 0.6, "ex": "2007-05-08"}]
        self.assertAlmostEqual(annual_cash_observation(events, [("2007-05-08", 1.4)]), 0.06 / 1.4)
        self.assertIsNone(annual_cash_observation([], []))
        self.assertIsNone(annual_cash_observation(events, [], conflicts=True))
        self.assertEqual(annual_cash_observation([], [], confirmed_zero=True), 0)
        with self.assertRaises(ValueError):
            annual_cash_observation(events, [], confirmed_zero=True)

    def test_recent_growth_survives_unrelated_early_gap(self):
        records = self.records([None] + [1.1 ** index for index in range(19)])
        profile = dividend_profile(records)
        self.assertFalse(profile["available"])
        self.assertEqual(profile["count"], 19)
        self.assertEqual(profile["comparisons"], 18)
        self.assertIsNone(profile["cut_count"])
        self.assertIsNone(profile["cagr_all"])
        self.assertAlmostEqual(profile["cagr5"], 10)
        self.assertAlmostEqual(profile["cagr10"], 10)

    def test_growth_does_not_cross_missing_year(self):
        profile = dividend_profile(self.records([1, 2, 3, None, 5, 6], 2020))
        self.assertIsNone(profile["cagr5"])
        self.assertEqual(profile["comparisons"], 3)

    def test_confirmed_zero_is_a_real_cut_not_a_gap(self):
        profile = dividend_profile(self.records([1, 0, 0.5]))
        self.assertTrue(profile["available"])
        self.assertEqual(profile["cut_count"], 1)
        self.assertEqual(profile["max_cut"], 100)
        self.assertIsNone(profile["changes"][1]["yoy"])


if __name__ == "__main__":
    unittest.main()
