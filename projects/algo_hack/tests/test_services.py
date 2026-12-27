import math
import unittest

from backend.services.coingecko_service import inr_to_micro_algo, micro_algo_to_inr


class CoinConversionTests(unittest.TestCase):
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


if __name__ == "__main__":
    unittest.main()
