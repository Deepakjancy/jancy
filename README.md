# Project Sentinel — Autonomous Operations System (TRIVORA 2026)

Project Sentinel is an AI-powered Autonomous Operations (AIOps) platform that closes the full operational loop:

**Detect -> Investigate -> Diagnose -> Recommend -> Approve -> Execute -> Verify -> Record/Learn**

It combines non-LLM statistical/ML anomaly detection, dependency-graph alert correlation, an LLM-agnostic multi-agent reasoning pipeline, strict safety guardrails, deterministic container recovery, post-action verification, RAG incident memory, FinOps rightsizing, and an interactive dark operations dashboard.

---

## Project Structure

```text
├── server.ts                  # Live Express + WebSocket + Vite full-stack server (port 3000)
├── src/
│   ├── shared/types.ts        # Shared TypeScript domain schemas
│   ├── server/                # Live autonomous loop (sandbox, detector, correlator, agents, safety, evals)
│   └── components/            # React + Tailwind + Recharts ops dashboard (7 views)
├── sentinel/                  # Python 3.11 + FastAPI + Docker SDK implementation
│   ├── api/main.py            # FastAPI + WebSocket control plane
│   ├── collector/             # Async httpx /metrics & /health poller
│   ├── detector/              # Rolling Z-score, EWMA, MAD, IsolationForest, linear forecasting
│   ├── correlation/           # NetworkX dependency-graph correlator & priority scorer
│   ├── agents/                # Swappable LLMProvider (Anthropic/Gemini) + multi-agent pipeline
│   ├── safety/                # Whitelist, risk tiers, PII/secret redactor, cooldowns, kill switch
│   ├── executor/              # Deterministic Docker SDK recovery executor
│   ├── knowledge/             # RAG incident knowledge base
│   ├── evals/                 # `python3 -m sentinel.evals` 12-scenario benchmark suite
│   ├── demo_services/         # FastAPI demo microservices (/health, /metrics, /inject)
│   ├── db/                    # SQLite / PostgreSQL persistence
│   ├── deploy/                # Dockerfiles & Render deployment blueprint
│   └── tests/                 # Unit tests for detector, safety, executor, and correlation
├── scripts/
│   ├── demo_walkthrough.py    # Automated walkthrough script (Scenarios A, B, D)
│   └── seed_data.py           # Database seed script
├── docs/                      # ARCHITECTURE.md, AI.md, CLOUD.md, DISCLOSURES.md
├── docker-compose.yml
├── Makefile
└── .env.example
```

---

## Quick Start

### 1. Run the Live Interactive Platform (Dashboard + Autonomous Engine)

```bash
cp .env.example .env
npm install
npm run dev
```

Open `http://localhost:3000` to access the live Project Sentinel Operations Console.

### 2. Run Python Unit Tests & Evaluation Suite

```bash
# Run unit tests (detector, safety validator, executor, correlation)
make test

# Run the 12-scenario AI vs. Baseline evaluation benchmark
make evals
```

### 3. Run with Docker Compose (Full Python + Microservice Containers)

```bash
make docker-up
```

---

## Environment Variables

See `.env.example` for all supported variables:
- `LLM_PROVIDER`: `auto` | `anthropic` | `gemini`
- `ANTHROPIC_API_KEY`: Optional Anthropic Claude key
- `GEMINI_API_KEY`: Optional Gemini API key (automatically injected in AI Studio)
- `LLM_MODEL`: Model override (e.g. `claude-sonnet-4-20250514` or `gemini-4-hydrogen`)
- `AUTO_HEAL`: `true` enables autonomous execution for low-risk stateless actions (`restart_container`, `clear_cache`)
- `DRY_RUN`: `true` logs validated actions without mutating containers
- `MAX_ACTIONS_PER_HOUR`, `SERVICE_COOLDOWN_SECONDS`, `VERIFICATION_WINDOW_SECONDS`

---

## Reproducible Demo Walkthrough (Scenarios A–D)

You can trigger all four scenarios directly in the **Chaos Panel** tab of the dashboard or run `make demo` while the server is running:

1. **Scenario A (Autonomous Self-Healing)**: Injects `cpu_hog` in `order-service`. Detector fires -> Correlator opens incident -> Investigator reads redacted logs & metrics -> Diagnosis identifies resource exhaustion with verified evidence -> Low-risk `restart_container` auto-executes -> Verifier confirms p95 latency returns to baseline -> Incident closes & writes to Knowledge Base.
2. **Scenario B (Approval-Gated Rollback)**: Injects `bad_deploy` in `payment-service`. Error rate spikes -> Diagnosis links HTTP 500s to recent tag -> Remediation proposes `rollback_deploy` (medium risk) -> Safety Validator pauses execution at `AWAITING_APPROVAL` -> Click **Approve & Execute** on the Incidents page -> Verifier confirms recovery.
3. **Scenario C (Verification Failure & Escalation)**: Injects a persistent `cpu_hog` in `order-service`. Low-risk restart auto-executes -> Verifier detects fault persists and flags `FAILED` -> Remediation Agent proposes horizontal `scale_replicas` -> Escalates to human approval.
4. **Scenario D (Cascading Dependency Correlation)**: Injects `db_exhaustion` in `postgres`. Downstream `payment-service`, `order-service`, and `api-gateway` emit 503 timeouts -> Dependency-graph Correlator groups all alerts into **one** incident and pins `postgres` as the root cause.
