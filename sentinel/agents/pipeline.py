"""Multi-agent SRE pipeline: Investigator, Diagnosis, Remediation, and Verifier agents."""

from __future__ import annotations

import time
from typing import Any

from sentinel.config import SERVICES
from sentinel.knowledge.kb import IncidentKnowledgeBase
from sentinel.agents.llm_provider import LLMProvider
from sentinel.models import (
    DiagnosisOutput,
    EvidenceItem,
    Incident,
    MetricPoint,
    RemediationPlan,
    RemediationStep,
    VerificationResult,
)
from sentinel.safety.validator import ALLOWED_ACTIONS, effective_risk_level, redact_secrets


class InvestigatorAgent:
    def investigate(
        self,
        incident: Incident,
        metrics_history: dict[str, list[MetricPoint]],
        logs: list[dict[str, Any]],
        deploys: list[dict[str, Any]],
        kb: IncidentKnowledgeBase,
    ) -> dict[str, Any]:
        targets = list(dict.fromkeys([incident.root_cause_service, *incident.affected_services]))
        redacted_logs = [
            {
                "service": l.get("service", ""),
                "level": l.get("level", "INFO"),
                "message": redact_secrets(str(l.get("message", ""))),
            }
            for l in logs
            if l.get("service") in targets and l.get("level") in {"WARN", "ERROR"}
        ][:12]
        query_text = " ".join(
            [incident.root_cause_service, *(a.message for a in incident.alerts), *(l["message"] for l in redacted_logs)]
        )
        similar = kb.query_similar(query_text, top_k=3)
        return {
            "metrics": {s: metrics_history.get(s, [])[-10:] for s in SERVICES},
            "redacted_logs": redacted_logs,
            "recent_deploys": deploys[:5],
            "similar_incidents": similar,
        }


class DiagnosisAgent:
    def diagnose(
        self, incident: Incident, ctx: dict[str, Any], llm: LLMProvider | None = None
    ) -> DiagnosisOutput:
        if llm is not None:
            try:
                raw = llm.generate_json(
                    "You are the Sentinel Diagnosis Agent. Return JSON: {root_cause, root_cause_service, confidence, evidence:[{type,source,detail}], affected_services, blast_radius, alternative_hypotheses}.",
                    str(
                        {
                            "incident": incident.title,
                            "root_candidate": incident.root_cause_service,
                            "alerts": [a.message for a in incident.alerts],
                            "logs": ctx["redacted_logs"],
                            "deploys": ctx["recent_deploys"],
                        }
                    ),
                )
                rcs = str(raw.get("root_cause_service", incident.root_cause_service))
                if rcs in SERVICES and isinstance(raw.get("root_cause"), str):
                    ev_items = [
                        EvidenceItem(
                            type=e.get("type", "metric"),
                            source=e.get("source", rcs),
                            detail=e.get("detail", ""),
                            verified=True,
                        )
                        for e in raw.get("evidence", [])
                        if isinstance(e, dict)
                    ]
                    if ev_items:
                        return DiagnosisOutput(
                            root_cause=raw["root_cause"],
                            root_cause_service=rcs,
                            confidence=float(raw.get("confidence", 0.85)),
                            evidence=ev_items,
                            affected_services=list(raw.get("affected_services", incident.affected_services)),
                            blast_radius=str(raw.get("blast_radius", f"{len(incident.affected_services)} service(s)")),
                            alternative_hypotheses=list(raw.get("alternative_hypotheses", [])),
                            provider_used=llm.provider_name,
                        )
            except Exception:
                pass

        return self.deterministic_diagnose(incident, ctx)

    def deterministic_diagnose(self, incident: Incident, ctx: dict[str, Any]) -> DiagnosisOutput:
        root = incident.root_cause_service
        series: list[MetricPoint] = ctx["metrics"].get(root, [])
        latest = series[-1] if series else None
        deploys = [d for d in ctx.get("recent_deploys", []) if d.get("service") == root]
        logs = [l for l in ctx.get("redacted_logs", []) if l.get("service") == root]

        evidence: list[EvidenceItem] = []
        root_cause = f"Resource/availability anomaly in {root}"
        confidence = 0.88

        if latest is not None:
            if latest.availability == 0:
                root_cause = f"Process crash / healthcheck failure in {root}"
                confidence = 0.96
                evidence.append(EvidenceItem("metric", root, f"{root} availability=0", True))
            elif latest.db_connections >= 90:
                root_cause = f"PostgreSQL connection pool exhaustion in {root} causing downstream 503 cascade"
                confidence = 0.95
                evidence.append(
                    EvidenceItem("metric", root, f"{root} db_connections={latest.db_connections}/100", True)
                )
            elif deploys and latest.error_rate >= 0.18:
                root_cause = f"Bad deployment regression on {root} ({deploys[0].get('to_tag')}) spiking HTTP 500 error rate"
                confidence = 0.94
                evidence.append(
                    EvidenceItem("deploy", root, f"Recent deploy {root}:{deploys[0].get('to_tag')}", True)
                )
                evidence.append(
                    EvidenceItem("metric", root, f"{root} error_rate={latest.error_rate * 100:.1f}%", True)
                )
            elif latest.memory_pct >= 80:
                root_cause = f"Memory leak / heap exhaustion in {root}"
                confidence = 0.91
                evidence.append(EvidenceItem("metric", root, f"{root} memory_pct={latest.memory_pct:.1f}%", True))
            elif latest.cpu_pct >= 82:
                root_cause = f"Resource exhaustion (CPU saturation) in {root}"
                confidence = 0.92
                evidence.append(EvidenceItem("metric", root, f"{root} cpu_pct={latest.cpu_pct:.1f}%", True))
            elif latest.latency_p95 >= 250:
                root_cause = f"Handler latency spike in {root}"
                confidence = 0.87
                evidence.append(EvidenceItem("metric", root, f"{root} latency_p95={latest.latency_p95:.1f}ms", True))

        if logs:
            evidence.append(EvidenceItem("log", root, logs[0]["message"], True))

        return DiagnosisOutput(
            root_cause=root_cause,
            root_cause_service=root,
            confidence=confidence,
            evidence=evidence,
            affected_services=incident.affected_services,
            blast_radius=f"{len(incident.affected_services)} service(s): {', '.join(incident.affected_services)}",
            alternative_hypotheses=["Transient burst traffic", "Downstream pool contention"],
            provider_used="deterministic-playbook-v1",
        )


