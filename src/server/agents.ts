import {
  AllowedAction,
  DeployEvent,
  DiagnosisOutput,
  EvidenceItem,
  Incident,
  InvestigationStep,
  KnowledgeEntry,
  LogEntry,
  MetricPoint,
  RemediationPlan,
  RemediationStep,
  RiskLevel,
  ServiceName,
  VerificationResult,
} from '../shared/types.js';
import { KnowledgeBase } from './knowledge.js';
import { LLMProvider } from './llm.js';
import { ALLOWED_ACTIONS, effectiveRiskLevel, redactSecrets } from './safety.js';
import { SERVICE_CONFIGS, SERVICE_NAMES } from './sandbox.js';

export interface InvestigationContext {
  metricsByService: Record<ServiceName, MetricPoint[]>;
  redactedLogs: Array<{ service: ServiceName; level: string; message: string; timestamp: number }>;
  recentDeploys: DeployEvent[];
  similarIncidents: KnowledgeEntry[];
  dependencyGraph: Record<ServiceName, ServiceName[]>;
}

export class InvestigatorAgent {
  public investigate(
    incident: Incident,
    allMetrics: Record<ServiceName, MetricPoint[]>,
    allLogs: LogEntry[],
    deploys: DeployEvent[],
    kb: KnowledgeBase
  ): { trace: InvestigationStep[]; context: InvestigationContext } {
    const now = Date.now();
    const trace: InvestigationStep[] = [];
    const targetServices = Array.from(new Set([incident.rootCauseService, ...incident.affectedServices]));

    // Tool 1: get_metrics(service, window)
    const metricsSummary: Record<string, unknown> = {};
    const metricsByService = {} as Record<ServiceName, MetricPoint[]>;
    for (const svc of SERVICE_NAMES) {
      const slice = (allMetrics[svc] || []).slice(-12);
      metricsByService[svc] = slice;
      const latest = slice[slice.length - 1];
      if (latest && targetServices.includes(svc)) {
        metricsSummary[svc] = {
          p95_ms: latest.latencyP95,
          err_pct: Number((latest.errorRate * 100).toFixed(1)),
          cpu_pct: latest.cpuPct,
          mem_pct: latest.memoryPct,
          db_conns: latest.dbConnections,
          avail: latest.availability,
        };
      }
    }
    trace.push({
      timestamp: now,
      tool: 'get_metrics',
      args: { services: targetServices, window: '2m' },
      resultSummary: `Collected 12-tick metric windows: ${JSON.stringify(metricsSummary)}`,
    });

    // Tool 2: search_logs(service, pattern, window) — redacts secrets/PII!
    const relevantLogs = allLogs
      .filter((l) => targetServices.includes(l.service) && (l.level === 'ERROR' || l.level === 'WARN'))
      .slice(0, 12)
      .map((l) => ({
        service: l.service,
        level: l.level,
        message: redactSecrets(l.message),
        timestamp: l.timestamp,
      }));
    trace.push({
      timestamp: now + 50,
      tool: 'search_logs',
      args: { services: targetServices, levels: ['ERROR', 'WARN'], redactPII: true },
      resultSummary: `Found ${relevantLogs.length} WARN/ERROR log lines (PII/secrets redacted).`,
    });

    // Tool 3: get_dependencies(service)
    const dependencyGraph = {} as Record<ServiceName, ServiceName[]>;
    for (const svc of SERVICE_NAMES) {
      dependencyGraph[svc] = SERVICE_CONFIGS[svc].dependencies;
    }
    trace.push({
      timestamp: now + 90,
      tool: 'get_dependencies',
      args: { root: incident.rootCauseService },
      resultSummary: `Mapped service topology: ${incident.rootCauseService} deps=[${SERVICE_CONFIGS[incident.rootCauseService].dependencies.join(', ') || 'none (leaf infrastructure)'}]`,
    });

    // Tool 4: get_recent_changes()
    const recentDeploys = deploys.filter((d) => now - d.timestamp < 1000 * 60 * 30).slice(0, 5);
    trace.push({
      timestamp: now + 130,
      tool: 'get_recent_changes',
      args: { window: '30m' },
      resultSummary:
        recentDeploys.length > 0
          ? `Found ${recentDeploys.length} recent deploy(s): ${recentDeploys.map((d) => `${d.service}:${d.fromTag}->${d.toTag}`).join(', ')}`
          : 'No deployments in last 30m.',
    });

    // Tool 5: query_similar_incidents()
    const queryText = `${incident.rootCauseService} ${incident.alerts.map((a) => `${a.metric} ${a.message}`).join(' ')} ${relevantLogs.map((l) => l.message).join(' ')}`;
    const similarIncidents = kb.querySimilar(queryText, 3);
    trace.push({
      timestamp: now + 170,
      tool: 'query_similar_incidents',
      args: { topK: 3 },
      resultSummary:
        similarIncidents.length > 0
          ? `Retrieved ${similarIncidents.length} similar KB incident(s); top match ${similarIncidents[0].incidentId} (sim=${similarIncidents[0].similarityScore})`
          : 'No closely matching historical incidents in KB.',
    });

    return {
      trace,
      context: {
        metricsByService,
        redactedLogs: relevantLogs,
        recentDeploys,
        similarIncidents,
        dependencyGraph,
      },
    };
  }
}

