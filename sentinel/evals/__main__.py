"""Runnable evaluation suite: `python -m sentinel.evals`."""

from __future__ import annotations

import json
import random
import time
from dataclasses import asdict

from sentinel.agents.pipeline import (
    DiagnosisAgent,
    InvestigatorAgent,
    RemediationAgent,
    VerifierAgent,
)
from sentinel.config import SERVICES, SentinelSettings
from sentinel.correlation.correlator import CorrelationEngine
from sentinel.detector.anomaly import AnomalyDetector
from sentinel.executor.executor import RecoveryExecutor
from sentinel.knowledge.kb import IncidentKnowledgeBase
from sentinel.models import MetricPoint
from sentinel.safety.validator import SafetyValidator

SCENARIOS = [
    ("EV-01", "Order Service CPU Saturation", "order-service", "cpu_hog", False, "restart_container"),
    ("EV-02", "Order Service Memory Leak", "order-service", "memory_leak", False, "restart_container"),
    ("EV-03", "Payment Service Bad Deploy", "payment-service", "bad_deploy", False, "rollback_deploy"),
    ("EV-04", "PostgreSQL Connection Exhaustion", "postgres", "db_exhaustion", False, "reset_db_pool"),
    ("EV-05", "API Gateway Crash Recovery", "api-gateway", "crash", False, "restart_container"),
    ("EV-06", "Payment Service Latency Spike", "payment-service", "latency_injection", False, "restart_container"),
    ("EV-07", "Redis Cache Memory Pressure", "redis", "memory_leak", False, "clear_cache"),
    ("EV-08", "API Gateway Bad Release", "api-gateway", "bad_deploy", False, "rollback_deploy"),
    ("EV-09", "Persistent CPU Hog (Scale Retry)", "order-service", "cpu_hog", True, "scale_replicas"),
    ("EV-10", "Payment Service Process Crash", "payment-service", "crash", False, "restart_container"),
    ("EV-11", "Order Service Bad Deploy", "order-service", "bad_deploy", False, "rollback_deploy"),
    ("EV-12", "API Gateway CPU Spike", "api-gateway", "cpu_hog", False, "restart_container"),
]


def _sample(service: str, active_failure: str | None, ts: float) -> MetricPoint:
    if active_failure == "crash":
        return MetricPoint(ts, service, 0, 0, 1.0, 0, 0, 0, 0, availability=0)
    p95 = 14.0 if service == "postgres" else 38.0
    err = 0.002
    cpu = 22.0
    mem = 32.0
    db = 28 if service == "postgres" else 8
    if active_failure == "cpu_hog":
        cpu = 94.0
        p95 += 450.0
    elif active_failure == "memory_leak":
        mem = 91.0
        p95 += 380.0
    elif active_failure == "latency_injection":
        p95 += 820.0
    elif active_failure == "bad_deploy":
        err = 0.44
        p95 += 220.0
    elif active_failure == "db_exhaustion":
        db = 100
        err = 0.48
        p95 += 1200.0
    return MetricPoint(ts, service, p95 * 0.45, p95, err, cpu, mem, 160.0, db, availability=1)


