import unittest

from sentinel.config import SentinelSettings
from sentinel.executor.executor import RecoveryExecutor
from sentinel.models import RemediationStep
from sentinel.safety.validator import SafetyValidator


class TestRecoveryExecutor(unittest.TestCase):
    def test_dry_run_mode_does_not_mutate_sandbox(self) -> None:
        validator = SafetyValidator()
        executor = RecoveryExecutor(use_docker=False)
        settings = SentinelSettings(auto_heal=True, dry_run=True, service_cooldown_seconds=0)
        called = []

        def hook(action: str, target: str, _params: dict) -> str:
            called.append((action, target))
            return "mutated"

        step = RemediationStep(action="restart_container", target="order-service", risk_level="low")
        res = executor.execute(step, validator, settings, sandbox_hook=hook)
        self.assertEqual(res.status, "SUCCEEDED")
        self.assertTrue(res.dry_run)
        self.assertEqual(called, [])

    def test_low_risk_auto_executes_when_auto_heal_enabled(self) -> None:
        validator = SafetyValidator()
        executor = RecoveryExecutor(use_docker=False)
        settings = SentinelSettings(auto_heal=True, dry_run=False, service_cooldown_seconds=0)
        step = RemediationStep(action="restart_container", target="order-service", risk_level="low")
        res = executor.execute(step, validator, settings)
        self.assertEqual(res.status, "SUCCEEDED")
        self.assertFalse(res.dry_run)

    def test_medium_risk_is_blocked_without_human_approval(self) -> None:
        validator = SafetyValidator()
        executor = RecoveryExecutor(use_docker=False)
        settings = SentinelSettings(auto_heal=True, dry_run=False)
        step = RemediationStep(action="rollback_deploy", target="payment-service", risk_level="medium")
        res = executor.execute(step, validator, settings, human_approved=False)
        self.assertEqual(res.status, "BLOCKED")


if __name__ == "__main__":
    unittest.main()
