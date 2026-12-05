"""FastAPI + WebSocket control-plane API for Project Sentinel."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, WebSocket, WebSocketDisconnect  # type: ignore

from sentinel.agents.llm_provider import build_llm_provider
from sentinel.agents.pipeline import (
    DiagnosisAgent,
    InvestigatorAgent,
    RemediationAgent,
    VerifierAgent,
)
from sentinel.collector.collector import TelemetryCollector
from sentinel.config import SERVICES, settings
from sentinel.correlation.correlator import CorrelationEngine
from sentinel.db.database import IncidentStore
from sentinel.detector.anomaly import AnomalyDetector
from sentinel.executor.executor import RecoveryExecutor
from sentinel.knowledge.kb import IncidentKnowledgeBase
from sentinel.models import Incident, MetricPoint
from sentinel.safety.validator import SafetyValidator

store = IncidentStore()
collector = TelemetryCollector()
detector = AnomalyDetector()
correlator = CorrelationEngine()
investigator = InvestigatorAgent()
diagnosis_agent = DiagnosisAgent()
remediation_agent = RemediationAgent()
verifier = VerifierAgent()
validator = SafetyValidator()
executor = RecoveryExecutor()
kb = IncidentKnowledgeBase()
llm_provider = build_llm_provider()

metrics_history: dict[str, list[MetricPoint]] = {svc: [] for svc in SERVICES}
incidents: list[Incident] = []
ws_clients: set[WebSocket] = set()


async def autonomous_loop() -> None:
    while True:
        polled = await collector.poll_all()
        alerts = []
        for svc, pt in polled.items():
            enriched, svc_alerts = detector.evaluate(svc, pt, metrics_history[svc])
            metrics_history[svc].append(enriched)
            metrics_history[svc] = metrics_history[svc][-90:]
            alerts.extend(svc_alerts)

        if alerts:
            created, _ = correlator.correlate(alerts, incidents)
            for inc in created:
                incidents.insert(0, inc)
                ctx = investigator.investigate(inc, metrics_history, [], [], kb)
                diag = diagnosis_agent.diagnose(inc, ctx, llm_provider)
                inc.diagnosis = diag
                plan = remediation_agent.plan(diag, ctx)
                inc.remediation_plan = plan
                decision = validator.validate(plan.steps[0], settings)
                if decision.allowed and not decision.requires_approval:
                    res = executor.execute(plan.steps[0], validator, settings)
                    store.record_audit(
                        "sentinel-auto-heal",
                        "EXECUTION",
                        plan.steps[0].description,
                        res.message,
                        incident_id=inc.id,
                        target=plan.steps[0].target,
                        action=plan.steps[0].action,
                        risk_level=plan.overall_risk,
                        approval_status="AUTO_APPROVED",
                        dry_run=settings.dry_run,
                    )
        await asyncio.sleep(settings.poll_interval_seconds)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    task = asyncio.create_task(autonomous_loop())
    try:
        yield
    finally:
        task.cancel()


app = FastAPI(title="Project Sentinel API", version="1.0.0", lifespan=lifespan)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "sentinel-api"}


@app.get("/api/incidents")
def list_incidents() -> list[dict[str, Any]]:
    return [inc.__dict__ for inc in incidents]


@app.get("/api/audit")
def list_audit() -> list[dict[str, Any]]:
    return store.list_audit()


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket) -> None:
    await ws.accept()
    ws_clients.add(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        ws_clients.discard(ws)
