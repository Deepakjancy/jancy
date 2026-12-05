"""Seed script populating SQLite database with historical KB incidents and audit records."""

from __future__ import annotations

from sentinel.db.database import IncidentStore
from sentinel.knowledge.kb import IncidentKnowledgeBase


def main() -> None:
    store = IncidentStore("sentinel.db")
    kb = IncidentKnowledgeBase()
    for rec in kb.records:
        store.save_incident(
            rec.incident_id,
            rec.title,
            rec.outcome,
            "high",
            95.0,
            rec.root_cause_service,
            {
                "symptoms": rec.symptoms,
                "diagnosis": rec.diagnosis,
                "action_taken": rec.action_taken,
                "resolution_time_sec": rec.resolution_time_sec,
            },
        )
        store.record_audit(
            actor="seed-script",
            event_type="VERIFICATION",
            redacted_input=rec.symptoms,
            result=f"Seeded resolved incident {rec.incident_id}",
            incident_id=rec.incident_id,
            target=rec.root_cause_service,
            action=rec.action_taken,
            risk_level="low",
            approval_status="AUTO_APPROVED",
        )
    store.close()
    print(f"Seeded {len(kb.records)} historical incidents into sentinel.db.")


if __name__ == "__main__":
    main()
