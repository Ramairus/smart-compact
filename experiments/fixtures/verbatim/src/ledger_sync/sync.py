"""Copies settled invoices from the billing API into the ledger database."""

from . import db
from .retry import RetryPolicy

BATCH_SIZE = 200


def classify(error):
    text = str(error)
    if "database is locked" in text:
        return "SQLITE_BUSY"
    if "locked" in text:
        return "SQLITE_LOCKED"
    return "OTHER"


def batches(items, size=BATCH_SIZE):
    for i in range(0, len(items), size):
        yield items[i:i + size]


def run(api, conn, policy: RetryPolicy, dry_run=False):
    since = db.last_synced(conn)
    invoices = api.settled_since(since)
    for batch in batches(invoices):
        policy.run(lambda: db.commit_batch(conn, batch), classify)
    if dry_run:
        conn.rollback()
    return len(invoices)