function verifyEvidenceAgainstData(
  evidence: EvidenceItem[],
  ctx: InvestigationContext
): EvidenceItem[] {
  const allText = [
    ...ctx.redactedLogs.map((l) => `${l.service} ${l.message}`),
    ...ctx.recentDeploys.map((d) => `${d.service} ${d.toTag} ${d.fromTag} ${d.note}`),
  ]
    .join(' ')
    .toLowerCase();

  return evidence.map((item) => {
    const srcSvc = item.source as ServiceName;
    const latest = ctx.metricsByService[srcSvc]?.slice(-1)[0];
    let verified = false;
    if (item.type === 'metric' && latest) {
      // Check if at least one numeric token or metric keyword matches real telemetry
      const nums = item.detail.match(/\d+(\.\d+)?/g) || [];
      const realVals = [
        latest.cpuPct,
        latest.memoryPct,
        latest.latencyP95,
        Number((latest.errorRate * 100).toFixed(1)),
        latest.dbConnections,
        latest.availability,
      ];
      verified =
        nums.some((n) => realVals.some((rv) => Math.abs(Number(n) - rv) <= Math.max(5, rv * 0.25))) ||
        item.detail.toLowerCase().includes(srcSvc);
    } else if (item.type === 'log') {
      const words = item.detail.toLowerCase().split(/\s+/).filter((w) => w.length > 4);
      verified = words.some((w) => allText.includes(w));
    } else if (item.type === 'deploy') {
      verified = ctx.recentDeploys.some((d) => item.detail.includes(d.toTag) || item.detail.includes(d.service));
    } else if (item.type === 'dependency') {
      verified = Boolean(SERVICE_CONFIGS[srcSvc]);
    }
    return { ...item, verified };
  });
}

