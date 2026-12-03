"""
Shared display formatters for backend services and exports.
"""
from typing import Any


def format_months_delayed(val: Any, zero_label: str = "On schedule") -> str:
    """
    Format a months-delayed float for human display:
      - <= 0 (or null/NaN) -> zero_label ("On schedule" by default)
      - < 1 month          -> rounded days at 30.4 days/month ("26 days", "1 day")
      - >= 1 month         -> 1 decimal ("3.0 months"), or "1 month" when rounded to 1.0
    """
    if val is None or val == "":
        return zero_label
    try:
        num = float(val)
    except (TypeError, ValueError):
        return str(val)
    if num != num:  # NaN check
        return zero_label
    if num <= 0.0:
        return zero_label
    if num < 1.0:
        days = int(round(num * 30.4))
        if days <= 0:
            return zero_label
        return "1 day" if days == 1 else f"{days} days"
    rounded_str = f"{num:.1f}"
    if rounded_str == "1.0":
        return "1 month"
    return f"{rounded_str} months"

