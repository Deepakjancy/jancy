"""Anomaly detector using Rolling Z-Score, EWMA, MAD, IsolationForest (with pure-Python fallback), and linear trend forecasting."""

from __future__ import annotations

import math
import statistics
import uuid
from dataclasses import dataclass

from sentinel.models import Alert, MetricPoint

try:
    import numpy as np  # type: ignore
    from sklearn.ensemble import IsolationForest  # type: ignore

    HAS_SKLEARN = True
except ImportError:  # pragma: no cover
    HAS_SKLEARN = False


@dataclass
class _EwmaTracker:
    mean: float
    variance: float
    initialized: bool = False


def _linear_slope(values: list[float]) -> float:
    n = len(values)
    if n < 5:
        return 0.0
    sx = sum(range(n))
    sy = sum(values)
    sxy = sum(i * y for i, y in enumerate(values))
    sxx = sum(i * i for i in range(n))
    denom = n * sxx - sx * sx
    return 0.0 if denom == 0 else (n * sxy - sx * sy) / denom


class AnomalyDetector:
    """Statistical + IsolationForest anomaly detector with alert storm cooldown."""

    def __init__(self, cooldown_seconds: float = 12.0) -> None:
        self.cooldown_seconds = cooldown_seconds
        self._ewma: dict[str, _EwmaTracker] = {}
        self._last_alert_ts: dict[str, float] = {}

    def reset(self) -> None:
        self._ewma.clear()
        self._last_alert_ts.clear()

    def _isolation_score(self, window: list[MetricPoint], current: MetricPoint) -> float:
        if HAS_SKLEARN and len(window) >= 12:
            X = np.array(
                [
                    [m.latency_p95, m.error_rate, m.cpu_pct, m.memory_pct, float(m.db_connections)]
                    for m in window
                ]
            )
            clf = IsolationForest(contamination=0.08, random_state=42, n_estimators=50)
            clf.fit(X)
            cur = np.array(
                [[current.latency_p95, current.error_rate, current.cpu_pct, current.memory_pct, float(current.db_connections)]]
            )
            raw = float(clf.decision_function(cur)[0])
            # Map sklearn decision_function (~ -0.3 to +0.3) into 0..1 anomaly score
            return max(0.0, min(1.0, round(0.5 - raw * 1.5, 3)))
        # Pure-Python multivariate distance fallback when sklearn is not installed
        if not window:
            return 0.0
        feats = ["latency_p95", "error_rate", "cpu_pct", "memory_pct", "db_connections"]
        floors = [12.0, 0.008, 4.5, 4.0, 5.0]
        max_z = 0.0
        for attr, fl in zip(feats, floors):
            vals = [float(getattr(m, attr)) for m in window]
            mu = statistics.fmean(vals)
            sd = max(statistics.pstdev(vals) if len(vals) > 1 else 0.0, fl)
            z = abs(float(getattr(current, attr)) - mu) / sd
            if z > max_z:
                max_z = z
        return max(0.0, min(1.0, round((max_z - 1.5) / 6.0, 3)))

    def evaluate(
        self, service: str, point: MetricPoint, history: list[MetricPoint]
    ) -> tuple[MetricPoint, list[Alert]]:
        window = history[-24:]
        alerts: list[Alert] = []

        if point.availability == 0:
            alert = self._emit_if_cooled_down(
                service,
                "availability",
                point.timestamp,
                value=0.0,
                baseline=1.0,
                z_score=10.0,
                ewma_dev=10.0,
                mad_score=10.0,
                iso_score=0.99,
                severity="critical",
                message=f"Service {service} failed /health readiness probe (availability=0).",
            )
            if alert:
                alerts.append(alert)
            point.anomaly_score = 0.99
            point.is_anomaly = True
            return point, alerts

        iso_score = self._isolation_score(window, point)
        checks = [
            ("latency_p95", 450.0, 160.0, 12.0, "ms"),
            ("error_rate", 0.20, 0.05, 0.008, "%"),
            ("cpu_pct", 85.0, 72.0, 4.5, "%"),
            ("memory_pct", 85.0, 76.0, 4.0, "%"),
            ("db_connections", 90.0, 75.0, 5.0, "conns"),
        ]

        max_score = iso_score
        for attr, abs_crit, abs_warn, floor_std, unit in checks:
            val = float(getattr(point, attr))
            series = [float(getattr(m, attr)) for m in window]
            mean = statistics.fmean(series) if series else val
            std = max(statistics.stdev(series) if len(series) > 1 else 0.0, floor_std)
            z_score = (val - mean) / std

            med = statistics.median(series) if series else val
            abs_devs = [abs(v - med) for v in series]
            mad = max(statistics.median(abs_devs) if abs_devs else 0.0, floor_std * 0.67)
            mad_score = 0.6745 * (val - med) / mad

            ewma_key = f"{service}:{attr}"
            tracker = self._ewma.get(ewma_key, _EwmaTracker(mean=val, variance=floor_std**2))
            ewma_std = max(math.sqrt(tracker.variance), floor_std)
            ewma_dev = (val - tracker.mean) / ewma_std
            if z_score < 3.2 and val < abs_warn:
                alpha = 0.18
                next_mean = alpha * val + (1.0 - alpha) * tracker.mean
                next_var = alpha * (val - next_mean) ** 2 + (1.0 - alpha) * tracker.variance
                self._ewma[ewma_key] = _EwmaTracker(mean=next_mean, variance=next_var, initialized=True)
            elif not tracker.initialized:
                self._ewma[ewma_key] = _EwmaTracker(mean=val, variance=floor_std**2, initialized=True)

            slope = _linear_slope(series[-8:])
            predictive_warning = None
            if attr == "memory_pct" and slope > 1.8 and 60.0 < val < abs_crit:
                ticks_left = math.ceil((abs_crit - val) / slope)
                predictive_warning = f"Memory projected to breach {abs_crit}% in ~{ticks_left * 2}s"

            is_crit = val >= abs_crit or (z_score >= 4.2 and mad_score >= 3.8 and val > abs_warn * 0.8)
            is_warn = not is_crit and (val >= abs_warn or (z_score >= 3.0 and ewma_dev >= 2.8))

            metric_score = max(iso_score, 0.92 if is_crit else 0.68 if is_warn else 0.0)
            if metric_score > max_score:
                max_score = metric_score

            if is_crit or is_warn:
                disp_val = f"{val * 100:.1f}%" if attr == "error_rate" else f"{val:.1f}{unit}"
                disp_base = f"{mean * 100:.2f}%" if attr == "error_rate" else f"{mean:.1f}{unit}"
                alert = self._emit_if_cooled_down(
                    service,
                    attr,
                    point.timestamp,
                    value=val,
                    baseline=round(mean, 3),
                    z_score=round(z_score, 2),
                    ewma_dev=round(ewma_dev, 2),
                    mad_score=round(mad_score, 2),
                    iso_score=round(metric_score, 3),
                    severity="critical" if is_crit else "warning",
                    message=f"{attr} anomaly on {service}: {disp_val} vs baseline {disp_base} (z={z_score:.1f})",
                    predictive_warning=predictive_warning,
                )
                if alert:
                    alerts.append(alert)

        point.anomaly_score = round(max_score, 3)
        point.is_anomaly = max_score >= 0.65 or len(alerts) > 0
        return point, alerts

    def _emit_if_cooled_down(
        self,
        service: str,
        metric: str,
        timestamp: float,
        *,
        value: float,
        baseline: float,
        z_score: float,
        ewma_dev: float,
        mad_score: float,
        iso_score: float,
        severity: str,
        message: str,
        predictive_warning: str | None = None,
    ) -> Alert | None:
        key = f"{service}:{metric}"
        last = self._last_alert_ts.get(key, 0.0)
        if timestamp - last < self.cooldown_seconds:
            return None
        self._last_alert_ts[key] = timestamp
        return Alert(
            id=f"alt-{uuid.uuid4().hex[:8]}",
            timestamp=timestamp,
            service=service,
            metric=metric,
            value=value,
            baseline=baseline,
            z_score=z_score,
            ewma_deviation=ewma_dev,
            mad_score=mad_score,
            isolation_score=iso_score,
            severity="critical" if severity == "critical" else "warning",
            message=message,
            predictive_warning=predictive_warning,
        )
