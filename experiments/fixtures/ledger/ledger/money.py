"""Money helpers. Amounts are floats for now (see docs/MIGRATION.md)."""


def parse_amount(text):
    return float(text.replace(",", ""))


def fmt(amount):
    return f"{amount:.2f}"
