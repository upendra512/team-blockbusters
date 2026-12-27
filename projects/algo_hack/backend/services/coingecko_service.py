"""
CoinGecko Service — live ALGO/INR exchange rate.
Free API, no key required.
"""
import httpx
import math

COINGECKO_URL = (
    "https://api.coingecko.com/api/v3/simple/price"
    "?ids=algorand&vs_currencies=inr"
)

FALLBACK_ALGO_INR = 18.5  # fallback if API unavailable


def _validated_rate(payload) -> float:
    try:
        rate = float(payload["algorand"]["inr"])
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError("CoinGecko response is missing a numeric ALGO/INR rate") from exc
    if not math.isfinite(rate) or rate <= 0:
        raise ValueError("CoinGecko ALGO/INR rate must be positive and finite")
    return rate


async def get_algo_inr_rate() -> float:
    """Returns live ALGO price in INR."""
    try:
        async with httpx.AsyncClient(timeout=5) as client:
            resp = await client.get(COINGECKO_URL)
            data = resp.json()
            return _validated_rate(data)
    except Exception:
        return FALLBACK_ALGO_INR


def inr_to_micro_algo(inr_amount: float, algo_inr_rate: float) -> int:
    """Convert INR amount to microALGO using live rate."""
    if not all(math.isfinite(value) for value in (inr_amount, algo_inr_rate)):
        raise ValueError("INR amount and ALGO rate must be finite")
    if inr_amount < 0 or algo_inr_rate <= 0:
        raise ValueError("INR amount must be nonnegative and ALGO rate must be positive")
    algo = inr_amount / algo_inr_rate
    return int(algo * 1_000_000)


def micro_algo_to_inr(micro_algo: int, algo_inr_rate: float) -> float:
    """Convert microALGO to INR using live rate."""
    if isinstance(micro_algo, bool) or not isinstance(micro_algo, int) or micro_algo < 0:
        raise ValueError("microALGO amount must be a nonnegative integer")
    if not math.isfinite(algo_inr_rate) or algo_inr_rate <= 0:
        raise ValueError("ALGO rate must be positive and finite")
    return (micro_algo / 1_000_000) * algo_inr_rate
