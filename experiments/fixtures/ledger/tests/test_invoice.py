import unittest
from decimal import Decimal

from ledger.invoice import Invoice, Line
from ledger.report import totals

INV_7731 = Invoice("INV-7731", [Line("Widget", "9.99"), Line("Service", "10.00")])
INV_7732 = Invoice("INV-7732", [Line("Support", "120.00", tax=24.0)])


class TestInvoice(unittest.TestCase):
    def test_inv_7731_subtotal(self):
        total = INV_7731.subtotal()
        self.assertEqual(total, Decimal("19.99"), f"[case INV-7731] expected Decimal('19.99') got {total!r}")

    def test_inv_7732_total(self):
        self.assertEqual(INV_7732.total(), 144.0)

    def test_report_rows(self):
        rows = totals([INV_7732])
        self.assertEqual(rows[-1], ("TOTAL", "144.00"))


if __name__ == "__main__":
    unittest.main()
