"""Rough cost estimates (USD per 1M tokens) used for the AI Usage page.

Prices change often and differ per model — treat these as estimates. Edit the table below,
or set exact prices per model in the PRICES_OVERRIDE env var as JSON:
  PRICES_OVERRIDE='{"gpt-5.5": [1.25, 10.0]}'
Matching is by longest prefix of the model name.
"""

import json
import os

# (input, output) USD per 1M tokens, matched by model-name prefix.
_PRICES: dict[str, tuple[float, float]] = {
    # Anthropic
    "claude-opus": (15.0, 75.0),
    "claude-sonnet": (3.0, 15.0),
    "claude-haiku": (1.0, 5.0),
    "claude-fable": (3.0, 15.0),
    # OpenAI
    "gpt-5.5-mini": (0.25, 2.0),
    "gpt-5.5-nano": (0.05, 0.4),
    "gpt-5": (1.25, 10.0),
    "gpt-6": (2.0, 12.0),
    "gpt-4.1-mini": (0.4, 1.6),
    "gpt-4.1": (2.0, 8.0),
    "gpt-4o-mini": (0.15, 0.6),
    "o4-mini": (1.1, 4.4),
    # Google
    "gemini-3.1-pro": (2.0, 12.0),
    "gemini-3.1-flash-lite": (0.1, 0.4),
    "gemini-3": (0.3, 2.5),
    "gemini-2.5-pro": (1.25, 10.0),
    "gemini-2.5-flash-lite": (0.1, 0.4),
    "gemini-2.5-flash": (0.3, 2.5),
    "gemini": (0.3, 2.5),
}


def _load_overrides() -> dict[str, tuple[float, float]]:
    raw = os.environ.get("PRICES_OVERRIDE")
    if not raw:
        return {}
    try:
        return {k: (float(v[0]), float(v[1])) for k, v in json.loads(raw).items()}
    except (ValueError, TypeError, IndexError, KeyError):
        return {}


def estimate_cost(model: str, input_tokens: int, output_tokens: int) -> float:
    prices = {**_PRICES, **_load_overrides()}
    name = model.lower()
    match = max((p for p in prices if name.startswith(p)), key=len, default=None)
    if not match:
        return 0.0
    pin, pout = prices[match]
    return round((input_tokens * pin + output_tokens * pout) / 1_000_000, 6)
