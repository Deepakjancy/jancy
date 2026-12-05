"""Deterministic recovery executor using Docker SDK for Python (with sandbox fallback)."""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any

from sentinel.config import SERVICES, SentinelSettings
from sentinel.models import RemediationStep
from sentinel.safety.validator import SafetyValidator

try:
    import docker  # type: ignore

    HAS_DOCKER_SDK = True
except ImportError:  # pragma: no cover
    HAS_DOCKER_SDK = False


@dataclass
class ExecutionResult:
    status: str  # SUCCEEDED | BLOCKED | FAILED
    action: str
    target: str
    dry_run: bool
    message: str
    duration_ms: int


class RecoveryExecutor:
    """Executes ONLY whitelisted, SafetyValidator-approved recovery actions."""

    def __init__(self, use_docker: bool = True) -> None:
        self._client = None
        if use_docker and HAS_DOCKER_SDK:
            try:
                self._client = docker.from_env()
            except Exception:
                self._client = None

    def execute(
        self,
        step: RemediationStep,
        validator: SafetyValidator,
        settings: SentinelSettings,
        *,
        human_approved: bool = False,
        sandbox_hook: Any | None = None,
    ) -> ExecutionResult:
        start = time.time()
        decision = validator.validate(step, settings, human_approved=human_approved, now=start)
        if not decision.allowed or decision.requires_approval:
            return ExecutionResult(
                status="BLOCKED",
                action=step.action,
                target=step.target,
                dry_run=settings.dry_run,
                message=decision.reason,
                duration_ms=int((time.time() - start) * 1000),
            )

        if settings.dry_run:
            validator.record_action(step.target, now=start)
            return ExecutionResult(
                status="SUCCEEDED",
                action=step.action,
                target=step.target,
                dry_run=True,
                message=f"[DRY-RUN] Would execute {step.action} on {step.target} ({step.parameters}).",
                duration_ms=int((time.time() - start) * 1000),
            )

        # Verify Docker container label sentinel.managed=true when Docker socket is attached
        if self._client is not None:
            svc = SERVICES[step.target]
            try:
                container = self._client.containers.get(svc.container_name)
                if container.labels.get("sentinel.managed") != "true":
                    return ExecutionResult(
                        status="BLOCKED",
                        action=step.action,
                        target=step.target,
                        dry_run=False,
                        message=f"Container {svc.container_name} lacks label sentinel.managed=true.",
                        duration_ms=int((time.time() - start) * 1000),
                    )
                if step.action == "restart_container":
                    container.restart(timeout=10)
                elif step.action == "isolate_service":
                    container.stop(timeout=5)
                msg = f"Docker SDK executed {step.action} on {svc.container_name}."
            except Exception as exc:
                return ExecutionResult(
                    status="FAILED",
                    action=step.action,
                    target=step.target,
                    dry_run=False,
                    message=f"Docker execution failed: {exc}",
                    duration_ms=int((time.time() - start) * 1000),
                )
        elif sandbox_hook is not None:
            msg = sandbox_hook(step.action, step.target, step.parameters)
        else:
            msg = f"Sandbox executed {step.action} on {step.target} with {step.parameters}."

        validator.record_action(step.target, now=start)
        return ExecutionResult(
            status="SUCCEEDED",
            action=step.action,
            target=step.target,
            dry_run=False,
            message=msg,
            duration_ms=max(1, int((time.time() - start) * 1000)),
        )
