# AI Architecture, Prompts, Guardrails, and Evaluations

## 1. Swappable LLM Provider Interface

Project Sentinel abstracts all LLM inference behind `LLMProvider` (`src/server/llm.ts` and `sentinel/agents/llm_provider.py`):

- **Anthropic Claude (`AnthropicProvider`)**: Uses `ANTHROPIC_API_KEY` and configurable `LLM_MODEL` (default `claude-sonnet-4-20250514`).
- **Google Gemini (`GeminiProvider`)**: Uses server-side `GEMINI_API_KEY` via `@google/genai` (`gemini-4-hydrogen`) when `LLM_PROVIDER=gemini` or `auto`.
- **Deterministic Playbook Fallback**: If external LLM keys are absent, rate-limited, or return invalid JSON after retry, Sentinel falls back to deterministic SRE playbooks so recovery never stalls during an outage.

## 2. Agent Roles & Tooling

| Agent | Inputs | Tools / Constraints | Structured Output |
| :--- | :--- | :--- | :--- |
| **Investigator** | Correlated incident, alerts | `get_metrics`, `search_logs`, `get_dependencies`, `get_recent_changes`, `query_similar_incidents` | Redacted evidence bundle |
| **Diagnosis** | Evidence bundle + KB matches | JSON schema validation + evidence verification against raw metrics/logs | `{root_cause, root_cause_service, confidence, evidence[], affected_services[], blast_radius, alternative_hypotheses[]}` |
| **Remediation** | Diagnosis + failed prior actions | Constrained strictly to `ALLOWED_ACTIONS` whitelist | `{steps[], overall_risk, expected_outcome, rollback_plan, requires_approval, reasoning}` |
| **Verifier** | Post-action metric window | Deterministic baseline comparison (no LLM hallucination risk) | `{status: RESOLVED|PARTIAL|FAILED, summary}` |

## 3. RAG Knowledge Base

Resolved incidents (`symptoms`, `diagnosis`, `action_taken`, `outcome`) are indexed in the Knowledge Base (`src/server/knowledge.ts`, `sentinel/knowledge/kb.py`) and queried via cosine vector similarity (`query_similar_incidents`) on every new incident so past fixes inform new diagnoses and plans.

## 4. Safety & Responsible AI Guardrails

- **No Arbitrary Shell Execution**: The LLM cannot generate bash commands or Docker CLI strings; it emits structured action requests from a 6-action whitelist.
- **Target Allowlist**: Containers must carry `sentinel.managed=true`.
- **Risk-Tiered Human-in-the-Loop**: Low-risk stateless actions (`restart_container`, `clear_cache`) may auto-execute only when `AUTO_HEAL=true`. Medium/high-risk actions (`rollback_deploy`, `scale_replicas`, `reset_db_pool`, `isolate_service`, or restarting stateful `postgres`) require explicit human approval via the dashboard.
- **PII & Secret Redaction**: `redactSecrets()` strips API keys (`sk_live_*`), Bearer tokens, passwords, and email addresses before logs leave the control plane.
- **Schema Validation & Retry**: All LLM JSON responses are validated; malformed outputs trigger one automatic retry before falling back deterministically.
- **Rate Limits, Cooldowns, Dry-Run, Kill Switch**: Configurable per-hour action caps, per-service cooldowns, dry-run simulation, and an immediate global kill switch.

## 5. Evaluation Methodology

Run `python3 -m sentinel.evals` (or open the **Evaluations** tab in the dashboard) to execute 12 labeled failure scenarios comparing **Sentinel AI Multi-Agent** against a **Rule-Based Threshold Baseline** across:
- Root-cause accuracy
- Evidence faithfulness (programmatic check that cited log lines and metrics exist in collected telemetry)
- Remediation correctness
- Time-to-detect (TTD), time-to-diagnose (TTDiag), and MTTR
- False-positive rate and unsafe-action rate (enforced at `0.0%`).
