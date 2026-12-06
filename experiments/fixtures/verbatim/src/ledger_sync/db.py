"""Database access for the ledger sync."""

import sqlite3
from contextlib import contextmanager

DEFAULT_TIMEOUT_S = 5.0


def connect(path, timeout=DEFAULT_TIMEOUT_S):
    conn = sqlite3.connect(path, timeout=timeout, isolation_level="DEFERRED")
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


@contextmanager
def transaction(conn):
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def upsert_invoice(conn, invoice):
    conn.execute(
        "INSERT INTO invoices (number, settled_at, total_cents, currency) VALUES (?, ?, ?, ?) "
        "ON CONFLICT(number) DO UPDATE SET settled_at=excluded.settled_at, total_cents=excluded.total_cents",
        (invoice["number"], invoice["settled_at"], invoice["total_cents"], invoice["currency"]),
    )


def insert_lines(conn, number, lines):
    conn.executemany(
        "INSERT INTO invoice_lines (invoice_number, position, description, amount_cents) VALUES (?, ?, ?, ?)",
        [(number, i, line["description"], line["amount_cents"]) for i, line in enumerate(lines)],
    )


def commit_batch(conn, batch):
    for invoice in batch:
        upsert_invoice(conn, invoice)
        insert_lines(conn, invoice["number"], invoice["lines"])
    conn.commit()


def last_synced(conn):
    row = conn.execute("SELECT MAX(settled_at) FROM invoices").fetchone()
    return row[0] if row else None
