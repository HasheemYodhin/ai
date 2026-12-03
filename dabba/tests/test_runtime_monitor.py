from types import SimpleNamespace

from dabba.api import runtime_monitor


def test_runtime_monitor_aggregates_and_expires_minute_buckets(monkeypatch):
    elapsed = 0
    monkeypatch.setattr(
        runtime_monitor,
        "time",
        SimpleNamespace(
            monotonic=lambda: 100 + elapsed,
            time=lambda: 1_700_000_000,
            process_time=lambda: elapsed / 2,
        ),
    )
    monitor = runtime_monitor.RuntimeMonitor()
    assert monitor.snapshot()["averageResponseMs"] is None

    monitor.record(200, 30)
    monitor.record(403, 10)
    elapsed = 60
    monitor.record(503, 50)
    snapshot = monitor.snapshot()
    assert snapshot["uptimeSeconds"] == 60
    assert snapshot["requests"] == 3
    assert snapshot["serverErrors"] == 1
    assert snapshot["averageResponseMs"] == 30
    assert [bucket["requests"] for bucket in snapshot["traffic"]] == [2, 1]

    elapsed = 15 * 60
    assert monitor.snapshot()["requests"] == 1
    elapsed += 60
    snapshot = monitor.snapshot()
    assert snapshot["requests"] == 0
    assert len(snapshot["traffic"]) == 15
    assert snapshot["averageResponseMs"] is None


def test_backend_resources_include_live_rss_and_disk(tmp_path, monkeypatch):
    elapsed = 0
    monkeypatch.setattr(
        runtime_monitor,
        "time",
        SimpleNamespace(
            monotonic=lambda: 100 + elapsed,
            time=lambda: 1_700_000_000,
            process_time=lambda: elapsed / 2,
        ),
    )
    monitor = runtime_monitor.RuntimeMonitor()
    assert monitor.resources(tmp_path)["cpuPercent"] is None
    elapsed = 4
    resources = monitor.resources(tmp_path)
    assert resources["cpuPercent"] == 50
    assert resources["memoryBytes"] > 0
    assert resources["threads"] > 0
    assert resources["disk"]["totalBytes"] > 0
