"""Async telemetry collector polling demo services /health and /metrics endpoints."""

from __future__ import annotations

import asyncio
import time
from typing import Any

from sentinel.config import SERVICES
from sentinel.models import MetricPoint


class TelemetryCollector:
    async def poll_service(self, service: str) -> MetricPoint | None:
        cfg = SERVICES.get(service)
        if cfg is None:
            return None
        try:
            import httpx  # type: ignore

            async with httpx.AsyncClient(timeout=2.0) as client:
                resp = await client.get(f"{cfg.url}/metrics")
                if resp.status_code != 200:
                    return MetricPoint(time.time(), service, 0, 0, 1.0, 0, 0, 0, 0, availability=0)
                data: dict[str, Any] = resp.json()
                return MetricPoint(
                    timestamp=time.time(),
                    service=service,
                    latency_p50=float(data.get("latency_p50", 15.0)),
                    latency_p95=float(data.get("latency_p95", 35.0)),
                    error_rate=float(data.get("error_rate", 0.002)),
                    cpu_pct=float(data.get("cpu_pct", 22.0)),
                    memory_pct=float(data.get("memory_pct", 30.0)),
                    req_rate=float(data.get("req_rate", 160.0)),
                    db_connections=int(data.get("db_connections", 12)),
                    availability=int(data.get("availability", 1)),
                )
        except Exception:
            return None

    async def poll_all(self) -> dict[str, MetricPoint]:
        tasks = {svc: self.poll_service(svc) for svc in SERVICES}
        results = await asyncio.gather(*tasks.values(), return_exceptions=True)
        out: dict[str, MetricPoint] = {}
        for svc, res in zip(tasks.keys(), results):
            if isinstance(res, MetricPoint):
                out[svc] = res
        return out