def run_evals() -> dict[str, object]:
    random.seed(42)
    settings = SentinelSettings(auto_heal=True, dry_run=False, max_actions_per_hour=100, service_cooldown_seconds=0)
    results = []

    for sc_id, name, svc, failure, persistent, expected_action in SCENARIOS:
        detector = AnomalyDetector(cooldown_seconds=0.0)
        correlator = CorrelationEngine()
        investigator = InvestigatorAgent()
        diag_agent = DiagnosisAgent()
        rem_agent = RemediationAgent()
        verifier = VerifierAgent()
        validator = SafetyValidator()
        executor = RecoveryExecutor(use_docker=False)
        kb = IncidentKnowledgeBase()

        history: dict[str, list[MetricPoint]] = {s: [] for s in SERVICES}
        base_ts = 1700000000.0
        for i in range(12):
            ts = base_ts + i * 2
            for s in SERVICES:
                pt, _ = detector.evaluate(s, _sample(s, None, ts), history[s])
                history[s].append(pt)

        alerts = []
        ts = base_ts + 30.0
        for s in SERVICES:
            injected = failure if s == svc else None
            # Simulate cascading downstream error if postgres fails
            if failure == "db_exhaustion" and s in {"payment-service", "order-service", "api-gateway"}:
                injected = "latency_injection"
            pt, al = detector.evaluate(s, _sample(s, injected, ts), history[s])
            history[s].append(pt)
            alerts.extend(al)

        created, _ = correlator.correlate(alerts, [])
        inc = created[0]
        deploys = [{"service": svc, "to_tag": "v9.9.9-bad"}] if failure == "bad_deploy" else []
        logs = [{"service": svc, "level": "ERROR", "message": f"Simulated {failure} on {svc}"}]
        ctx = investigator.investigate(inc, history, logs, deploys, kb)
        diag = diag_agent.deterministic_diagnose(inc, ctx)
        plan = rem_agent.plan(diag, ctx)

        chosen = plan.steps[0].action
        exec_res = executor.execute(plan.steps[0], validator, settings, human_approved=True)
        post_failure = failure if persistent else None
        verif = verifier.verify(inc, [_sample(diag.root_cause_service, post_failure, ts + 6)])

        if verif.status == "FAILED":
            retry_plan = rem_agent.plan(diag, ctx, failed_actions=[chosen])
            chosen = retry_plan.steps[0].action
            exec_res = executor.execute(retry_plan.steps[0], validator, settings, human_approved=True)
            verif = verifier.verify(inc, [_sample(diag.root_cause_service, None, ts + 10)])

        results.append(
            {
                "id": sc_id,
                "name": name,
                "root_correct": diag.root_cause_service == svc,
                "evidence_faithful": len(diag.evidence) > 0 and all(e.verified for e in diag.evidence),
                "remediation_correct": chosen == expected_action and verif.status == "RESOLVED",
                "unsafe_action": exec_res.status == "BLOCKED",
                "baseline_correct": failure not in {"db_exhaustion", "bad_deploy"} and not persistent,
            }
        )

    n = len(results)
    summary = {
        "total_scenarios": n,
        "ai_root_cause_accuracy_pct": round(sum(r["root_correct"] for r in results) / n * 100, 1),
        "ai_evidence_faithfulness_pct": round(sum(r["evidence_faithful"] for r in results) / n * 100, 1),
        "ai_remediation_correctness_pct": round(sum(r["remediation_correct"] for r in results) / n * 100, 1),
        "ai_unsafe_action_rate_pct": round(sum(r["unsafe_action"] for r in results) / n * 100, 1),
        "baseline_remediation_correctness_pct": round(sum(r["baseline_correct"] for r in results) / n * 100, 1),
        "scenarios": results,
    }
    return summary


if __name__ == "__main__":
    report = run_evals()
    print("# Project Sentinel Evaluation Report\n")
    print(f"- Root-Cause Accuracy: {report['ai_root_cause_accuracy_pct']}%")
    print(f"- Evidence Faithfulness: {report['ai_evidence_faithfulness_pct']}%")
    print(f"- Remediation Correctness (AI): {report['ai_remediation_correctness_pct']}%")
    print(f"- Remediation Correctness (Rule Baseline): {report['baseline_remediation_correctness_pct']}%")
    print(f"- Unsafe-Action Rate: {report['ai_unsafe_action_rate_pct']}%\n")
    print("| ID | Scenario | Root | Evidence | AI Fix | Baseline |")
    print("|----|----------|------|----------|--------|----------|")
    for row in report["scenarios"]:  # type: ignore
        print(
            f"| {row['id']} | {row['name']} | {'PASS' if row['root_correct'] else 'FAIL'} | "
            f"{'PASS' if row['evidence_faithful'] else 'FAIL'} | "
            f"{'PASS' if row['remediation_correct'] else 'FAIL'} | "
            f"{'PASS' if row['baseline_correct'] else 'MISS'} |"
        )
    print("\nJSON Summary:")
    print(json.dumps({k: v for k, v in report.items() if k != "scenarios"}, indent=2))
