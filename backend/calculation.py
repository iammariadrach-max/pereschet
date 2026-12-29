"""One RUB transfer with a fee charged on top. All amounts are in kopecks."""

MAX_MONEY = 9_000_000_000_000
BASIS_POINTS = 10_000  # 100%


def _integer(value: object, lower: int, upper: int) -> int:
    # bool is an int subclass. JSON booleans must not count as amounts.
    if type(value) is not int or not lower <= value <= upper:
        raise ValueError("invalid_integer")
    return value


def _commission(amount: int, rule: dict) -> int:
    if type(rule) is not dict or rule.keys() != {"kind", "value"}:
        raise ValueError("invalid_fee")
    kind = rule["kind"]
    if kind == "none":
        return _integer(rule["value"], 0, 0)
    if kind == "fixed":
        return _integer(rule["value"], 0, MAX_MONEY)
    if kind == "percent":
        rate = _integer(rule["value"], 0, BASIS_POINTS)
        # Round once, including exact half-kopeck ties, without floats.
        return (amount * rate + BASIS_POINTS // 2) // BASIS_POINTS
    raise ValueError("invalid_fee_kind")


def preview(payload: dict) -> dict:
    """Preflight a transfer without contacting the database or writing any data."""
    if type(payload) is not dict or payload.keys() != {"amount", "balance", "fee"}:
        raise ValueError("invalid_payload")

    amount = _integer(payload["amount"], 1, MAX_MONEY)
    balance = payload["balance"]
    if balance is not None:
        balance = _integer(balance, 0, MAX_MONEY)
    fee = _commission(amount, payload["fee"])
    debit = amount + fee

    remaining = shortfall = None
    status = "unknown"
    if balance is not None:
        remaining = balance - debit
        shortfall = max(0, -remaining)
        status = "insufficient" if shortfall else "ok"

    return {
        "amount": amount,
        "fee": fee,
        "debit": debit,
        "remaining": remaining,
        "shortfall": shortfall,
        "status": status,
    }