export class DiagnosisAgent {
  public async diagnose(
    incident: Incident,
    ctx: InvestigationContext,
    llm: LLMProvider | null
  ): Promise<DiagnosisOutput> {
    if (llm) {
      try {
        const systemPrompt = `You are the Sentinel Diagnosis Agent (Senior SRE). Analyze the telemetry, redacted logs, dependency graph, recent deployments, and similar KB incidents.
Output strictly valid JSON with keys:
{
  "root_cause": string (concise, concrete root cause),
  "root_cause_service": one of ["api-gateway","order-service","payment-service","postgres","redis"],
  "confidence": number (0.0 to 1.0),
  "evidence": [{"type":"metric"|"log"|"deploy"|"dependency", "source": string, "detail": string}],
  "affected_services": string[],
  "blast_radius": string,
  "alternative_hypotheses": string[]
}
Cite ONLY exact metric numbers and exact log phrases present in the input context.`;

        const latestSnapshots = SERVICE_NAMES.reduce(
          (acc, s) => {
            const m = ctx.metricsByService[s]?.slice(-1)[0];
            if (m) acc[s] = m;
            return acc;
          },
          {} as Record<string, MetricPoint>
        );

        const userPrompt = JSON.stringify({
          incident_id: incident.id,
          initial_root_candidate: incident.rootCauseService,
          alerts: incident.alerts.slice(-6).map((a) => ({
            service: a.service,
            metric: a.metric,
            value: a.value,
            baseline: a.baseline,
            zScore: a.zScore,
            severity: a.severity,
            message: a.message,
          })),
          latest_metrics: latestSnapshots,
          redacted_logs: ctx.redactedLogs.slice(0, 8),
          recent_deploys: ctx.recentDeploys,
          dependency_graph: ctx.dependencyGraph,
          similar_kb_incidents: ctx.similarIncidents.map((k) => ({
            id: k.incidentId,
            rootCauseService: k.rootCauseService,
            diagnosis: k.diagnosis,
            actionTaken: k.actionTaken,
          })),
        });

        const { data, providerUsed } = await llm.generateJson<DiagnosisOutput>(
          { systemPrompt, userPrompt },
          (raw) => {
            const obj = raw as Record<string, unknown>;
            if (!obj || typeof obj.root_cause !== 'string') throw new Error('Missing root_cause');
            const rcs = String(obj.root_cause_service || incident.rootCauseService) as ServiceName;
            if (!SERVICE_CONFIGS[rcs]) throw new Error(`Invalid root_cause_service: ${rcs}`);
            const rawEv = Array.isArray(obj.evidence) ? obj.evidence : [];
            const evidence: EvidenceItem[] = rawEv.slice(0, 6).map((e) => {
              const ev = e as Record<string, unknown>;
              return {
                type: (['metric', 'log', 'deploy', 'dependency'].includes(String(ev.type))
                  ? String(ev.type)
                  : 'metric') as EvidenceItem['type'],
                source: String(ev.source || rcs),
                detail: String(ev.detail || ''),
                verified: false,
              };
            });
            return {
              root_cause: obj.root_cause,
              root_cause_service: rcs,
              confidence: Math.max(0.1, Math.min(0.99, Number(obj.confidence ?? 0.85))),
              evidence: verifyEvidenceAgainstData(evidence, ctx),
              affected_services: Array.isArray(obj.affected_services)
                ? (obj.affected_services.filter((s) => Boolean(SERVICE_CONFIGS[s as ServiceName])) as ServiceName[])
                : incident.affectedServices,
              blast_radius: String(obj.blast_radius || `${incident.affectedServices.length} service(s) impacted`),
              alternative_hypotheses: Array.isArray(obj.alternative_hypotheses)
                ? obj.alternative_hypotheses.map(String).slice(0, 3)
                : [],
              providerUsed: `${llm.name}/${llm.model}`,
            };
          }
        );

        if (data.evidence.length > 0) {
          return data;
        }
      } catch {
        // Fall through cleanly to deterministic rule-based diagnosis for resilience
      }
    }

    return this.deterministicDiagnose(incident, ctx);
  }

