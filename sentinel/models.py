"""Data schemas for Project Sentinel (Pydantic when installed, dataclass fallback otherwise)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal

try:
    from pydantic import BaseModel, Field  # type: ignore

    HAS_PYDANTIC = True
except ImportError:  # pragma: no cover
    HAS_PYDANTIC = False
    BaseModel = object  # type: ignore


@dataclass
class MetricPoint:
    timestamp: float
    service: str
    latency_p50: float
    latency_p95: float
    error_rate: float
    cpu_pct: float
    memory_pct: float
    req_rate: float
    db_connections: int = 10
    availability: int = 1
    anomaly_score: float = 0.0
    is_anomaly: bool = False


@dataclass
class Alert:
    id: str
    timestamp: float
    service: str
    metric: str
    value: float
    baseline: float
    z_score: float
    ewma_deviation: float
    mad_score: float
    isolation_score: float
    severity: Literal["warning", "critical"]
    message: str
    predictive_warning: str | None = None


@dataclass
class EvidenceItem:
    type: Literal["metric", "log", "deploy", "dependency"]
    source: str
    detail: str
    verified: bool = False


@dataclass
class DiagnosisOutput:
    root_cause: str
    root_cause_service: str
    confidence: float
    evidence: list[EvidenceItem]
    affected_services: list[str]
    blast_radius: str
    alternative_hypotheses: list[str] = field(default_factory=list)
    provider_used: str = "deterministic-playbook"


@dataclass
class RemediationStep:
    action: str
    target: str
    parameters: dict[str, Any] = field(default_factory=dict)
    risk_level: Literal["low", "medium", "high"] = "low"
    description: str = ""


@dataclass
class RemediationPlan:
    steps: list[RemediationStep]
    overall_risk: Literal["low", "medium", "high"]
    expected_outcome: str
    rollback_plan: str
    requires_approval: bool
    reasoning: str = ""
    provider_used: str = "deterministic-playbook"


@dataclass
class VerificationResult:
    timestamp: float
    status: Literal["RESOLVED", "PARTIAL", "FAILED"]
    baseline_p95_ms: float
    current_p95_ms: float
    baseline_error_rate: float
    current_error_rate: float
    summary: str


@dataclass
class Incident:
    id: str
    title: str
    status: str
    severity: str
    priority_score: float
    root_cause_service: str
    affected_services: list[str]
    alerts: list[Alert] = field(default_factory=list)
    created_at: float = 0.0
    updated_at: float = 0.0
    diagnosed_at: float | None = None
    resolved_at: float | None = None
    diagnosis: DiagnosisOutput | None = None
    remediation_plan: RemediationPlan | None = None
    verification_result: VerificationResult | None = None
    retry_count: int = 0
