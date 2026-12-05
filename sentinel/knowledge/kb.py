"""Incident Knowledge Base with vector similarity retrieval (Chroma-ready + stdlib TF-IDF cosine)."""

from __future__ import annotations

import math
import re
import time
from collections import Counter
from dataclasses import dataclass


@dataclass
class KnowledgeRecord:
    id: str
    incident_id: str
    title: str
    root_cause_service: str
    symptoms: str
    diagnosis: str
    action_taken: str
    outcome: str
    resolution_time_sec: float
    created_at: float
    similarity: float = 0.0


def _tokenize(text: str) -> Counter[str]:
    tokens = [t for t in re.split(r"[^a-z0-9_-]+", text.lower()) if len(t) > 2]
    return Counter(tokens)


def _cosine(a: Counter[str], b: Counter[str]) -> float:
    if not a or not b:
        return 0.0
    dot = sum(a[k] * b[k] for k in a if k in b)
    na = math.sqrt(sum(v * v for v in a.values()))
    nb = math.sqrt(sum(v * v for v in b.values()))
    return 0.0 if na == 0 or nb == 0 else dot / (na * nb)


class IncidentKnowledgeBase:
    def __init__(self) -> None:
        self.records: list[KnowledgeRecord] = []
        self._seed()

    def _seed(self) -> None:
        now = time.time()
        self.records = [
            KnowledgeRecord(
                id="kb-1",
                incident_id="INC-089A",
                title="Order Service CPU saturation under burst load",
                root_cause_service="order-service",
                symptoms="order-service cpu_pct > 90%, latency_p95 > 450ms",
                diagnosis="Event-loop saturation in order-service worker pool",
                action_taken="restart_container on order-service",
                outcome="RESOLVED",
                resolution_time_sec=18.0,
                created_at=now - 86400,
            ),
            KnowledgeRecord(
                id="kb-2",
                incident_id="INC-094C",
                title="Payment Service HTTP 500 spike after deploy",
                root_cause_service="payment-service",
                symptoms="payment-service error_rate > 35%, KeyError in logs after release",
                diagnosis="Broken release tag introducing unhandled exception",
                action_taken="rollback_deploy on payment-service",
                outcome="RESOLVED",
                resolution_time_sec=42.0,
                created_at=now - 43200,
            ),
            KnowledgeRecord(
                id="kb-3",
                incident_id="INC-101F",
                title="PostgreSQL connection pool exhaustion cascade",
                root_cause_service="postgres",
                symptoms="postgres db_connections=100, upstream 503 timeouts",
                diagnosis="Connection leak exhausted PostgreSQL max_connections",
                action_taken="reset_db_pool on postgres",
                outcome="RESOLVED",
                resolution_time_sec=29.0,
                created_at=now - 14400,
            ),
        ]

    def add(self, record: KnowledgeRecord) -> None:
        self.records.insert(0, record)

    def query_similar(self, query_text: str, top_k: int = 3) -> list[KnowledgeRecord]:
        q_vec = _tokenize(query_text)
        scored: list[KnowledgeRecord] = []
        for rec in self.records:
            doc = f"{rec.title} {rec.root_cause_service} {rec.symptoms} {rec.diagnosis} {rec.action_taken}"
            sim = round(_cosine(q_vec, _tokenize(doc)), 3)
            if sim > 0.08:
                scored.append(
                    KnowledgeRecord(
                        id=rec.id,
                        incident_id=rec.incident_id,
                        title=rec.title,
                        root_cause_service=rec.root_cause_service,
                        symptoms=rec.symptoms,
                        diagnosis=rec.diagnosis,
                        action_taken=rec.action_taken,
                        outcome=rec.outcome,
                        resolution_time_sec=rec.resolution_time_sec,
                        created_at=rec.created_at,
                        similarity=sim,
                    )
                )
        scored.sort(key=lambda r: r.similarity, reverse=True)
        return scored[:top_k]
