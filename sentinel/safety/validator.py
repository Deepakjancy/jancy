"""Safety Validator: action whitelist, risk tiers, PII/secret redaction, cooldowns, rate limits, and kill switch."""

from __future__ import annotations

import re
import time
from dataclasses import dataclass

from sentinel.config import SERVICES, SentinelSettings
from sentinel.models import RemediationStep

ALLOWED_ACTIONS: dict[str, dict[str, object]] = {
    "restart_container": {"default_risk": "low", "allows_auto_heal": True},
    "clear_cache": {"default_risk": "low", "allows_auto_heal": True},
    "scale_replicas": {"default_risk": "medium", "allows_auto_heal": False},
    "reset_db_pool": {"default_risk": "medium", "allows_auto_heal": False},
    "rollback_deploy": {"default_risk": "medium", "allows_auto_heal": False},
    "isolate_service": {"default_risk": "high", "allows_auto_heal": False},
}

_SECRET_PATTERNS = [
    (re.compile(r"(sk_live_[A-Za-z0-9_]+|pk_live_[A-Za-z0-9_]+)"), "[REDACTED_API_KEY]"),
    (re.compile(r"(Bearer\s+)[A-Za-z0-9._-]+", re.IGNORECASE), r"\1[REDACTED_TOKEN]"),
    (re.compile(r"((?:api_key|secret|password|token)=)[^\s,;]+", re.IGNORECASE), r"\1[REDACTED]"),
    (re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"), "[REDACTED_EMAIL]"),
]


def redact_secrets(text: str) -> str:
    result = text
    for pattern, repl in _SECRET_PATTERNS:
        result = pattern.sub(repl, result)
    return result


def effective_risk_level(action: str, target: str) -> str:
    svc = SERVICES.get(target)
    if svc is None:
        return "high"
    if action == "restart_container":
        if not svc.stateless and target == "postgres":
            return "high"
        if not svc.stateless:
            return "medium"
        return "low"
    meta = ALLOWED_ACTIONS.get(action)
    return str(meta["default_risk"]) if meta else "high"


@dataclass
class ValidationDecision:
    allowed: bool
    requires_approval: bool
    effective_risk: str
    reason: str


class SafetyValidator:
    def __init__(self) -> None:
        self._action_timestamps: list[float] = []
        self._last_service_action: dict[str, float] = {}

    def actions_last_hour(self, now: float | None = None) -> int:
        ts = now or time.time()
        self._action_timestamps = [t for t in self._action_timestamps if ts - t < 3600.0]
        return len(self._action_timestamps)

    def record_action(self, target: str, now: float | None = None) -> None:
        ts = now or time.time()
        self._action_timestamps.append(ts)
        self._last_service_action[target] = ts

    def validate(
        self,
        step: RemediationStep,
        settings: SentinelSettings,
        *,
        human_approved: bool = False,
        now: float | None = None,
    ) -> ValidationDecision:
        ts = now or time.time()

        if settings.kill_switch:
            return ValidationDecision(False, True, "high", "Global kill switch is active.")

        if step.action not in ALLOWED_ACTIONS:
            return ValidationDecision(
                False, True, "high", f"Action '{step.action}' is not in the permitted whitelist."
            )

        svc = SERVICES.get(step.target)
        if svc is None or not svc.sentinel_managed:
            return ValidationDecision(
                False, True, "high", f"Target '{step.target}' is not labeled sentinel.managed=true."
            )

        if step.action == "isolate_service" and step.target in {"postgres", "api-gateway"} and not human_approved:
            return ValidationDecision(
                False,
                True,
                "high",
                f"Blast-radius policy prohibits unapproved isolation of tier-1 service '{step.target}'.",
            )

        if self.actions_last_hour(ts) >= settings.max_actions_per_hour and not human_approved:
            return ValidationDecision(
                False,
                True,
                "high",
                f"Hourly rate limit reached ({settings.max_actions_per_hour}/hr).",
            )

        last_svc = self._last_service_action.get(step.target)
        if last_svc is not None and not human_approved:
            elapsed = ts - last_svc
            if elapsed < settings.service_cooldown_seconds:
                remaining = int(settings.service_cooldown_seconds - elapsed)
                return ValidationDecision(
                    False,
                    True,
                    effective_risk_level(step.action, step.target),
                    f"Per-service cooldown active for {step.target} ({remaining}s remaining).",
                )

        eff_risk = effective_risk_level(step.action, step.target)
        allows_auto = bool(ALLOWED_ACTIONS[step.action]["allows_auto_heal"])
        requires_approval = eff_risk != "low" or not allows_auto or not settings.auto_heal

        if requires_approval and not human_approved:
            return ValidationDecision(
                True,
                True,
                eff_risk,
                f"Action '{step.action}' on '{step.target}' ({eff_risk} risk) requires human approval.",
            )

        return ValidationDecision(
            True,
            False,
            eff_risk,
            "Authorized by human operator." if human_approved else "Authorized for autonomous low-risk execution.",
        )
