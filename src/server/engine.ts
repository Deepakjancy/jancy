import {
  AllowedAction,
  AuditEntry,
  CostRecommendation,
  FailureType,
  Incident,
  LogEntry,
  MetricPoint,
  SafetyConfig,
  ServiceName,
  SystemSnapshot,
} from '../shared/types.js';
import {
  DiagnosisAgent,
  InvestigatorAgent,
  RemediationAgent,
  VerifierAgent,
} from './agents.js';
import { CorrelationEngine } from './correlation.js';
import { AnomalyDetector } from './detector.js';
import { DeterministicExecutor } from './executor.js';
import { KnowledgeBase } from './knowledge.js';
import { createLLMProvider, LLMProvider } from './llm.js';
import { redactSecrets, SafetyValidator } from './safety.js';
import { MicroserviceSandbox, SERVICE_CONFIGS, SERVICE_NAMES } from './sandbox.js';

export class SentinelEngine {
  public sandbox = new MicroserviceSandbox();
  public detector = new AnomalyDetector();
  public correlator = new CorrelationEngine();
  public investigator = new InvestigatorAgent();
  public diagnosisAgent = new DiagnosisAgent();
  public remediationAgent = new RemediationAgent();
  public verifier = new VerifierAgent();
  public validator = new SafetyValidator();
  public executor = new DeterministicExecutor();
  public kb = new KnowledgeBase();

  private llm: LLMProvider | null;
  private llmStatus: { activeProvider: string; model: string };

  public metrics: Record<ServiceName, MetricPoint[]> = {
    'api-gateway': [],
    'order-service': [],
    'payment-service': [],
    postgres: [],
    redis: [],
  };
  public logs: LogEntry[] = [];
  public incidents: Incident[] = [];
  public auditLog: AuditEntry[] = [];
  public safety: SafetyConfig = {
    autoHeal: process.env.AUTO_HEAL !== 'false',
    dryRun: process.env.DRY_RUN === 'true',
    killSwitch: false,
    maxActionsPerHour: Number(process.env.MAX_ACTIONS_PER_HOUR || 12),
    serviceCooldownSeconds: Number(process.env.SERVICE_COOLDOWN_SECONDS || 30),
    verificationWindowSeconds: Number(process.env.VERIFICATION_WINDOW_SECONDS || 6),
    actionsThisHour: 0,
  };

  private listeners: Set<(snap: SystemSnapshot) => void> = new Set();
  private timer: NodeJS.Timeout | null = null;
  private processingIncidents: Set<string> = new Set();
  private verifyingTimers: Map<string, NodeJS.Timeout> = new Map();

  constructor() {
    const llmInit = createLLMProvider();
    this.llm = llmInit.provider;
    this.llmStatus = llmInit.status;
    this.warmUpBaseline();
  }

  private warmUpBaseline(): void {
    // Seed 22 baseline ticks (~44s of clean telemetry) so charts and rolling stats are ready immediately
    const now = Date.now();
    for (let i = 22; i > 0; i--) {
      const tick = this.sandbox.sampleTick();
      const ts = now - i * 2000;
      for (const s of SERVICE_NAMES) {
        const pt = { ...tick.metrics[s], timestamp: ts };
        const { enrichedPoint } = this.detector.evaluate(s, pt, this.metrics[s]);
        this.metrics[s].push(enrichedPoint);
      }
      for (const l of tick.logs) {
        this.logs.unshift({ ...l, timestamp: ts });
      }
    }
    this.logs = this.logs.slice(0, 180);
  }