  public deterministicDiagnose(incident: Incident, ctx: InvestigationContext): DiagnosisOutput {
    const rootSvc = incident.rootCauseService;
    const latest = ctx.metricsByService[rootSvc]?.slice(-1)[0];
    const svcLogs = ctx.redactedLogs.filter((l) => l.service === rootSvc);
    const recentDeploy = ctx.recentDeploys.find((d) => d.service === rootSvc && Date.now() - d.timestamp < 1000 * 60 * 10);

    const evidence: EvidenceItem[] = [];
    let rootCause = `Anomaly detected in ${rootSvc}`;
    let confidence = 0.88;
    const alts: string[] = [];

    if (latest) {
      if (latest.availability === 0) {
        rootCause = `Process crash / healthcheck failure in ${rootSvc}`;
        confidence = 0.96;
        evidence.push({
          type: 'metric',
          source: rootSvc,
          detail: `${rootSvc} availability=0 (liveness /health probe failed)`,
          verified: true,
        });
        alts.push('OOMKill by container runtime cgroup limit');
      } else if (latest.dbConnections >= 90) {
        rootCause = `PostgreSQL connection pool exhaustion in ${rootSvc} causing downstream 503 cascade`;
        confidence = 0.95;
        evidence.push({
          type: 'metric',
          source: rootSvc,
          detail: `${rootSvc} dbConnections=${latest.dbConnections}/100, latencyP95=${latest.latencyP95}ms`,
          verified: true,
        });
        alts.push('Long-running analytical query holding transaction locks');
      } else if (recentDeploy && latest.errorRate >= 0.18) {
        rootCause = `Bad deployment regression on ${rootSvc} (${recentDeploy.fromTag} -> ${recentDeploy.toTag}) spiking HTTP 500 error rate`;
        confidence = 0.94;
        evidence.push({
          type: 'deploy',
          source: rootSvc,
          detail: `Recent deploy ${recentDeploy.service} ${recentDeploy.fromTag} -> ${recentDeploy.toTag}`,
          verified: true,
        });
        evidence.push({
          type: 'metric',
          source: rootSvc,
          detail: `${rootSvc} errorRate=${(latest.errorRate * 100).toFixed(1)}%, latencyP95=${latest.latencyP95}ms`,
          verified: true,
        });
        alts.push('Upstream schema incompatibility with payment-service');
      } else if (latest.memoryPct >= 80) {
        rootCause = `Memory leak / heap exhaustion in ${rootSvc} driving GC pauses and tail latency`;
        confidence = 0.91;
        evidence.push({
          type: 'metric',
          source: rootSvc,
          detail: `${rootSvc} memoryPct=${latest.memoryPct}%, latencyP95=${latest.latencyP95}ms`,
          verified: true,
        });
        alts.push('Unbounded in-memory session cache growth');
      } else if (latest.cpuPct >= 82) {
        rootCause = `Resource exhaustion (CPU saturation) in ${rootSvc} degrading request latency`;
        confidence = 0.92;
        evidence.push({
          type: 'metric',
          source: rootSvc,
          detail: `${rootSvc} cpuPct=${latest.cpuPct}%, latencyP95=${latest.latencyP95}ms`,
          verified: true,
        });
        alts.push('Traffic spike exceeding single-pod concurrency limit');
      } else if (latest.latencyP95 >= 250) {
        rootCause = `Handler latency spike in ${rootSvc} causing upstream queue buildup`;
        confidence = 0.87;
        evidence.push({
          type: 'metric',
          source: rootSvc,
          detail: `${rootSvc} latencyP95=${latest.latencyP95}ms, errorRate=${(latest.errorRate * 100).toFixed(1)}%`,
          verified: true,
        });
        alts.push('Downstream network congestion or thread-pool starvation');
      }
    }

    if (svcLogs.length > 0) {
      evidence.push({
        type: 'log',
        source: rootSvc,
        detail: svcLogs[0].message,
        verified: true,
      });
    }

    if (incident.affectedServices.length > 1) {
      evidence.push({
        type: 'dependency',
        source: rootSvc,
        detail: `Cascading impact observed on ${incident.affectedServices.filter((s) => s !== rootSvc).join(', ')}`,
        verified: true,
      });
    }

    return {
      root_cause: rootCause,
      root_cause_service: rootSvc,
      confidence,
      evidence,
      affected_services: incident.affectedServices,
      blast_radius: `${incident.affectedServices.length} service(s) affected: ${incident.affectedServices.join(' -> ')}`,
      alternative_hypotheses: alts.length > 0 ? alts : ['Transient burst traffic spike'],
      providerUsed: 'deterministic-playbook-v1',
    };
  }
}

export class RemediationAgent {
  public async plan(
    incident: Incident,
    diagnosis: DiagnosisOutput,
    ctx: InvestigationContext,
    llm: LLMProvider | null,
    options?: { previousFailedActions?: AllowedAction[]; retryCount?: number }
  ): Promise<RemediationPlan> {
    const failedActions = options?.previousFailedActions || [];

    if (llm) {
      try {
        const systemPrompt = `You are the Sentinel Remediation Agent. Propose a safe, minimal remediation plan using ONLY these whitelisted actions:
${Object.entries(ALLOWED_ACTIONS)
  .map(([k, v]) => `- ${k} (default risk: ${v.defaultRisk}): ${v.description}`)
  .join('\n')}
Targets MUST be one of: ["api-gateway","order-service","payment-service","postgres","redis"].
Do NOT repeat previously failed actions: ${JSON.stringify(failedActions)}.
Output strictly valid JSON:
{
  "steps": [{"action": string, "target": string, "parameters": object, "risk_level": "low"|"medium"|"high", "description": string}],
  "overall_risk": "low"|"medium"|"high",
  "expected_outcome": string,
  "rollback_plan": string,
  "requires_approval": boolean,
  "reasoning": string
}`;
        const userPrompt = JSON.stringify({
          diagnosis,
          previous_failed_actions: failedActions,
          retry_count: options?.retryCount || 0,
          recent_deploys: ctx.recentDeploys,
          similar_kb_fixes: ctx.similarIncidents.map((k) => ({
            actionTaken: k.actionTaken,
            outcome: k.outcome,
          })),
        });

        const { data, providerUsed } = await llm.generateJson<RemediationPlan>(
          { systemPrompt, userPrompt },
          (raw) => {
            const obj = raw as Record<string, unknown>;
            const rawSteps = Array.isArray(obj.steps) ? obj.steps : [];
            if (rawSteps.length === 0) throw new Error('Empty remediation steps');
            const steps: RemediationStep[] = rawSteps.map((s) => {
              const stepObj = s as Record<string, unknown>;
              const action = String(stepObj.action) as AllowedAction;
              const target = String(stepObj.target) as ServiceName;
              if (!(action in ALLOWED_ACTIONS)) throw new Error(`Disallowed action ${action}`);
              if (!SERVICE_CONFIGS[target]) throw new Error(`Invalid target ${target}`);
              const effRisk = effectiveRiskLevel(action, target);
              return {
                action,
                target,
                parameters: (stepObj.parameters as Record<string, string | number>) || {},
                risk_level: effRisk,
                description: String(stepObj.description || `${action} on ${target}`),
              };
            });

            // Reject if LLM repeated an already-failed action on retry
            if (failedActions.length > 0 && steps.every((s) => failedActions.includes(s.action))) {
              throw new Error('Proposed action already failed previously');
            }

            const maxRisk: RiskLevel = steps.some((s) => s.risk_level === 'high')
              ? 'high'
              : steps.some((s) => s.risk_level === 'medium')
              ? 'medium'
              : 'low';

            return {
              steps,
              overall_risk: maxRisk,
              expected_outcome: String(obj.expected_outcome || 'Service returns to baseline p95 and error rate.'),
              rollback_plan: String(obj.rollback_plan || 'Revert replica count or image tag if verification fails.'),
              requires_approval: maxRisk !== 'low',
              reasoning: String(obj.reasoning || 'Selected lowest-risk whitelisted action matching diagnosis.'),
              providerUsed: `${llm.name}/${llm.model}`,
            };
          }
        );
        return data;
      } catch {
        // Fallback to deterministic playbook
      }
    }

    return this.deterministicPlan(incident, diagnosis, ctx, failedActions);
  }