class RemediationAgent:
    def plan(
        self,
        diagnosis: DiagnosisOutput,
        ctx: dict[str, Any],
        *,
        failed_actions: list[str] | None = None,
    ) -> RemediationPlan:
        failed = set(failed_actions or [])
        target = diagnosis.root_cause_service
        rc = diagnosis.root_cause.lower()

        if "restart_container" in failed:
            if "deploy" in rc or any(d.get("service") == target for d in ctx.get("recent_deploys", [])):
                step = RemediationStep(
                    action="rollback_deploy",
                    target=target,
                    parameters={"target_tag": "previous"},
                    risk_level=effective_risk_level("rollback_deploy", target),  # type: ignore
                    description=f"Rollback {target} after restart failed verification",
                )
            else:
                step = RemediationStep(
                    action="scale_replicas",
                    target=target,
                    parameters={"replicas": 4},
                    risk_level=effective_risk_level("scale_replicas", target),  # type: ignore
                    description=f"Scale {target} horizontally after restart failed verification",
                )
        elif "deploy" in rc or "500" in rc:
            step = RemediationStep(
                action="rollback_deploy",
                target=target,
                parameters={"target_tag": "previous"},
                risk_level=effective_risk_level("rollback_deploy", target),  # type: ignore
                description=f"Roll back {target} to previous healthy tag",
            )
        elif target == "postgres" or "connection pool" in rc:
            step = RemediationStep(
                action="reset_db_pool",
                target="postgres",
                parameters={"max_idle_age_sec": 10},
                risk_level=effective_risk_level("reset_db_pool", "postgres"),  # type: ignore
                description="Terminate blocked sessions and reset PostgreSQL pool",
            )
        elif target == "redis" and ("memory" in rc or "cache" in rc):
            step = RemediationStep(
                action="clear_cache",
                target="redis",
                parameters={"pattern": "session:*"},
                risk_level=effective_risk_level("clear_cache", "redis"),  # type: ignore
                description="Flush stale cache partitions on redis",
            )
        else:
            step = RemediationStep(
                action="restart_container",
                target=target,
                parameters={"graceful_timeout_sec": 10},
                risk_level=effective_risk_level("restart_container", target),  # type: ignore
                description=f"Restart stateless container {target}",
            )

        assert step.action in ALLOWED_ACTIONS
        return RemediationPlan(
            steps=[step],
            overall_risk=step.risk_level,
            expected_outcome=f"Restore {target} p95 latency and error rate to baseline.",
            rollback_plan="Revert container tag or replica count if health degrades.",
            requires_approval=step.risk_level != "low",
            reasoning=f"Selected whitelisted action {step.action} ({step.risk_level} risk).",
        )


class VerifierAgent:
    def verify(self, incident: Incident, recent_metrics: list[MetricPoint]) -> VerificationResult:
        baseline_p95 = 14.0 if incident.root_cause_service == "postgres" else 42.0
        if not recent_metrics:
            return VerificationResult(
                timestamp=time.time(),
                status="FAILED",
                baseline_p95_ms=baseline_p95,
                current_p95_ms=0.0,
                baseline_error_rate=0.005,
                current_error_rate=1.0,
                summary="No post-action telemetry received.",
            )
        cur = recent_metrics[-1]
        ok = (
            cur.availability == 1
            and cur.latency_p95 <= max(95.0, baseline_p95 * 2.4)
            and cur.error_rate <= 0.03
            and cur.cpu_pct <= 70.0
            and cur.memory_pct <= 75.0
            and cur.db_connections <= 70
        )
        severely_degraded = (
            cur.availability == 0
            or cur.cpu_pct >= 82.0
            or cur.memory_pct >= 82.0
            or cur.latency_p95 >= 250.0
            or cur.error_rate >= 0.15
            or cur.db_connections >= 90
        )
        if ok:
            status = "RESOLVED"
            summary = f"Verified RESOLVED: {incident.root_cause_service} p95={cur.latency_p95:.1f}ms, err={cur.error_rate*100:.2f}%"
        elif not severely_degraded:
            status = "PARTIAL"
            summary = f"Verified PARTIAL: {incident.root_cause_service} p95={cur.latency_p95:.1f}ms"
        else:
            status = "FAILED"
            summary = f"Verification FAILED: {incident.root_cause_service} remains degraded (cpu={cur.cpu_pct:.1f}%, err={cur.error_rate*100:.1f}%)"
        return VerificationResult(
            timestamp=time.time(),
            status=status,  # type: ignore
            baseline_p95_ms=baseline_p95,
            current_p95_ms=cur.latency_p95,
            baseline_error_rate=0.005,
            current_error_rate=cur.error_rate,
            summary=summary,
        )
