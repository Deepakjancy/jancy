"""Configuration and service topology definitions for Project Sentinel."""

from __future__ import annotations

import os
from dataclasses import dataclass, field


@dataclass(frozen=True)
class ServiceDefinition:
    name: str
    url: str
    dependencies: list[str]
    criticality: int
    stateless: bool
    sentinel_managed: bool = True
    container_name: str = ""


SERVICES: dict[str, ServiceDefinition] = {
    "api-gateway": ServiceDefinition(
        name="api-gateway",
        url=os.getenv("API_GATEWAY_URL", "http://api-gateway:8001"),
        dependencies=["order-service", "redis"],
        criticality=5,
        stateless=True,
        container_name="sentinel-api-gateway",
    ),
    "order-service": ServiceDefinition(
        name="order-service",
        url=os.getenv("ORDER_SERVICE_URL", "http://order-service:8002"),
        dependencies=["payment-service", "redis"],
        criticality=5,
        stateless=True,
        container_name="sentinel-order-service",
    ),
    "payment-service": ServiceDefinition(
        name="payment-service",
        url=os.getenv("PAYMENT_SERVICE_URL", "http://payment-service:8003"),
        dependencies=["postgres"],
        criticality=5,
        stateless=True,
        container_name="sentinel-payment-service",
    ),
    "postgres": ServiceDefinition(
        name="postgres",
        url=os.getenv("POSTGRES_EXPORTER_URL", "http://postgres-monitor:8004"),
        dependencies=[],
        criticality=5,
        stateless=False,
        container_name="sentinel-postgres",
    ),
    "redis": ServiceDefinition(
        name="redis",
        url=os.getenv("REDIS_EXPORTER_URL", "http://redis-monitor:8005"),
        dependencies=[],
        criticality=3,
        stateless=False,
        container_name="sentinel-redis",
    ),
}


@dataclass
class SentinelSettings:
    database_url: str = os.getenv("DATABASE_URL", "sqlite:///./sentinel.db")
    llm_provider: str = os.getenv("LLM_PROVIDER", "auto")
    llm_model: str = os.getenv("LLM_MODEL", "claude-sonnet-4-20250514")
    anthropic_api_key: str = os.getenv("ANTHROPIC_API_KEY", "")
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "")
    auto_heal: bool = os.getenv("AUTO_HEAL", "true").lower() == "true"
    dry_run: bool = os.getenv("DRY_RUN", "false").lower() == "true"
    kill_switch: bool = False
    max_actions_per_hour: int = int(os.getenv("MAX_ACTIONS_PER_HOUR", "12"))
    service_cooldown_seconds: int = int(os.getenv("SERVICE_COOLDOWN_SECONDS", "30"))
    verification_window_seconds: int = int(os.getenv("VERIFICATION_WINDOW_SECONDS", "15"))
    poll_interval_seconds: float = float(os.getenv("POLL_INTERVAL_SECONDS", "2.0"))
    allowed_actions: tuple[str, ...] = (
        "restart_container",
        "scale_replicas",
        "rollback_deploy",
        "clear_cache",
        "reset_db_pool",
        "isolate_service",
    )
    extra_tags: dict[str, str] = field(default_factory=dict)


settings = SentinelSettings()
