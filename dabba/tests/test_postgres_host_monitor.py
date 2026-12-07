import httpx
import pytest

from dabba.platform import postgres_host_monitor


@pytest.mark.parametrize("failing", [False, True])
def test_postgres_host_monitor_queries_only_configured_target(monkeypatch, failing):
    monkeypatch.setenv("DABBA_POSTGRES_PROMETHEUS_URL", "https://metrics.example.test")
    monkeypatch.setenv("DABBA_POSTGRES_PROMETHEUS_INSTANCE", "pg-monitor:9100")
    monkeypatch.setenv("DABBA_POSTGRES_PROMETHEUS_MOUNTPOINT", "/pg-data")
    monkeypatch.setenv("DABBA_POSTGRES_PROMETHEUS_TOKEN", "test-bearer")
    values = {
        "cpuPercent": "42.4",
        "memoryTotalBytes": "2048",
        "memoryAvailableBytes": "512",
        "diskTotalBytes": "1000",
        "diskFreeBytes": "200",
        "diskUnallocatedBytes": "250",
    }

    def handle(request):
        assert request.url.path == "/api/v1/query"
        assert request.headers["authorization"] == "Bearer test-bearer"
        assert 'instance="pg-monitor:9100"' in request.url.params["query"]
        assert 'mountpoint="/pg-data"' in request.url.params["query"]
        if failing:
            return httpx.Response(503)
        return httpx.Response(
            200,
            json={
                "status": "success",
                "data": {
                    "resultType": "vector",
                    "result": [
                        {"metric": {"dabba_metric": key}, "value": [123, val]}
                        for key, val in values.items()
                    ],
                },
            },
        )

    client = httpx.Client
    monkeypatch.setattr(
        postgres_host_monitor.httpx,
        "Client",
        lambda **kwargs: client(
            transport=httpx.MockTransport(handle),
            **kwargs,
        ),
    )
    snapshot = postgres_host_monitor.postgres_host_snapshot()
    if failing:
        assert snapshot == {"status": "unavailable"}
    else:
        assert snapshot == {
            "status": "available",
            "cpuPercent": 42.4,
            "memoryBytes": 1536,
            "memoryTotalBytes": 2048,
            "disk": {
                "source": "postgres_prometheus",
                "totalBytes": 1000,
                "usedBytes": 750,
                "freeBytes": 200,
            },
        }
