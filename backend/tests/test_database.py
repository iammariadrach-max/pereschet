from unittest import TestCase
from unittest.mock import MagicMock

from database import check_database


class DatabaseProbeTests(TestCase):
    def setUp(self):
        self.connect = MagicMock()
        self.db = self.connect.return_value.__enter__.return_value

    def test_runs_probe_and_closes_connection(self):
        self.db.execute.return_value.fetchone.return_value = (1,)
        self.assertTrue(check_database(self.connect, ConnectionError))
        self.db.execute.assert_called_once_with("SELECT 1")
        self.connect.return_value.__exit__.assert_called_once()

    def test_unexpected_row_is_not_ready(self):
        self.db.execute.return_value.fetchone.return_value = None
        self.assertFalse(check_database(self.connect, ConnectionError))

    def test_connection_refused(self):
        self.connect.side_effect = ConnectionError()
        self.assertFalse(check_database(self.connect, ConnectionError))

    def test_query_failure_closes_connection(self):
        self.db.execute.side_effect = ConnectionError()
        self.assertFalse(check_database(self.connect, ConnectionError))
        self.connect.return_value.__exit__.assert_called_once()
