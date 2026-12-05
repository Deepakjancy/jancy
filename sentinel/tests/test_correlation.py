import unittest

from sentinel.correlation.correlator import CorrelationEngine
from sentinel.models import Alert


class TestCorrelationEngine(unittest.TestCase):
    def test_cascading_db_failure_attributes_postgres_as_root_cause(self) -> None:
        correlator = CorrelationEngine(window_seconds=60.0)
        alerts = [
            Alert("a1", 1000.0, "api-gateway", "latency_p95", 900.0, 40.0, 6.0, 5.0, 5.0, 0.9, "critical", "503"),
            Alert("a2", 1001.0, "order-service", "latency_p95", 850.0, 38.0, 5.5, 5.0, 5.0, 0.9, "critical", "503"),
            Alert("a3", 1002.0, "postgres", "db_connections", 100.0, 30.0, 8.0, 7.0, 7.0, 0.96, "critical", "pool full"),
        ]
        created, _ = correlator.correlate(alerts, [])
        self.assertEqual(len(created), 1)
        self.assertEqual(created[0].root_cause_service, "postgres")
        self.assertEqual(set(created[0].affected_services), {"api-gateway", "order-service", "postgres"})


if __name__ == "__main__":
    unittest.main()
