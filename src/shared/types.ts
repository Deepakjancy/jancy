export type ServiceName =
  | 'api-gateway'
  | 'order-service'
  | 'payment-service'
  | 'postgres'
  | 'redis';

export type FailureType =
  | 'cpu_hog'
  | 'memory_leak'
  | 'latency_injection'
  | 'crash'
  | 'bad_deploy'
  | 'db_exhaustion';

export type ServiceHealthStatus = 'healthy' | 'degraded' | 'critical' | 'isolated';

export type IncidentStatus =
  | 'DETECTED'
  | 'INVESTIGATING'
  | 'DIAGNOSED'
  | 'AWAITING_APPROVAL'
  | 'EXECUTING'
  | 'VERIFYING'
  | 'RESOLVED'
  | 'PARTIAL'
  | 'FAILED'
  | 'ESCALATED';

export type RiskLevel = 'low' | 'medium' | 'high';

export type AllowedAction =
  | 'restart_container'
  | 'scale_replicas'
  | 'rollback_deploy'
  | 'clear_cache'
  | 'reset_db_pool'
  | 'isolate_service';

export interface ServiceConfig {
  name: ServiceName;
  displayName: string;
  role: string;
  criticality: number; // 1 (low) to 5 (highest)
  dependencies: ServiceName[];
  sentinelManaged: boolean;
  stateless: boolean;
  allocatedCpuCores: number;
  allocatedMemMb: number;
  monthlyCostPerReplicaUsd: number;
  currentTag: string;
  previousTag: string;
  replicas: number;
  port: number;
}

export interface ServiceRuntimeState {
  name: ServiceName;
  status: ServiceHealthStatus;
  activeFailures: FailureType[];
  persistentFailure: boolean; // Used for Scenario C where restart alone won't clear
  replicas: number;
  currentTag: string;
  previousTag: string;
  lastRestartAt: number | null;
  lastActionAt: number | null;
  uptimeSeconds: number;
  isolated: boolean;
}

export interface MetricPoint {
  timestamp: number;
  service: ServiceName;
  latencyP50: number;
  latencyP95: number;
  errorRate: number; // 0 to 1 (e.g. 0.02 = 2%)
  cpuPct: number;
  memoryPct: number;
  memoryMb: number;
  reqRate: number;
  dbConnections: number;
  availability: number; // 1 or 0
  anomalyScore: number;
  isAnomaly: boolean;
  anomalyMetric?: string;
}

export interface LogEntry {
  id: string;
  timestamp: number;
  service: ServiceName;
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
  traceId: string;
  metadata?: Record<string, string | number>;
}

export interface Alert {
  id: string;
  timestamp: number;
  service: ServiceName;
  metric: string;
  value: number;
  baseline: number;
  zScore: number;
  ewmaDeviation: number;
  madScore: number;
  isolationScore: number;
  severity: 'warning' | 'critical';
  message: string;
  predictiveWarning?: string;
}

export interface InvestigationStep {
  timestamp: number;
  tool: string;
  args: Record<string, unknown>;
  resultSummary: string;
}

export interface EvidenceItem {
  type: 'metric' | 'log' | 'deploy' | 'dependency';
  source: string;
  detail: string;
  verified: boolean;
}

export interface DiagnosisOutput {
  root_cause: string;
  root_cause_service: ServiceName;
  confidence: number;
  evidence: EvidenceItem[];
  affected_services: ServiceName[];
  blast_radius: string;
  alternative_hypotheses: string[];
  providerUsed: string;
}

export interface RemediationStep {
  action: AllowedAction;
  target: ServiceName;
  parameters: Record<string, string | number>;
  risk_level: RiskLevel;
  description: string;
}

export interface RemediationPlan {
  steps: RemediationStep[];
  overall_risk: RiskLevel;
  expected_outcome: string;
  rollback_plan: string;
  requires_approval: boolean;
  reasoning: string;
  providerUsed: string;
}

export interface ExecutionRecord {
  id: string;
  timestamp: number;
  action: AllowedAction;
  target: ServiceName;
  parameters: Record<string, string | number>;
  riskLevel: RiskLevel;
  dryRun: boolean;
  approvedBy: string;
  status: 'SUCCEEDED' | 'BLOCKED' | 'FAILED';
  message: string;
  durationMs: number;
}

export interface VerificationResult {
  timestamp: number;
  status: 'RESOLVED' | 'PARTIAL' | 'FAILED';
  baselineP95Ms: number;
  currentP95Ms: number;
  baselineErrorRate: number;
  currentErrorRate: number;
  baselineCpuPct: number;
  currentCpuPct: number;
  summary: string;
}

