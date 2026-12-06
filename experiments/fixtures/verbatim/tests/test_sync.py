import unittest

from ledger_sync.sync import batches, classify


class TestSync(unittest.TestCase):
    def test_batches(self):
        self.assertEqual([len(b) for b in batches(list(range(450)), 200)], [200, 200, 50])

    def test_classify(self):
        self.assertEqual(classify(Exception("database is locked")), "SQLITE_BUSY")
