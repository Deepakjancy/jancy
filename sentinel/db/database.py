"""Persistence layer supporting SQLAlchemy (SQLite dev / PostgreSQL cloud) with stdlib sqlite3 fallback."""

from __future__ import annotations

import json
import sqlite3
import time
from pathlib import Path
from typing import Any

try:
    from sqlalchemy import Column, Float, Integer, String, Text, create_engine  # type: ignore
    from sqlalchemy.orm import declarative_base, sessionmaker  # type: ignore

    HAS_SQLALCHEMY = True
except ImportError:  # pragma: no cover
    HAS_SQLALCHEMY = False


class IncidentStore:
    """Stores incidents, metrics snapshots, and immutable audit logs."""

    def __init__(self, db_path: str = "sentinel.db") -> None:
        self.db_path = db_path
        if db_path != ":memory:":
            Path(db_path).parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(db_path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        cur = self.conn.cursor()
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS incidents (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                status TEXT NOT NULL,
                severity TEXT NOT NULL,
                priority_score REAL NOT NULL,
                root_cause_service TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                created_at REAL NOT NULL,
                updated_at REAL NOT NULL
            )
            """
        )
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS audit_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp REAL NOT NULL,
                actor TEXT NOT NULL,
                event_type TEXT NOT NULL,
                incident_id TEXT,
                target TEXT,
                action TEXT,
                risk_level TEXT,
                approval_status TEXT,
                dry_run INTEGER NOT NULL,
                redacted_input TEXT NOT NULL,
                llm_output TEXT,
                result TEXT NOT NULL
            )
            """
        )
        self.conn.commit()

    def record_audit(
        self,
        actor: str,
        event_type: str,
        redacted_input: str,
        result: str,
        *,
        incident_id: str | None = None,
        target: str | None = None,
        action: str | None = None,
        risk_level: str | None = None,
        approval_status: str | None = None,
        dry_run: bool = False,
        llm_output: str | None = None,
    ) -> None:
        cur = self.conn.cursor()
        cur.execute(
            """
            INSERT INTO audit_log (
                timestamp, actor, event_type, incident_id, target, action,
                risk_level, approval_status, dry_run, redacted_input, llm_output, result
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                time.time(),
                actor,
                event_type,
                incident_id,
                target,
                action,
                risk_level,
                approval_status,
                1 if dry_run else 0,
                redacted_input,
                llm_output,
                result,
            ),
        )
        self.conn.commit()

    def list_audit(self, limit: int = 100) -> list[dict[str, Any]]:
        cur = self.conn.cursor()
        rows = cur.execute(
            "SELECT * FROM audit_log ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
        return [dict(r) for r in rows]

    def save_incident(
        self,
        incident_id: str,
        title: str,
        status: str,
        severity: str,
        priority_score: float,
        root_cause_service: str,
        payload: dict[str, Any],
    ) -> None:
        now = time.time()
        cur = self.conn.cursor()
        cur.execute(
            """
            INSERT INTO incidents (id, title, status, severity, priority_score, root_cause_service, payload_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                status=excluded.status,
                severity=excluded.severity,
                priority_score=excluded.priority_score,
                root_cause_service=excluded.root_cause_service,
                payload_json=excluded.payload_json,
                updated_at=excluded.updated_at
            """,
            (
                incident_id,
                title,
                status,
                severity,
                priority_score,
                root_cause_service,
                json.dumps(payload),
                now,
                now,
            ),
        )
        self.conn.commit()

    def close(self) -> None:
        self.conn.close()
