"""Read a fixed set of PostgreSQL host metrics from an operator-configured Prometheus."""

import json
import math
import os

import httpx


def postgres_host_snapshot() -> dict:
    base = os.getenv("DABBA_POSTGRES_PROMETHEUS_URL", "").strip()
    instance = os.getenv("DABBA_POSTGRES_PROMETHEUS_INSTANCE", "").strip()
    mount = os.getenv("DABBA_POSTGRES_PROMETHEUS_MOUNTPOINT", "").strip()
    token = os.getenv("DABBA_POSTGRES_PROMETHEUS_TOKEN", "").strip()
    if not base and not instance:
        return {"status": "unconfigured"}
    if not base or not instance:
        return {"status": "unavailable"}

    labels = f"instance={json.dumps(instance)}"
    disk_labels = f"{labels},mountpoint={json.dumps(mount)}"
    expressions = {
        "cpuPercent": f'100 * (1 - avg(rate(node_cpu_seconds_total{{{labels},mode="idle"}}[5m])))',
        "memoryTotalBytes": f"max(node_memory_MemTotal_bytes{{{labels}}})",
        "memoryAvailableBytes": f"max(node_memory_MemAvailable_bytes{{{labels}}})",
    }
    if mount:
        expressions |= {
            "diskTotalBytes": f"max(node_filesystem_size_bytes{{{disk_labels}}})",
            "diskFreeBytes": f"max(node_filesystem_avail_bytes{{{disk_labels}}})",
            "diskUnallocatedBytes": f"max(node_filesystem_free_bytes{{{disk_labels}}})",
        }
    query = " or ".join(
        f'label_replace({expression}, "dabba_metric", "{key}", "__name__", ".*")'
        for key, expression in expressions.items()
    )
    try:
        url = httpx.URL(base)
        if (
            url.scheme not in {"http", "https"}
            or not url.host
            or url.userinfo
            or url.query
            or url.fragment
            or (token and url.scheme != "https")
        ):
            return {"status": "unavailable"}
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        with httpx.Client(timeout=2, trust_env=False, follow_redirects=False) as client:
            with client.stream(
                "GET",
                base.rstrip("/") + "/api/v1/query",
                params={"query": query, "timeout": "1s", "lookback_delta": "2m"},
                headers=headers,
            ) as response:
                response.raise_for_status()
                body = bytearray()
                for chunk in response.iter_bytes():
                    if len(body) + len(chunk) > 65_536:
                        return {"status": "unavailable"}
                    body.extend(chunk)
        payload = json.loads(body)
        if payload["status"] != "success" or payload["data"]["resultType"] != "vector":
            return {"status": "unavailable"}
        values = {}
        for series in payload["data"]["result"]:
            key = series["metric"].get("dabba_metric")
            if key in expressions:
                value = float(series["value"][1])
                if math.isfinite(value):
                    values[key] = value
    except (
        httpx.HTTPError,
        httpx.InvalidURL,
        ValueError,
        TypeError,
        KeyError,
        IndexError,
        AttributeError,
    ):
        return {"status": "unavailable"}

    metrics: dict = {}
    if "cpuPercent" in values:
        metrics["cpuPercent"] = round(max(0, min(100, values["cpuPercent"])), 1)
    if (
        0 <= values.get("memoryAvailableBytes", -1) <= values.get("memoryTotalBytes", 0)
        and values.get("memoryTotalBytes", 0) > 0
    ):
        metrics["memoryTotalBytes"] = int(values["memoryTotalBytes"])
        metrics["memoryBytes"] = int(
            values["memoryTotalBytes"] - values["memoryAvailableBytes"]
        )
    total = values.get("diskTotalBytes", 0)
    free = values.get("diskFreeBytes", -1)
    unallocated = values.get("diskUnallocatedBytes", -1)
    if total > 0 and 0 <= free <= unallocated <= total:
        metrics["disk"] = {
            "source": "postgres_prometheus",
            "totalBytes": int(total),
            "usedBytes": int(total - unallocated),
            "freeBytes": int(free),
        }
    return {"status": "available" if metrics else "unavailable", **metrics}
