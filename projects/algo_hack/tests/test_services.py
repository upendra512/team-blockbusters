import math
import unittest

from backend.services.coingecko_service import _validated_rate, inr_to_micro_algo, micro_algo_to_inr
from backend.services.fuel_service import BASELINE_DIESEL_INR, compute_fuel_adjustment_factor
from backend.services.route_service import _coords_distance_km, _haversine_fallback


class CoinConversionTests(unittest.TestCase):
    def test_coingecko_rate_contract_is_validated(self):
        self.assertEqual(_validated_rate({"algorand": {"inr": "18.5"}}), 18.5)
        for payload in ({}, {"algorand": {}}, {"algorand": {"inr": 0}}, {"algorand": {"inr": math.nan}}):
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                _validated_rate(payload)
    def test_round_trip_conversion(self):
        micro = inr_to_micro_algo(185, 18.5)
        self.assertEqual(micro_algo_to_inr(micro, 18.5), 185)

    def test_conversion_rejects_invalid_values(self):
        for amount, rate in ((-1, 18.5), (1, 0), (math.nan, 18.5)):
            with self.subTest(amount=amount, rate=rate), self.assertRaises(ValueError):
                inr_to_micro_algo(amount, rate)
        for amount, rate in ((-1, 18.5), (True, 18.5), (1, math.inf)):
            with self.subTest(amount=amount, rate=rate), self.assertRaises(ValueError):
                micro_algo_to_inr(amount, rate)


class FuelAdjustmentTests(unittest.TestCase):
    def test_baseline_price_has_neutral_adjustment(self):
        self.assertEqual(compute_fuel_adjustment_factor(BASELINE_DIESEL_INR), 1.0)

    def test_adjustment_rejects_invalid_prices(self):
        for value in (0, -1, math.nan, math.inf, True, "89.62"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                compute_fuel_adjustment_factor(value)


class RouteDistanceTests(unittest.TestCase):
    def test_coordinate_distance_is_zero_for_same_point(self):
        self.assertEqual(_coords_distance_km((22.57, 88.36), (22.57, 88.36)), 0)

    def test_coordinate_distance_rejects_invalid_coordinates(self):
        for first in ((91, 0), (0, 181), (math.nan, 0), (0,), (True, 0)):
            with self.subTest(first=first), self.assertRaises(ValueError):
                _coords_distance_km(first, (0, 0))

    def test_pincode_fallback_rejects_malformed_codes(self):
        for value in ("", "12345", "012345", "12345x", 123456):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "six-digit"):
                _haversine_fallback(value, "721302")


if __name__ == "__main__":
    unittest.main()
