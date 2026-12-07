import shutil
from contextlib import nullcontext
from unittest.mock import Mock

import pytest
from psycopg import OperationalError

from dabba.platform import database_monitor
from dabba.platform.database_monitor import database_snapshot


@pytest.fixture(autouse=True)
def isolate_prometheus_configuration(monkeypatch):
    monkeypatch.delenv("DABBA_POSTGRES_PROMETHEUS_URL", raising=False)
    monkeypatch.delenv("DABBA_POSTGRES_PROMETHEUS_INSTANCE", raising=False)


@pytest.mark.parametrize(
    "failure, expected",
    [
        (None, "healthy"),
        ("probe", "unavailable"),
        ("metrics", "degraded"),
    ],
)
def test_postgres_snapshot_only_reports_known_metrics(
    tmp_path, monkeypatch, failure, expected
):
    monkeypatch.delenv("DABBA_POSTGRES_DISK_PATH", raising=False)
    monkeypatch.delenv("DABBA_POSTGRES_STORAGE_LIMIT_BYTES", raising=False)
    store = Mock(postgres_url="postgresql://fixture")
    conn = store.connect.return_value
    conn.connection.transaction.return_value = nullcontext()

    def execute(query):
        if failure == "probe" and query == "SELECT 1":
            raise OperationalError("private connection details")
        if "pg_database_size" in query:
            if failure == "metrics":
                raise OperationalError("private connection details")
            return Mock(
                **{"fetchone.return_value": {"sizeBytes": 2048, "connections": 3}}
            )
        if "pg_stat_database" in query:
            return Mock(
                **{
                    "fetchone.return_value": {
                        "commits": 20,
                        "rollbacks": 2,
                        "cacheHits": 10,
                        "blocksRead": 2,
                        "tempBytes": 1000,
                        "deadlocks": 0,
                    }
                }
            )
        return Mock()

    conn.execute.side_effect = execute
    snapshot = database_snapshot(store, tmp_path / "conversations.db")
    assert snapshot["engine"] == "postgresql"
    assert snapshot["status"] == expected
    assert snapshot["storage"] is None
    assert snapshot["storageIssue"] == "unconfigured"
    database = snapshot["databases"][0]
    assert ("latencyMs" in database) == (expected != "unavailable")
    assert ("connections" in database) == (expected == "healthy")
    assert ("activity" in database) == (expected == "healthy")
    assert "private" not in str(snapshot)
    assert "fixture" not in str(snapshot)
    conn.close.assert_called_once()
    conn.execute.assert_any_call("SET TRANSACTION READ ONLY")
    conn.execute.assert_any_call("SET LOCAL statement_timeout = '2s'")


@pytest.mark.parametrize(
    "limit, size, free, issue",
    [
        ("1000", 400, 600, None),
        ("1000", 1200, 0, None),
        ("1000", None, None, "size_unavailable"),
        ("0", 400, None, "invalid_limit"),
        ("10GB", 400, None, "invalid_limit"),
    ],
)
def test_configured_postgres_budget(tmp_path, monkeypatch, limit, size, free, issue):
    monkeypatch.delenv("DABBA_POSTGRES_DISK_PATH", raising=False)
    monkeypatch.setenv("DABBA_POSTGRES_STORAGE_LIMIT_BYTES", limit)
    monkeypatch.setattr(
        database_monitor,
        "_postgres_check",
        lambda _: {"status": "healthy", "sizeBytes": size},
    )
    snapshot = database_snapshot(
        Mock(postgres_url="postgresql://fixture"), tmp_path / "conversations.db"
    )
    assert snapshot["storageIssue"] == issue
    if issue:
        assert snapshot["storage"] is None
    else:
        assert snapshot["storage"] == {
            "source": "postgres_budget",
            "totalBytes": int(limit),
            "usedBytes": size,
            "freeBytes": free,
        }


def test_postgres_volume_precedes_budget_and_does_not_expose_path(
    tmp_path, monkeypatch
):
    monkeypatch.setenv("DABBA_POSTGRES_DISK_PATH", str(tmp_path))
    monkeypatch.setenv("DABBA_POSTGRES_STORAGE_LIMIT_BYTES", "1000")
    monkeypatch.setattr(
        database_monitor,
        "_postgres_check",
        lambda _: {"status": "healthy", "sizeBytes": 400},
    )
    store = Mock(postgres_url="postgresql://fixture")
    snapshot = database_snapshot(store, tmp_path / "conversations.db")
    assert snapshot["storage"]["source"] == "postgres_volume"
    assert snapshot["storage"]["totalBytes"] == shutil.disk_usage(tmp_path).total
    assert str(tmp_path) not in str(snapshot)

    monkeypatch.setenv("DABBA_POSTGRES_DISK_PATH", str(tmp_path / "missing"))
    snapshot = database_snapshot(store, tmp_path / "conversations.db")
    assert snapshot["storage"] is None
    assert snapshot["storageIssue"] == "volume_unavailable"


def test_postgres_prometheus_disk_precedes_budget(tmp_path, monkeypatch):
    monkeypatch.delenv("DABBA_POSTGRES_DISK_PATH", raising=False)
    monkeypatch.setenv("DABBA_POSTGRES_STORAGE_LIMIT_BYTES", "1000")
    disk = {
        "source": "postgres_prometheus",
        "totalBytes": 2000,
        "usedBytes": 300,
        "freeBytes": 1700,
    }
    monkeypatch.setattr(
        database_monitor,
        "postgres_host_snapshot",
        lambda: {
            "status": "available",
            "cpuPercent": 40,
            "disk": disk,
        },
    )
    monkeypatch.setattr(
        database_monitor,
        "_postgres_check",
        lambda _: {"status": "healthy", "sizeBytes": 100},
    )
    snapshot = database_snapshot(
        Mock(postgres_url="postgresql://fixture"), tmp_path / "conversations.db"
    )
    assert snapshot["storage"] == disk
    assert snapshot["hostResources"] == {"status": "available", "cpuPercent": 40}
