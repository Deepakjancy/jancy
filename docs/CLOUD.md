# Cloud Deployment, Reliability, Scalability & FinOps

## 1. Deployment Options

### Option A: Single-Service Cloud Run / Render (Live Dashboard + Sandbox)
The full-stack Node/Express + WebSocket + React application builds into a single deployable artifact on port `3000` (or `$PORT`):

```bash
npm install
npm run build
NODE_ENV=production npm start
```

Render blueprint is included at `sentinel/deploy/render.yaml`.

### Option B: Multi-Container Docker Compose (Python FastAPI + Microservices)
For local or VM deployment (e.g., AWS EC2) with the full Python 3.11 + FastAPI + PostgreSQL + Redis + Docker SDK recovery executor:

```bash
cp .env.example .env
docker compose up -d --build
```

All sandbox containers carry `sentinel.managed: "true"` labels in `docker-compose.yml` so the Docker SDK executor verifies ownership before issuing `restart` or `stop` calls.

## 2. Reliability & Self-Failure Handling

How Project Sentinel handles its **own** failures:
- **LLM Outage / Malformed Output**: If Anthropic or Gemini APIs time out, hit rate limits, or fail JSON schema validation after retry, `DiagnosisAgent` and `RemediationAgent` seamlessly fall back to deterministic SRE playbooks.
- **Alert Storms**: `AnomalyDetector` applies a per-service/metric cooldown window (`SERVICE_COOLDOWN_SECONDS`) and groups cascading symptoms into one incident via `CorrelationEngine`.
- **Runaway Automation**: `SafetyValidator` enforces `MAX_ACTIONS_PER_HOUR`, per-service action cooldowns, and a one-click global `KILL_SWITCH`.
- **Ineffective Fixes**: `VerifierAgent` refuses to mark an incident closed until post-action metrics match baseline; failed verifications trigger alternative strategies (up to 2 retries) and escalate to humans.

## 3. Scalability

- **Telemetry Storage**: Dev uses SQLite (`sentinel.db`); production swaps `DATABASE_URL` to managed PostgreSQL with time-partitioned metric retention.
- **Stateless Control Plane**: Collector polling and agent orchestration can be horizontally partitioned by service namespace when backed by shared PostgreSQL + Redis pub/sub for WebSocket fan-out.

## 4. Cost & FinOps Decisions

- **Statistical First, LLM Second**: Non-LLM statistical anomaly detection (`Z-score`, `EWMA`, `MAD`, `IsolationForest`) filters 100% of normal traffic for zero token cost; LLMs are invoked **only** when a correlated incident is opened.
- **Built-in Rightsizing Advisor**: The FinOps panel continuously evaluates rolling CPU/memory utilization against container limits to flag idle or over-provisioned services (e.g. `redis` at <15% utilization) with actionable monthly savings estimates.
