"""Dependency-graph alert correlation engine and priority scorer."""

from __future__ import annotations

import uuid
from collections import deque

from sentinel.config import SERVICES
from sentinel.models import Alert, Incident

try:
    import networkx as nx  # type: ignore

    HAS_NETWORKX = True
except ImportError:  # pragma: no cover
    HAS_NETWORKX = False


ACTIVE_STATUSES = {
    "DETECTED",
    "INVESTIGATING",
    "DIAGNOSED",
    "AWAITING_APPROVAL",
    "EXECUTING",
    "VERIFYING",
    "FAILED",
}


class DependencyGraph:
    """Directed service dependency graph (NetworkX-backed when available)."""

    def __init__(self) -> None:
        if HAS_NETWORKX:
            self._g = nx.DiGraph()
            for svc, cfg in SERVICES.items():
                self._g.add_node(svc, criticality=cfg.criticality)
                for dep in cfg.dependencies:
                    self._g.add_edge(svc, dep)
        else:
            self._adj = {svc: list(cfg.dependencies) for svc, cfg in SERVICES.items()}

    def is_upstream(self, upstream: str, downstream: str) -> bool:
        if upstream == downstream:
            return False
        if HAS_NETWORKX:
            return nx.has_path(self._g, downstream, upstream)
        visited: set[str] = set()
        queue = deque(self._adj.get(downstream, []))
        while queue:
            cur = queue.popleft()
            if cur == upstream:
                return True
            if cur not in visited:
                visited.add(cur)
                queue.extend(self._adj.get(cur, []))
        return False

    def depth(self, service: str) -> int:
        deps = SERVICES[service].dependencies if service in SERVICES else []
        if not deps:
            return 0
        return 1 + max(self.depth(d) for d in deps)


def compute_priority_score(severity: str, affected: list[str], root_service: str) -> float:
    sev_weight = 3.0 if severity == "critical" else 2.0 if severity == "high" else 1.2
    crit_vals = [SERVICES[s].criticality for s in [root_service, *affected] if s in SERVICES]
    max_crit = max(crit_vals) if crit_vals else 3
    blast_mult = 1.0 + min(len(affected), 5) * 0.25
    return round(sev_weight * max_crit * blast_mult * 5.0, 1)


class CorrelationEngine:
    """Groups time-proximate, graph-connected alerts into one prioritized incident."""

    def __init__(self, window_seconds: float = 60.0) -> None:
        self.window_seconds = window_seconds
        self.graph = DependencyGraph()

    def correlate(
        self, alerts: list[Alert], existing_incidents: list[Incident]
    ) -> tuple[list[Incident], list[Incident]]:
        created: list[Incident] = []
        updated: list[Incident] = []

        sorted_alerts = sorted(alerts, key=lambda a: self.graph.depth(a.service))
        for alert in sorted_alerts:
            match: Incident | None = None
            for inc in [*existing_incidents, *created]:
                if inc.status not in ACTIVE_STATUSES:
                    continue
                if abs(alert.timestamp - inc.updated_at) > self.window_seconds:
                    continue
                connected = (
                    inc.root_cause_service == alert.service
                    or alert.service in inc.affected_services
                    or self.graph.is_upstream(alert.service, inc.root_cause_service)
                    or self.graph.is_upstream(inc.root_cause_service, alert.service)
                    or any(
                        self.graph.is_upstream(alert.service, s) or self.graph.is_upstream(s, alert.service)
                        for s in inc.affected_services
                    )
                )
                if connected:
                    match = inc
                    break

            if match is not None:
                match.alerts.append(alert)
                if alert.service not in match.affected_services:
                    match.affected_services.append(alert.service)
                if self.graph.is_upstream(alert.service, match.root_cause_service):
                    match.root_cause_service = alert.service
                    match.title = f"Cascading failure rooted in {alert.service} ({alert.metric})"
                if alert.severity == "critical":
                    match.severity = "critical"
                match.priority_score = compute_priority_score(
                    match.severity, match.affected_services, match.root_cause_service
                )
                match.updated_at = alert.timestamp
                if match not in created and match not in updated:
                    updated.append(match)
            else:
                sev = "critical" if alert.severity == "critical" else "high"
                inc = Incident(
                    id=f"INC-{uuid.uuid4().hex[:5].upper()}",
                    title=f"{alert.metric} anomaly on {alert.service}",
                    status="DETECTED",
                    severity=sev,
                    priority_score=compute_priority_score(sev, [alert.service], alert.service),
                    root_cause_service=alert.service,
                    affected_services=[alert.service],
                    alerts=[alert],
                    created_at=alert.timestamp,
                    updated_at=alert.timestamp,
                )
                created.append(inc)

        return created, updated
