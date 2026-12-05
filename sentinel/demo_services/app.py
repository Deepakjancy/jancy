"""Configurable FastAPI demo microservice exposing /health, /metrics, /process, and /inject."""

from __future__ import annotations

import json
import os
import random
import time
from typing import Any

from fastapi import FastAPI, HTTPException  # type: ignore

SERVICE_NAME = os.getenv("SERVICE_NAME", "order-service")
SERVICE_TAG = os.getenv("SERVICE_TAG", "v3.1.2")

app = FastAPI(title=f"Sentinel Demo Service ({SERVICE_NAME})")

state: dict[str, Any] = {
    "failures": set(),
    "started_at": time.time(),
    "tag": SERVICE_TAG,
}


def emit_json_log(level: str, message: str, **meta: Any) -> None:
    print(
        json.dumps(
            {
                "ts": time.time(),
                "service": SERVICE_NAME,
                "level": level,
                "message": message,
                **meta,
            }
        ),
        flush=True,
    )


@app.get("/health")
def health() -> dict[str, Any]:
    if "crash" in state["failures"]:
        emit_json_log("ERROR", "Healthcheck failing due to simulated crash")
        raise HTTPException(status_code=503, detail="Service crashed")
    return {"status": "healthy", "service": SERVICE_NAME, "tag": state["tag"]}


@app.get("/metrics")
def metrics() -> dict[str, Any]:
    failures = state["failures"]
    if "crash" in failures:
        return {
            "service": SERVICE_NAME,
            "latency_p50": 0.0,
            "latency_p95": 0.0,
            "error_rate": 1.0,
            "cpu_pct": 0.0,
            "memory_pct": 0.0,
            "req_rate": 0.0,
            "db_connections": 0,
            "availability": 0,
        }
    lat_p95 = random.uniform(28, 46)
    err = random.uniform(0.001, 0.005)
    cpu = random.uniform(18, 28)
    mem = random.uniform(28, 38)
    db_conns = random.randint(18, 32)
    if "cpu_hog" in failures:
        cpu = random.uniform(89, 98)
        lat_p95 += random.uniform(380, 580)
    if "memory_leak" in failures:
        mem = random.uniform(86, 96)
        lat_p95 += random.uniform(260, 460)
    if "latency_injection" in failures:
        lat_p95 += random.uniform(700, 1200)
    if "bad_deploy" in failures:
        err = random.uniform(0.35, 0.55)
    if "db_exhaustion" in failures:
        db_conns = 100
        err = random.uniform(0.35, 0.6)
        lat_p95 += random.uniform(1000, 1600)

    return {
        "service": SERVICE_NAME,
        "latency_p50": round(lat_p95 * 0.42, 1),
        "latency_p95": round(lat_p95, 1),
        "error_rate": round(err, 4),
        "cpu_pct": round(cpu, 1),
        "memory_pct": round(mem, 1),
        "req_rate": round(random.uniform(140, 210), 1),
        "db_connections": db_conns,
        "availability": 1,
    }


@app.post("/inject")
def inject(payload: dict[str, Any]) -> dict[str, Any]:
    failure = str(payload.get("failure", ""))
    action = str(payload.get("action", "enable"))
    if action == "clear":
        state["failures"].clear()
    elif failure:
        state["failures"].add(failure)
        emit_json_log("WARN", f"Failure injected: {failure}")
    return {"service": SERVICE_NAME, "active_failures": sorted(state["failures"])}
