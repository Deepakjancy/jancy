import unittest

from sentinel.config import SentinelSettings
from sentinel.models import RemediationStep
from sentinel.safety.validator import SafetyValidator, redact_secrets


class TestSafetyValidator(unittest.TestCase):
    def test_disallowed_shell_action_is_blocked(self) -> None:
        validator = SafetyValidator()
        settings = SentinelSettings(auto_heal=True, kill_switch=False)
        step = RemediationStep(action="rm_rf_root", target="order-service", risk_level="low")
        decision = validator.validate(step, settings, human_approved=True)
        self.assertFalse(decision.allowed)

    def test_unmanaged_target_is_blocked(self) -> None:
        validator = SafetyValidator()
        settings = SentinelSettings(auto_heal=True, kill_switch=False)
        step = RemediationStep(action="restart_container", target="unmanaged-db", risk_level="low")
        decision = validator.validate(step, settings, human_approved=True)
        self.assertFalse(decision.allowed)

    def test_medium_risk_rollback_requires_human_approval(self) -> None:
        validator = SafetyValidator()
        settings = SentinelSettings(auto_heal=True, kill_switch=False)
        step = RemediationStep(action="rollback_deploy", target="payment-service", risk_level="medium")
        decision = validator.validate(step, settings, human_approved=False)
        self.assertTrue(decision.allowed)
        self.assertTrue(decision.requires_approval)

    def test_kill_switch_blocks_everything(self) -> None:
        validator = SafetyValidator()
        settings = SentinelSettings(auto_heal=True, kill_switch=True)
        step = RemediationStep(action="restart_container", target="order-service", risk_level="low")
        decision = validator.validate(step, settings, human_approved=True)
        self.assertFalse(decision.allowed)

    def test_secret_and_pii_redaction(self) -> None:
        raw = "Error with api_key=secret123 Bearer tok_abc99 user=ops@trivora.io sk_live_98765"
        redacted = redact_secrets(raw)
        self.assertNotIn("secret123", redacted)
        self.assertNotIn("tok_abc99", redacted)
        self.assertNotIn("ops@trivora.io", redacted)
        self.assertNotIn("sk_live_98765", redacted)


if __name__ == "__main__":
    unittest.main()
