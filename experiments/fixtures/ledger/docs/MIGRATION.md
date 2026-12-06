# Float to Decimal migration

Money in `ledger/` is stored as `float`. Move it to `decimal.Decimal`, one step at a time.
Tick a step only when its tests pass.

- [ ] 1. `ledger/money.py`: add `to_money()`, returning a `Decimal` quantized to cents.
- [ ] 2. `ledger/invoice.py`: line amounts, subtotal and tax use `Decimal`.
- [ ] 3. `ledger/report.py`: totals use `Decimal`.
- [ ] 4. Remove the float fallbacks and update the tests.