  public deterministicPlan(
    incident: Incident,
    diagnosis: DiagnosisOutput,
    ctx: InvestigationContext,
    failedActions: AllowedAction[] = []
  ): RemediationPlan {
    const target = diagnosis.root_cause_service;
    const rcLower = diagnosis.root_cause.toLowerCase();
    const svcCfg = SERVICE_CONFIGS[target];
    let steps: RemediationStep[] = [];
    let expectedOutcome = `Restore ${target} p95 latency (<60ms) and error rate (<1%).`;
    let rollbackPlan = `Revert ${target} to previous container state if verification degrades.`;
    let reasoning = '';

    // Alternative strategy when restart already failed (Scenario C)
    if (failedActions.includes('restart_container')) {
      if (rcLower.includes('deploy') || ctx.recentDeploys.some((d) => d.service === target)) {
        steps = [
          {
            action: 'rollback_deploy',
            target,
            parameters: { target_tag: svcCfg.previousTag },
            risk_level: effectiveRiskLevel('rollback_deploy', target),
            description: `Roll back ${target} to previous verified tag ${svcCfg.previousTag} after restart failed to resolve`,
          },
        ];
        reasoning = 'Prior restart_container verification failed; escalating to image rollback.';
      } else {
        steps = [
          {
            action: 'scale_replicas',
            target,
            parameters: { replicas: svcCfg.replicas + 2 },
            risk_level: effectiveRiskLevel('scale_replicas', target),
            description: `Scale ${target} horizontally to ${svcCfg.replicas + 2} replicas after restart failed to clear load`,
          },
        ];
        reasoning = 'Prior restart_container verification failed; proposing horizontal scale-out as alternative strategy.';
      }
    } else if (rcLower.includes('deploy') || rcLower.includes('regression') || rcLower.includes('500')) {
      steps = [
        {
          action: 'rollback_deploy',
          target,
          parameters: { target_tag: svcCfg.previousTag },
          risk_level: effectiveRiskLevel('rollback_deploy', target),
          description: `Roll back ${target} image tag to ${svcCfg.previousTag} (medium risk — requires human approval)`,
        },
      ];
      expectedOutcome = `Eliminate HTTP 500 regression on ${target} and restore error rate below 1%.`;
      rollbackPlan = `Re-deploy previous canary tag if downstream schema issues appear.`;
      reasoning = 'Error spike correlates directly with recent deployment; image rollback is the targeted fix and requires human sign-off.';
    } else if (target === 'postgres' || rcLower.includes('connection pool') || rcLower.includes('db')) {
      steps = [
        {
          action: 'reset_db_pool',
          target: 'postgres',
          parameters: { max_idle_age_sec: 10 },
          risk_level: effectiveRiskLevel('reset_db_pool', 'postgres'),
          description: `Terminate idle/blocked PostgreSQL sessions and reset connection pool (medium risk — requires approval)`,
        },
      ];
      expectedOutcome = `Free reserved PostgreSQL slots (<40/100 connections) and clear upstream 503 timeouts.`;
      reasoning = 'DB connection exhaustion on stateful PostgreSQL requires controlled pool reset with human approval.';
    } else if (target === 'redis' && (rcLower.includes('memory') || rcLower.includes('cache'))) {
      steps = [
        {
          action: 'clear_cache',
          target: 'redis',
          parameters: { pattern: 'session:*' },
          risk_level: effectiveRiskLevel('clear_cache', 'redis'),
          description: `Flush stale cache partitions on redis`,
        },
      ];
      reasoning = 'Low-risk cache flush mitigates Redis memory pressure without dropping stateful ledger data.';
    } else {
      steps = [
        {
          action: 'restart_container',
          target,
          parameters: { graceful_timeout_sec: 10 },
          risk_level: effectiveRiskLevel('restart_container', target),
          description: `Gracefully restart stateless container ${target} to clear resource exhaustion`,
        },
      ];
      reasoning = `${target} is stateless; graceful container restart is low-risk and resolves worker CPU/memory exhaustion.`;
    }

    const overallRisk: RiskLevel = steps.some((s) => s.risk_level === 'high')
      ? 'high'
      : steps.some((s) => s.risk_level === 'medium')
      ? 'medium'
      : 'low';

    return {
      steps,
      overall_risk: overallRisk,
      expected_outcome: expectedOutcome,
      rollback_plan: rollbackPlan,
      requires_approval: overallRisk !== 'low',
      reasoning,
      providerUsed: 'deterministic-playbook-v1',
    };
  }
}

