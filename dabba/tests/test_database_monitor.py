from contextlib import nullcontext
from unittest.mock import Mock

import pytest
from psycopg import OperationalError

from dabba.platform.database_monitor import database_snapshot


@pytest.mark.parametrize("failure, expected", [
    (None, "healthy"),
    ("probe", "unavailable"),
    ("metrics", "degraded"),
])
def test_postgres_snapshot_only_reports_known_metrics(tmp_path, failure, expected):
    store = Mock(postgres_url="postgresql://fixture")
    conn = store.connect.return_value
    conn.connection.transaction.return_value = nullcontext()

    def execute(query):
        if failure == "probe" and query == "SELECT 1":
            raise OperationalError("private connection details")
        if "pg_database_size" in query:
            if failure == "metrics":
                raise OperationalError("private connection details")
            return Mock(**{"fetchone.return_value": {"sizeBytes": 2048, "connections": 3}})
        return Mock()

    conn.execute.side_effect = execute
    snapshot = database_snapshot(store, tmp_path / "conversations.db")
    assert snapshot["engine"] == "postgresql"
    assert snapshot["status"] == expected
    assert snapshot["storage"] is None
    database = snapshot["databases"][0]
    assert ("latencyMs" in database) == (expected != "unavailable")
    assert ("connections" in database) == (expected == "healthy")
    assert "private" not in str(snapshot)
    assert "fixture" not in str(snapshot)
    conn.close.assert_called_once()
    conn.execute.assert_any_call("SET TRANSACTION READ ONLY")
    conn.execute.assert_any_call("SET LOCAL statement_timeout = '2s'")
