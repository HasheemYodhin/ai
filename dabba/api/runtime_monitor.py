"""Bounded, process-local HTTP measurements for the admin dashboard."""

import time
from dataclasses import dataclass
from threading import Lock


WINDOW_MINUTES = 15


@dataclass
class _Minute:
    requests: int = 0
    errors: int = 0
    latency_ms: float = 0.0


class RuntimeMonitor:
    def __init__(self) -> None:
        self._start = time.monotonic()
        self._started_at = int(time.time() * 1000)
        self._minutes: dict[int, _Minute] = {}
        self._lock = Lock()

    def record(self, status: int, latency_ms: float) -> None:
        with self._lock:
            minute = int((time.monotonic() - self._start) // 60)
            if minute not in self._minutes:
                self._minutes = {
                    index: bucket for index, bucket in self._minutes.items()
                    if index > minute - WINDOW_MINUTES
                }
                self._minutes[minute] = _Minute()
            bucket = self._minutes[minute]
            bucket.requests += 1
            bucket.errors += int(status >= 500)
            bucket.latency_ms += latency_ms

    def snapshot(self) -> dict:
        with self._lock:
            uptime = int(time.monotonic() - self._start)
            minute = uptime // 60
            recent = range(max(0, minute - WINDOW_MINUTES + 1), minute + 1)
            buckets = [(index, self._minutes.get(index, _Minute())) for index in recent]
            requests = sum(bucket.requests for _, bucket in buckets)
            errors = sum(bucket.errors for _, bucket in buckets)
            latency = sum(bucket.latency_ms for _, bucket in buckets)
            return {
                "uptimeSeconds": uptime,
                "requests": requests,
                "serverErrors": errors,
                "averageResponseMs": round(latency / requests, 1) if requests else None,
                "traffic": [
                    {
                        "startedAt": self._started_at + index * 60_000,
                        "requests": bucket.requests,
                        "serverErrors": bucket.errors,
                    }
                    for index, bucket in buckets
                ],
            }