export class VerifierAgent {
  public verify(
    incident: Incident,
    recentMetrics: MetricPoint[]
  ): VerificationResult {
    const window = recentMetrics.slice(-3);
    const current = window[window.length - 1];
    const baselineP95Ms = incident.rootCauseService === 'postgres' ? 14 : 42;
    const baselineErrorRate = 0.005;
    const baselineCpuPct = 28;

    if (!current) {
      return {
        timestamp: Date.now(),
        status: 'FAILED',
        baselineP95Ms,
        currentP95Ms: 0,
        baselineErrorRate,
        currentErrorRate: 1,
        baselineCpuPct,
        currentCpuPct: 0,
        summary: `No post-action telemetry received from ${incident.rootCauseService}.`,
      };
    }

    const healthyAvail = current.availability === 1;
    const latencyOk = current.latencyP95 <= Math.max(95, baselineP95Ms * 2.4);
    const errorOk = current.errorRate <= 0.03;
    const cpuOk = current.cpuPct <= 70;
    const memOk = current.memoryPct <= 75;
    const dbOk = current.dbConnections <= 70;

    const stillSeverelyDegraded =
      !healthyAvail ||
      current.cpuPct >= 82 ||
      current.memoryPct >= 82 ||
      current.latencyP95 >= 250 ||
      current.errorRate >= 0.15 ||
      current.dbConnections >= 90;

    let status: VerificationResult['status'] = 'FAILED';
    let summary = '';

    if (healthyAvail && latencyOk && errorOk && cpuOk && memOk && dbOk) {
      status = 'RESOLVED';
      summary = `Post-recovery verification passed: ${incident.rootCauseService} p95=${current.latencyP95}ms (baseline ~${baselineP95Ms}ms), err=${(current.errorRate * 100).toFixed(2)}%, cpu=${current.cpuPct}%.`;
    } else if (!stillSeverelyDegraded) {
      status = 'PARTIAL';
      summary = `Partial stabilization on ${incident.rootCauseService}: p95=${current.latencyP95}ms, err=${(current.errorRate * 100).toFixed(1)}%, cpu=${current.cpuPct}%. Continuing observation.`;
    } else {
      status = 'FAILED';
      summary = `Verification FAILED on ${incident.rootCauseService}: p95=${current.latencyP95}ms, err=${(current.errorRate * 100).toFixed(1)}%, cpu=${current.cpuPct}%, mem=${current.memoryPct}%. Alternative strategy required.`;
    }

    return {
      timestamp: Date.now(),
      status,
      baselineP95Ms,
      currentP95Ms: current.latencyP95,
      baselineErrorRate,
      currentErrorRate: current.errorRate,
      baselineCpuPct,
      currentCpuPct: current.cpuPct,
      summary,
    };
  }
}
