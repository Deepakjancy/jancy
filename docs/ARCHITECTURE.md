# Project Sentinel — System Architecture

Project Sentinel closes the autonomous operations loop from telemetry collection through verified recovery and continuous learning:

```
Detect -> Investigate -> Diagnose -> Recommend -> Approve -> Execute -> Verify -> Record/Learn
```

## Architecture Diagram (Mermaid)

```mermaid
flowchart LR
    subgraph Sandbox["Controlled Microservice Sandbox"]
        GW[api-gateway] --> ORD[order-service]
        GW --> RED[redis]
        ORD --> PAY[payment-service]
        ORD --> RED
        PAY --> PG[postgres]
    end

    COL[Collector<br/>/metrics /health logs] -->|2s ticks| DET[Anomaly Detector<br/>Z-Score · EWMA · MAD · IsolationForest]
    DET -->|Debounced Alerts| COR[Correlation Engine<br/>NetworkX Dependency Graph]
    COR -->|Prioritized Incident| INV[Investigator Agent<br/>Metrics · Redacted Logs · Deploys · KB]
    KB[(Knowledge Base<br/>RAG Vector Store)] <--> INV
    INV --> DIAG[Diagnosis Agent<br/>Structured JSON + Evidence Verification]
    DIAG --> REM[Remediation Agent<br/>Whitelisted Action Planner]
    REM --> SAFE{Safety Validator<br/>Allowlist · Risk Tiers · Cooldown · Kill Switch}
    SAFE -->|Low Risk + AUTO_HEAL| EXEC[Deterministic Executor<br/>Docker SDK / Sandbox]
    SAFE -->|Medium / High Risk| HITL[Human Approval Gate<br/>Dashboard Approve / Reject]
    HITL -->|Approved| EXEC
    EXEC --> VER[Verifier Agent<br/>Post-Action Baseline Check]
    VER -->|RESOLVED| KB
    VER -->|FAILED| REM
    VER -->|Max Retries Exceeded| ESC[Human Escalation]
    EXEC --> AUD[(Immutable Audit Log)]
```

## Closed-Loop Data Flow

1. **Collector**: Polls `/metrics` and `/health` across `api-gateway`, `order-service`, `payment-service`, `postgres`, and `redis`, capturing p50/p95 latency, error rate, CPU, memory, request rate, DB connections, and structured JSON logs.
2. **Anomaly Detector (Non-LLM)**: Evaluates each metric point against a 24-tick rolling window using Z-score, EWMA, MAD, multi-feature Isolation scoring, and linear trend forecasting. A per-service/metric cooldown prevents alert storms.
3. **Correlation Engine**: Traverses the service dependency graph (`api-gateway -> order-service -> payment-service -> postgres`, plus `redis`) to group time-proximate cascading alerts into a single incident and re-attribute root cause upstream.
4. **Investigator Agent**: Runs deterministic tool calls (`get_metrics`, `search_logs` with PII/secret redaction, `get_dependencies`, `get_recent_changes`, `query_similar_incidents`).
5. **Diagnosis Agent**: Produces structured JSON (`root_cause`, `confidence`, `evidence[]`, `affected_services[]`, `blast_radius`, `alternative_hypotheses[]`) and verifies every evidence citation against actual collected telemetry.
6. **Remediation Agent**: Proposes a ranked remediation plan constrained strictly to the permitted action whitelist (`restart_container`, `clear_cache`, `scale_replicas`, `reset_db_pool`, `rollback_deploy`, `isolate_service`).
7. **Safety Validator & Deterministic Executor**: Enforces target allowlists (`sentinel.managed=true`), risk tiers, rate limits, cooldowns, dry-run mode, and the global kill switch before mutating any container.
8. **Verifier Agent & Knowledge Base**: Observes post-action metrics over the verification window. On `RESOLVED`, stores the incident in the RAG Knowledge Base; on `FAILED`, prompts the Remediation Agent for an alternative strategy (up to 2 retries) before escalating to a human SRE.