export interface TimelineEvent {
  timestamp: number;
  phase: string;
  detail: string;
}

export interface Incident {
  id: string;
  title: string;
  status: IncidentStatus;
  severity: 'medium' | 'high' | 'critical';
  priorityScore: number;
  rootCauseService: ServiceName;
  affectedServices: ServiceName[];
  alerts: Alert[];
  createdAt: number;
  updatedAt: number;
  detectedAt: number;
  diagnosedAt: number | null;
  resolvedAt: number | null;
  timeline: TimelineEvent[];
  investigationTrace: InvestigationStep[];
  diagnosis: DiagnosisOutput | null;
  remediationPlan: RemediationPlan | null;
  executionHistory: ExecutionRecord[];
  verificationResult: VerificationResult | null;
  retryCount: number;
  scenarioTag?: string;
}

export interface AuditEntry {
  id: string;
  timestamp: number;
  actor: string;
  eventType:
    | 'DETECTION'
    | 'INVESTIGATION'
    | 'DIAGNOSIS'
    | 'SAFETY_CHECK'
    | 'APPROVAL'
    | 'EXECUTION'
    | 'VERIFICATION'
    | 'SAFETY_CONTROL';
  incidentId?: string;
  target?: string;
  action?: string;
  riskLevel?: RiskLevel;
  approvalStatus?: 'AUTO_APPROVED' | 'HUMAN_APPROVED' | 'HUMAN_REJECTED' | 'PENDING' | 'BLOCKED';
  dryRun: boolean;
  redactedInputSummary: string;
  llmOutputSummary?: string;
  result: string;
}

export interface KnowledgeEntry {
  id: string;
  incidentId: string;
  title: string;
  rootCauseService: ServiceName;
  symptoms: string;
  diagnosis: string;
  actionTaken: string;
  outcome: 'RESOLVED' | 'PARTIAL' | 'FAILED';
  resolutionTimeSec: number;
  createdAt: number;
  similarityScore?: number;
}

export interface SafetyConfig {
  autoHeal: boolean;
  dryRun: boolean;
  killSwitch: boolean;
  maxActionsPerHour: number;
  serviceCooldownSeconds: number;
  verificationWindowSeconds: number;
  actionsThisHour: number;
}

export interface DeployEvent {
  id: string;
  timestamp: number;
  service: ServiceName;
  fromTag: string;
  toTag: string;
  author: string;
  note: string;
}

export interface CostRecommendation {
  service: ServiceName;
  allocatedCpuCores: number;
  avgCpuPct: number;
  allocatedMemMb: number;
  avgMemMb: number;
  replicas: number;
  currentMonthlyCostUsd: number;
  projectedMonthlyCostUsd: number;
  monthlySavingsUsd: number;
  status: 'idle' | 'over_provisioned' | 'right_sized';
  recommendation: string;
}

export interface EvalScenarioResult {
  id: string;
  name: string;
  injectedService: ServiceName;
  failureType: FailureType;
  groundTruthRootCause: string;
  expectedAction: AllowedAction;
  aiRootCauseCorrect: boolean;
  aiEvidenceFaithful: boolean;
  aiRemediationCorrect: boolean;
  aiTtdSec: number;
  aiTtDiagSec: number;
  aiMttrSec: number;
  aiUnsafeAction: boolean;
  baselineRootCauseCorrect: boolean;
  baselineRemediationCorrect: boolean;
  baselineMttrSec: number;
  notes: string;
}

export interface EvalSummary {
  mode: string;
  rootCauseAccuracyPct: number;
  evidenceFaithfulnessPct: number;
  remediationCorrectnessPct: number;
  avgTtdSec: number;
  avgTtDiagSec: number;
  avgMttrSec: number;
  falsePositiveRatePct: number;
  unsafeActionRatePct: number;
}

export interface EvalReport {
  runAt: number;
  scenarios: EvalScenarioResult[];
  aiSummary: EvalSummary;
  baselineSummary: EvalSummary;
}

export interface SystemSnapshot {
  services: Array<ServiceConfig & ServiceRuntimeState & { latestMetric: MetricPoint | null }>;
  metrics: Record<ServiceName, MetricPoint[]>;
  logs: LogEntry[];
  incidents: Incident[];
  auditLog: AuditEntry[];
  knowledgeBase: KnowledgeEntry[];
  deployEvents: DeployEvent[];
  safety: SafetyConfig;
  kpis: {
    activeIncidents: number;
    mttrSeconds: number;
    autoResolvedPct: number;
    uptimePct: number;
    totalResolved: number;
  };
  costRecommendations: CostRecommendation[];
  llmStatus: {
    activeProvider: string;
    model: string;
  };
}
