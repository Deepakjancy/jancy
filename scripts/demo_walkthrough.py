"""Reproducible end-to-end demo walkthrough script for Project Sentinel (Scenarios A, B, C, D)."""

from __future__ import annotations

import json
import sys
import time
import urllib.request

BASE_URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3000"


def post(path: str, body: dict | None = None) -> dict:
    data = json.dumps(body or {}).encode("utf-8")
    req = urllib.request.Request(
        f"{BASE_URL}{path}",
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


def get(path: str) -> dict:
    with urllib.request.urlopen(f"{BASE_URL}{path}", timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main() -> None:
    print(f"Running Project Sentinel Demo Walkthrough against {BASE_URL}\n")
    post("/api/chaos/reset")

    print("1. Triggering Scenario A (CPU hog on order-service -> autonomous restart -> verify)...")
    print("  ", post("/api/chaos/scenario", {"scenario": "A"})["message"])
    time.sleep(10)
    snap = get("/api/snapshot")
    if snap["incidents"]:
        inc = snap["incidents"][0]
        print(f"   Incident {inc['id']} status={inc['status']} root={inc['rootCauseService']}")

    print("\n2. Triggering Scenario B (bad deploy on payment-service -> approval-gated rollback)...")
    print("  ", post("/api/chaos/scenario", {"scenario": "B"})["message"])
    time.sleep(5)
    snap = get("/api/snapshot")
    pending = [i for i in snap["incidents"] if i["status"] == "AWAITING_APPROVAL"]
    if pending:
        print(f"   Incident {pending[0]['id']} awaiting human approval -> approving...")
        post(f"/api/incidents/{pending[0]['id']}/approve", {"operator": "demo-cli"})
        time.sleep(8)

    print("\n3. Triggering Scenario D (postgres DB exhaustion -> cascading correlation)...")
    print("  ", post("/api/chaos/scenario", {"scenario": "D"})["message"])
    time.sleep(5)
    snap = get("/api/snapshot")
    if snap["incidents"]:
        inc = snap["incidents"][0]
        print(
            f"   Correlated incident {inc['id']} root={inc['rootCauseService']} affected={inc['affectedServices']}"
        )

    print("\nDemo walkthrough complete. Open the dashboard to inspect timelines, audit logs, and KB.")


if __name__ == "__main__":
    main()
