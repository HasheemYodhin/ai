"""Read-only health and storage checks for Dabba's database backends."""

import shutil
import sqlite3
from contextlib import closing
from pathlib import Path
from time import perf_counter

from dabba.platform.core import PlatformStore, utc_ms


def _latency(started: float) -> float:
    return round((perf_counter() - started) * 1000, 1)


def _file_size(path: Path) -> int | None:
    try:
        return path.stat().st_size
    except OSError:
        return None


def _sqlite_check(path: Path, label: str, table: str) -> dict:
    started = perf_counter()
    try:
        size = path.stat().st_size
    except FileNotFoundError:
        return {"label": label, "status": "not_initialized"}
    except OSError:
        return {"label": label, "status": "unavailable"}
    try:
        with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=1)) as conn:
            row = conn.execute(
                "SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?", (table,)
            ).fetchone()
            journal_mode = conn.execute("PRAGMA journal_mode").fetchone()[0]
    except (OSError, sqlite3.Error):
        return {"label": label, "status": "unavailable"}
    return {
        "label": label,
        "status": "healthy" if row else "not_initialized",
        "latencyMs": _latency(started),
        "sizeBytes": size,
        "walBytes": _file_size(path.with_name(path.name + "-wal")),
        "journalMode": journal_mode,
    }


def _postgres_check(store: PlatformStore) -> dict:
    from psycopg import Error
    from psycopg_pool import PoolTimeout

    started = perf_counter()
    check = {"label": "Dabba database", "status": "unavailable"}
    try:
        with closing(store.connect()) as conn:
            with conn.connection.transaction():
                conn.execute("SET TRANSACTION READ ONLY")
                conn.execute("SET LOCAL statement_timeout = '2s'")
                conn.execute("SELECT 1").fetchone()
                check.update(status="healthy", latencyMs=_latency(started))
                metrics = conn.execute(
                    """SELECT pg_database_size(current_database()) AS "sizeBytes",
                              COUNT(*) AS "connections"
                       FROM pg_stat_activity
                       WHERE datname=current_database() AND backend_type='client backend'"""
                ).fetchone()
                check.update(metrics)
    except (Error, PoolTimeout, OSError):
        if check["status"] == "healthy":
            check["status"] = "degraded"
    return check


def database_snapshot(store: PlatformStore, conversation_path: Path) -> dict:
    if store.postgres_url:
        database = _postgres_check(store)
        return {
            "engine": "postgresql", "status": database["status"],
            "checkedAt": utc_ms(), "databases": [database], "storage": None,
        }

    platform = _sqlite_check(store.path, "Platform", "users")
    conversations = _sqlite_check(conversation_path, "Conversations", "conversations")
    status = "healthy"
    if platform["status"] != "healthy":
        status = "unavailable"
    elif conversations["status"] == "unavailable":
        status = "degraded"
    try:
        disk = shutil.disk_usage(store.path.parent)
        storage = {"totalBytes": disk.total, "freeBytes": disk.free}
    except OSError:
        storage = None
    return {
        "engine": "sqlite", "status": status, "checkedAt": utc_ms(),
        "databases": [platform, conversations], "storage": storage,
    }
