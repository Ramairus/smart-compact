# ledger-sync

Nightly job that copies settled invoices from the billing API into the ledger database.

- `src/ledger_sync/`: the sync itself (`sync.py`), database access (`db.py`), retry policy (`retry.py`).
- `tools/`: operator scripts: `sync.py` (run a sync, `--dry-run` to roll back at the end), `bench.py` (timings),
  `show_config.py` (print a config section).
- `tests/`: unit tests.

The job has been failing intermittently since 2026-11-28.
