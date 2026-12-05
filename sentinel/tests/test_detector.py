import unittest

from sentinel.detector.anomaly import AnomalyDetector
from sentinel.models import MetricPoint


class TestAnomalyDetector(unittest.TestCase):
    def test_normal_baseline_produces_no_alerts(self) -> None:
        detector = AnomalyDetector(cooldown_seconds=0.0)
        history: list[MetricPoint] = []
        for i in range(15):
            pt = MetricPoint(1000.0 + i * 2, "order-service", 18.0, 38.0, 0.002, 24.0, 34.0, 160.0)
            enriched, alerts = detector.evaluate("order-service", pt, history)
            history.append(enriched)
            self.assertEqual(alerts, [])

    def test_cpu_spike_triggers_critical_alert_and_cooldown_blocks_storm(self) -> None:
        detector = AnomalyDetector(cooldown_seconds=30.0)
        history = [
            MetricPoint(1000.0 + i * 2, "order-service", 18.0, 38.0, 0.002, 24.0, 34.0, 160.0)
            for i in range(12)
        ]
        spike = MetricPoint(1050.0, "order-service", 120.0, 520.0, 0.08, 96.5, 36.0, 160.0)
        _, alerts1 = detector.evaluate("order-service", spike, history)
        self.assertTrue(any(a.metric == "cpu_pct" and a.severity == "critical" for a in alerts1))

        # Second spike 2s later should be debounced by cooldown
        spike2 = MetricPoint(1052.0, "order-service", 122.0, 530.0, 0.08, 97.0, 36.0, 160.0)
        _, alerts2 = detector.evaluate("order-service", spike2, history)
        self.assertFalse(any(a.metric == "cpu_pct" for a in alerts2))


if __name__ == "__main__":
    unittest.main()