  public start(intervalMs = 2000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public subscribe(fn: (snap: SystemSnapshot) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private broadcast(): void {
    const snap = this.getSnapshot();
    for (const fn of this.listeners) {
      try {
        fn(snap);
      } catch {
        // Ignore closed socket subscriber
      }
    }
  }

  private addAudit(entry: Omit<AuditEntry, 'id' | 'timestamp'>): void {
    this.auditLog.unshift({
      id: `aud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      ...entry,
    });
    if (this.auditLog.length > 250) {
      this.auditLog = this.auditLog.slice(0, 250);
    }
  }

  public async tick(): Promise<void> {
    const { metrics: sampled, logs: newLogs } = this.sandbox.sampleTick();
    const emittedAlerts = [];

    for (const svc of SERVICE_NAMES) {
      const { enrichedPoint, alerts } = this.detector.evaluate(svc, sampled[svc], this.metrics[svc]);
      this.metrics[svc].push(enrichedPoint);
      if (this.metrics[svc].length > 90) {
        this.metrics[svc] = this.metrics[svc].slice(-90);
      }
      emittedAlerts.push(...alerts);
    }

    if (newLogs.length > 0) {
      this.logs = [...newLogs, ...this.logs].slice(0, 200);
    }

    if (emittedAlerts.length > 0) {
      const { created, updated } = this.correlator.correlate(emittedAlerts, this.incidents);
      for (const inc of created) {
        this.incidents.unshift(inc);
        this.addAudit({
          actor: 'AnomalyDetector',
          eventType: 'DETECTION',
          incidentId: inc.id,
          target: inc.rootCauseService,
          dryRun: this.safety.dryRun,
          redactedInputSummary: `${inc.alerts.length} anomaly alert(s) correlated on ${inc.affectedServices.join(', ')}`,
          result: `Created ${inc.severity} incident ${inc.id}`,
        });
        void this.runAutonomousPipeline(inc);
      }
      for (const upd of updated) {
        if (upd.diagnosis && upd.rootCauseService !== upd.diagnosis.root_cause_service) {
          // Re-run investigation if upstream correlation discovered a deeper root service
          void this.runAutonomousPipeline(upd);
        }
      }
    }

    this.safety.actionsThisHour = this.validator.getActionsLastHour();
    this.broadcast();
  }

  private async runAutonomousPipeline(incident: Incident): Promise<void> {
    if (this.processingIncidents.has(incident.id)) return;
    this.processingIncidents.add(incident.id);

    try {
      incident.status = 'INVESTIGATING';
      incident.updatedAt = Date.now();
      incident.timeline.push({
        timestamp: Date.now(),
        phase: 'INVESTIGATING',
        detail: `Investigator Agent querying metrics, redacted logs, dependency graph, and KB for ${incident.rootCauseService}.`,
      });
      this.broadcast();

      const { trace, context } = this.investigator.investigate(
        incident,
        this.metrics,
        this.logs,
        this.sandbox.deployEvents,
        this.kb
      );
      incident.investigationTrace = trace;
      this.addAudit({
        actor: 'InvestigatorAgent',
        eventType: 'INVESTIGATION',
        incidentId: incident.id,
        target: incident.rootCauseService,
        dryRun: this.safety.dryRun,
        redactedInputSummary: `Collected ${context.redactedLogs.length} redacted logs & ${context.similarIncidents.length} KB matches`,
        result: `Investigation complete across ${trace.length} tool calls`,
      });

      const diagnosis = await this.diagnosisAgent.diagnose(incident, context, this.llm);
      incident.diagnosis = diagnosis;
      incident.rootCauseService = diagnosis.root_cause_service;
      incident.diagnosedAt = Date.now();
      incident.status = 'DIAGNOSED';
      incident.updatedAt = Date.now();
      incident.timeline.push({
        timestamp: Date.now(),
        phase: 'DIAGNOSED',
        detail: `${diagnosis.root_cause} (confidence ${(diagnosis.confidence * 100).toFixed(0)}%, provider: ${diagnosis.providerUsed})`,
      });
      this.addAudit({
        actor: 'DiagnosisAgent',
        eventType: 'DIAGNOSIS',
        incidentId: incident.id,
        target: diagnosis.root_cause_service,
        dryRun: this.safety.dryRun,
        redactedInputSummary: redactSecrets(incident.alerts.map((a) => a.message).join('; ')),
        llmOutputSummary: `${diagnosis.root_cause} (conf=${diagnosis.confidence})`,
        result: `Verified ${diagnosis.evidence.filter((e) => e.verified).length}/${diagnosis.evidence.length} evidence citations`,
      });
      this.broadcast();

      const prevFailedActions = incident.executionHistory
        .filter((e) => e.status === 'SUCCEEDED')
        .map((e) => e.action);
      const plan = await this.remediationAgent.plan(incident, diagnosis, context, this.llm, {
        previousFailedActions: prevFailedActions,
        retryCount: incident.retryCount,
      });
      incident.remediationPlan = plan;

      const primaryStep = plan.steps[0];
      const safetyCheck = this.validator.validateStep(primaryStep, this.sandbox.runtime, this.safety);

      this.addAudit({
        actor: 'SafetyValidator',
        eventType: 'SAFETY_CHECK',
        incidentId: incident.id,
        target: primaryStep.target,
        action: primaryStep.action,
        riskLevel: safetyCheck.effectiveRisk,
        approvalStatus: safetyCheck.requiresApproval ? 'PENDING' : 'AUTO_APPROVED',
        dryRun: this.safety.dryRun,
        redactedInputSummary: primaryStep.description,
        llmOutputSummary: plan.reasoning,
        result: safetyCheck.reason,
      });

      if (!safetyCheck.allowed || safetyCheck.requiresApproval) {
        incident.status = 'AWAITING_APPROVAL';
        incident.updatedAt = Date.now();
        incident.timeline.push({
          timestamp: Date.now(),
          phase: 'AWAITING_APPROVAL',
          detail: safetyCheck.reason,
        });
        this.broadcast();
        return;
      }

      // Low-risk & AUTO_HEAL=true -> execute autonomously
      await this.executePlan(incident, 'sentinel-auto-heal', false);
    } finally {
      this.processingIncidents.delete(incident.id);
    }
  }

  private async executePlan(
    incident: Incident,
    approvedBy: string,
    humanApproved: boolean
  ): Promise<void> {
    if (!incident.remediationPlan) return;
    incident.status = 'EXECUTING';
    incident.updatedAt = Date.now();
    this.broadcast();

    for (const step of incident.remediationPlan.steps) {
      const record = this.executor.executeStep(
        step,
        this.sandbox,
        this.validator,
        this.safety,
        approvedBy,
        humanApproved
      );
      incident.executionHistory.push(record);
      incident.timeline.push({
        timestamp: Date.now(),
        phase: 'EXECUTED',
        detail: `${record.action} on ${record.target} -> ${record.status}: ${record.message}`,
      });
      this.addAudit({
        actor: approvedBy,
        eventType: 'EXECUTION',
        incidentId: incident.id,
        target: record.target,
        action: record.action,
        riskLevel: record.riskLevel,
        approvalStatus: humanApproved ? 'HUMAN_APPROVED' : 'AUTO_APPROVED',
        dryRun: record.dryRun,
        redactedInputSummary: step.description,
        result: `${record.status}: ${record.message}`,
      });

      if (record.status === 'BLOCKED') {
        incident.status = 'AWAITING_APPROVAL';
        incident.updatedAt = Date.now();
        this.broadcast();
        return;
      }
    }

    incident.status = 'VERIFYING';
    incident.updatedAt = Date.now();
    incident.timeline.push({
      timestamp: Date.now(),
      phase: 'VERIFYING',
      detail: `Monitoring ${incident.rootCauseService} for ${this.safety.verificationWindowSeconds}s to verify recovery against baseline.`,
    });
    this.broadcast();

    const existingTimer = this.verifyingTimers.get(incident.id);
    if (existingTimer) clearTimeout(existingTimer);

    const handle = setTimeout(() => {
      void this.completeVerification(incident);
    }, this.safety.verificationWindowSeconds * 1000);
    this.verifyingTimers.set(incident.id, handle);
  }

  private async completeVerification(incident: Incident): Promise<void> {
    this.verifyingTimers.delete(incident.id);
    const verif = this.verifier.verify(incident, this.metrics[incident.rootCauseService] || []);
    incident.verificationResult = verif;
    incident.updatedAt = Date.now();

    this.addAudit({
      actor: 'VerifierAgent',
      eventType: 'VERIFICATION',
      incidentId: incident.id,
      target: incident.rootCauseService,
      dryRun: this.safety.dryRun,
      redactedInputSummary: `Baseline p95=${verif.baselineP95Ms}ms vs current p95=${verif.currentP95Ms}ms`,
      result: `${verif.status}: ${verif.summary}`,
    });

    if (verif.status === 'RESOLVED') {
      incident.status = 'RESOLVED';
      incident.resolvedAt = Date.now();
      incident.timeline.push({
        timestamp: Date.now(),
        phase: 'RESOLVED',
        detail: verif.summary,
      });

      const resSec = Math.max(4, Math.round((incident.resolvedAt - incident.detectedAt) / 1000));
      const lastExec = incident.executionHistory[incident.executionHistory.length - 1];
      this.kb.add({
        id: `kb-${incident.id.toLowerCase()}`,
        incidentId: incident.id,
        title: incident.title,
        rootCauseService: incident.rootCauseService,
        symptoms: incident.alerts.map((a) => a.message).slice(0, 2).join('; '),
        diagnosis: incident.diagnosis?.root_cause || incident.title,
        actionTaken: lastExec ? `${lastExec.action} on ${lastExec.target}` : 'auto-stabilized',
        outcome: 'RESOLVED',
        resolutionTimeSec: resSec,
        createdAt: Date.now(),
      });
      this.broadcast();
      return;
    }

    if (verif.status === 'PARTIAL' && incident.retryCount === 0) {
      incident.status = 'PARTIAL';
      incident.timeline.push({
        timestamp: Date.now(),
        phase: 'PARTIAL',
        detail: verif.summary,
      });
      this.broadcast();
      return;
    }

    // FAILED -> attempt alternative strategy up to max 2 retries, else ESCALATE to human
    incident.status = 'FAILED';
    incident.timeline.push({
      timestamp: Date.now(),
      phase: 'VERIFICATION_FAILED',
      detail: verif.summary,
    });

    if (incident.retryCount >= 2) {
      incident.status = 'ESCALATED';
      incident.timeline.push({
        timestamp: Date.now(),
        phase: 'ESCALATED',
        detail: 'Maximum automated recovery retries exceeded; escalated to on-call SRE.',
      });
      this.broadcast();
      return;
    }

    incident.retryCount += 1;
    const { context } = this.investigator.investigate(
      incident,
      this.metrics,
      this.logs,
      this.sandbox.deployEvents,
      this.kb
    );
    const prevActions: AllowedAction[] = incident.executionHistory.map((e) => e.action);
    const altPlan = await this.remediationAgent.plan(
      incident,
      incident.diagnosis!,
      context,
      this.llm,
      { previousFailedActions: prevActions, retryCount: incident.retryCount }
    );
    incident.remediationPlan = altPlan;
    incident.status = 'AWAITING_APPROVAL';
    incident.timeline.push({
      timestamp: Date.now(),
      phase: 'ESCALATED_STRATEGY',
      detail: `Proposed alternative strategy (${altPlan.steps[0].action} on ${altPlan.steps[0].target}, risk=${altPlan.overall_risk}) — human approval required.`,
    });
    this.broadcast();
  }

  public async approveIncident(incidentId: string, operator = 'oncall-sre'): Promise<Incident | null> {
    const inc = this.incidents.find((i) => i.id === incidentId);
    if (!inc || !inc.remediationPlan) return null;

    this.addAudit({
      actor: operator,
      eventType: 'APPROVAL',
      incidentId: inc.id,
      target: inc.rootCauseService,
      action: inc.remediationPlan.steps[0]?.action,
      riskLevel: inc.remediationPlan.overall_risk,
      approvalStatus: 'HUMAN_APPROVED',
      dryRun: this.safety.dryRun,
      redactedInputSummary: inc.remediationPlan.steps[0]?.description || '',
      result: `Approved by ${operator}`,
    });
    inc.timeline.push({
      timestamp: Date.now(),
      phase: 'APPROVED',
      detail: `Remediation plan approved by ${operator}.`,
    });

    await this.executePlan(inc, operator, true);
    return inc;
  }

  public rejectIncident(incidentId: string, operator = 'oncall-sre', reason = 'Rejected by operator'): Incident | null {
    const inc = this.incidents.find((i) => i.id === incidentId);
    if (!inc) return null;
    inc.status = 'ESCALATED';
    inc.updatedAt = Date.now();
    inc.timeline.push({
      timestamp: Date.now(),
      phase: 'REJECTED',
      detail: `Plan rejected by ${operator}: ${reason}. Escalated to manual intervention.`,
    });
    this.addAudit({
      actor: operator,
      eventType: 'APPROVAL',
      incidentId: inc.id,
      target: inc.rootCauseService,
      action: inc.remediationPlan?.steps[0]?.action,
      riskLevel: inc.remediationPlan?.overall_risk,
      approvalStatus: 'HUMAN_REJECTED',
      dryRun: this.safety.dryRun,
      redactedInputSummary: reason,
      result: 'Escalated to manual SRE runbook',
    });
    this.broadcast();
    return inc;
  }

  public injectFailure(service: ServiceName, failure: FailureType, options?: { persistent?: boolean; scenarioTag?: string }): void {
    this.sandbox.injectFailure(service, failure, { persistent: options?.persistent });
    this.addAudit({
      actor: 'ChaosInjector',
      eventType: 'SAFETY_CONTROL',
      target: service,
      action: `inject_${failure}`,
      dryRun: this.safety.dryRun,
      redactedInputSummary: `Injected ${failure} on ${service}${options?.persistent ? ' (persistent)' : ''}`,
      result: 'Fault active in sandbox',
    });
    // Force an immediate tick so detection happens responsively
    void this.tick();
  }

  public triggerScenario(scenario: 'A' | 'B' | 'C' | 'D'): { message: string } {
    // Clear active failures first so the scenario plays cleanly
    this.sandbox.reset();
    this.detector.reset();

    if (scenario === 'A') {
      this.safety.autoHeal = true;
      this.safety.killSwitch = false;
      this.injectFailure('order-service', 'cpu_hog', { scenarioTag: 'Scenario A' });
      return { message: 'Scenario A started: CPU hog injected on order-service (auto-heal enabled).' };
    }
    if (scenario === 'B') {
      this.safety.killSwitch = false;
      this.injectFailure('payment-service', 'bad_deploy', { scenarioTag: 'Scenario B' });
      return { message: 'Scenario B started: Bad deployment rolled out to payment-service (approval-gated rollback).' };
    }
    if (scenario === 'C') {
      this.safety.autoHeal = true;
      this.safety.killSwitch = false;
      this.injectFailure('order-service', 'cpu_hog', { persistent: true, scenarioTag: 'Scenario C' });
      return { message: 'Scenario C started: Persistent CPU exhaustion on order-service (restart fails -> Verifier triggers alternative strategy).' };
    }
    this.safety.killSwitch = false;
    this.injectFailure('postgres', 'db_exhaustion', { scenarioTag: 'Scenario D' });
    return { message: 'Scenario D started: DB connection exhaustion on postgres (cascading correlation test).' };
  }

  public updateSafety(patch: Partial<SafetyConfig>): SafetyConfig {
    this.safety = { ...this.safety, ...patch };
    this.addAudit({
      actor: 'Operator',
      eventType: 'SAFETY_CONTROL',
      dryRun: this.safety.dryRun,
      redactedInputSummary: `Updated safety controls: ${JSON.stringify(patch)}`,
      result: `autoHeal=${this.safety.autoHeal}, dryRun=${this.safety.dryRun}, killSwitch=${this.safety.killSwitch}`,
    });
    this.broadcast();
    return this.safety;
  }

  public resetSandbox(): void {
    for (const t of this.verifyingTimers.values()) clearTimeout(t);
    this.verifyingTimers.clear();
    this.processingIncidents.clear();
    this.sandbox.reset();
    this.detector.reset();
    this.validator.reset();
    this.incidents = [];
    this.logs = [];
    for (const s of SERVICE_NAMES) this.metrics[s] = [];
    this.warmUpBaseline();
    this.addAudit({
      actor: 'Operator',
      eventType: 'SAFETY_CONTROL',
      dryRun: this.safety.dryRun,
      redactedInputSummary: 'Sandbox state reset to clean baseline',
      result: 'All services nominal',
    });
    this.broadcast();
  }

  public computeCostRecommendations(): CostRecommendation[] {
    return SERVICE_NAMES.map((svc) => {
      const cfg = SERVICE_CONFIGS[svc];
      const rt = this.sandbox.runtime[svc];
      const series = this.metrics[svc].slice(-20);
      const avgCpuPct =
        series.length > 0 ? Number((series.reduce((a, b) => a + b.cpuPct, 0) / series.length).toFixed(1)) : 20;
      const avgMemMb =
        series.length > 0 ? Math.round(series.reduce((a, b) => a + b.memoryMb, 0) / series.length) : 256;
      const currentCost = cfg.monthlyCostPerReplicaUsd * rt.replicas;

      let status: CostRecommendation['status'] = 'right_sized';
      let projectedCost = currentCost;
      let recommendation = 'Resource allocation matches observed p95 workload.';

      if (avgCpuPct < 14 && avgMemMb < cfg.allocatedMemMb * 0.25) {
        status = 'idle';
        projectedCost = Math.round(currentCost * 0.5);
        recommendation = `Downsize ${svc} from ${cfg.allocatedCpuCores} vCPU / ${cfg.allocatedMemMb}MB to ${cfg.allocatedCpuCores / 2} vCPU / ${cfg.allocatedMemMb / 2}MB.`;
      } else if (avgCpuPct < 28 && rt.replicas > 1) {
        status = 'over_provisioned';
        projectedCost = Math.round(currentCost * 0.72);
        recommendation = `Enable HPA min-replicas=1 during off-peak or reduce CPU limit by 30% on ${svc}.`;
      }

      return {
        service: svc,
        allocatedCpuCores: cfg.allocatedCpuCores,
        avgCpuPct,
        allocatedMemMb: cfg.allocatedMemMb,
        avgMemMb,
        replicas: rt.replicas,
        currentMonthlyCostUsd: currentCost,
        projectedMonthlyCostUsd: projectedCost,
        monthlySavingsUsd: Math.max(0, currentCost - projectedCost),
        status,
        recommendation,
      };
    });
  }

  public getSnapshot(): SystemSnapshot {
    const services = SERVICE_NAMES.map((name) => {
      const cfg = SERVICE_CONFIGS[name];
      const rt = this.sandbox.runtime[name];
      const list = this.metrics[name];
      return {
        ...cfg,
        ...rt,
        latestMetric: list.length > 0 ? list[list.length - 1] : null,
      };
    });

    const activeStatuses = new Set(['DETECTED', 'INVESTIGATING', 'DIAGNOSED', 'AWAITING_APPROVAL', 'EXECUTING', 'VERIFYING', 'FAILED', 'ESCALATED']);
    const activeIncidents = this.incidents.filter((i) => activeStatuses.has(i.status)).length;
    const resolved = this.incidents.filter((i) => i.status === 'RESOLVED' && i.resolvedAt);
    const mttrSeconds =
      resolved.length > 0
        ? Math.round(
            resolved.reduce((acc, i) => acc + ((i.resolvedAt || i.updatedAt) - i.detectedAt) / 1000, 0) /
              resolved.length
          )
        : 18;
    const autoResolvedCount = resolved.filter((i) =>
      i.executionHistory.some((e) => e.approvedBy === 'sentinel-auto-heal')
    ).length;
    const autoResolvedPct =
      resolved.length > 0 ? Math.round((autoResolvedCount / resolved.length) * 100) : 100;

    const healthyCount = services.filter((s) => s.status === 'healthy').length;
    const uptimePct = Number((99.2 + (healthyCount / services.length) * 0.78).toFixed(2));

    return {
      services,
      metrics: this.metrics,
      logs: this.logs.slice(0, 80),
      incidents: this.incidents,
      auditLog: this.auditLog.slice(0, 120),
      knowledgeBase: this.kb.list(),
      deployEvents: this.sandbox.deployEvents.slice(0, 20),
      safety: { ...this.safety, actionsThisHour: this.validator.getActionsLastHour() },
      kpis: {
        activeIncidents,
        mttrSeconds,
        autoResolvedPct,
        uptimePct,
        totalResolved: resolved.length + this.kb.list().length,
      },
      costRecommendations: this.computeCostRecommendations(),
      llmStatus: this.llmStatus,
    };
  }
}
