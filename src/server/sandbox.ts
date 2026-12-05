import {
  AllowedAction,
  DeployEvent,
  FailureType,
  LogEntry,
  MetricPoint,
  ServiceConfig,
  ServiceHealthStatus,
  ServiceName,
  ServiceRuntimeState,
} from '../shared/types.js';

export const SERVICE_CONFIGS: Record<ServiceName, ServiceConfig> = {
  'api-gateway': {
    name: 'api-gateway',
    displayName: 'API Gateway',
    role: 'Edge Ingress & Routing',
    criticality: 5,
    dependencies: ['order-service', 'redis'],
    sentinelManaged: true,
    stateless: true,
    allocatedCpuCores: 2.0,
    allocatedMemMb: 1024,
    monthlyCostPerReplicaUsd: 48,
    currentTag: 'v2.4.1',
    previousTag: 'v2.4.0',
    replicas: 2,
    port: 8001,
  },
  'order-service': {
    name: 'order-service',
    displayName: 'Order Service',
    role: 'Order Orchestration',
    criticality: 5,
    dependencies: ['payment-service', 'redis'],
    sentinelManaged: true,
    stateless: true,
    allocatedCpuCores: 2.0,
    allocatedMemMb: 2048,
    monthlyCostPerReplicaUsd: 72,
    currentTag: 'v3.1.2',
    previousTag: 'v3.1.1',
    replicas: 2,
    port: 8002,
  },
  'payment-service': {
    name: 'payment-service',
    displayName: 'Payment Service',
    role: 'Transaction Processing',
    criticality: 5,
    dependencies: ['postgres'],
    sentinelManaged: true,
    stateless: true,
    allocatedCpuCores: 2.0,
    allocatedMemMb: 1024,
    monthlyCostPerReplicaUsd: 64,
    currentTag: 'v1.9.0',
    previousTag: 'v1.8.4',
    replicas: 2,
    port: 8003,
  },
  postgres: {
    name: 'postgres',
    displayName: 'PostgreSQL Primary',
    role: 'Transactional Ledger DB',
    criticality: 5,
    dependencies: [],
    sentinelManaged: true,
    stateless: false,
    allocatedCpuCores: 4.0,
    allocatedMemMb: 4096,
    monthlyCostPerReplicaUsd: 190,
    currentTag: '16.2-alpine',
    previousTag: '16.1-alpine',
    replicas: 1,
    port: 5432,
  },
  redis: {
    name: 'redis',
    displayName: 'Redis Cache',
    role: 'Session & Rate-Limit Cache',
    criticality: 3,
    dependencies: [],
    sentinelManaged: true,
    stateless: false,
    allocatedCpuCores: 2.0,
    allocatedMemMb: 2048,
    monthlyCostPerReplicaUsd: 68,
    currentTag: '7.2-alpine',
    previousTag: '7.0-alpine',
    replicas: 1,
    port: 6379,
  },
};

export const SERVICE_NAMES: ServiceName[] = [
  'api-gateway',
  'order-service',
  'payment-service',
  'postgres',
  'redis',
];

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export class MicroserviceSandbox {
  public runtime: Record<ServiceName, ServiceRuntimeState>;
  public deployEvents: DeployEvent[] = [];
  private tickCount = 0;

  constructor() {
    this.runtime = this.createInitialRuntime();
    this.seedInitialDeploys();
  }

  private createInitialRuntime(): Record<ServiceName, ServiceRuntimeState> {
    const state = {} as Record<ServiceName, ServiceRuntimeState>;
    for (const name of SERVICE_NAMES) {
      const cfg = SERVICE_CONFIGS[name];
      state[name] = {
        name,
        status: 'healthy',
        activeFailures: [],
        persistentFailure: false,
        replicas: cfg.replicas,
        currentTag: cfg.currentTag,
        previousTag: cfg.previousTag,
        lastRestartAt: null,
        lastActionAt: null,
        uptimeSeconds: 86400 + Math.floor(Math.random() * 10000),
        isolated: false,
      };
    }
    return state;
  }

  private seedInitialDeploys(): void {
    const now = Date.now();
    this.deployEvents = [
      {
        id: 'dep-101',
        timestamp: now - 1000 * 60 * 140,
        service: 'api-gateway',
        fromTag: 'v2.4.0',
        toTag: 'v2.4.1',
        author: 'ci-bot',
        note: 'Timeout tuning and keep-alive headers',
      },
      {
        id: 'dep-102',
        timestamp: now - 1000 * 60 * 65,
        service: 'order-service',
        fromTag: 'v3.1.1',
        toTag: 'v3.1.2',
        author: 'ci-bot',
        note: 'Batch fulfillment worker optimization',
      },
    ];
  }

  public reset(): void {
    this.runtime = this.createInitialRuntime();
    this.seedInitialDeploys();
  }

  public injectFailure(
    service: ServiceName,
    failure: FailureType,
    options?: { persistent?: boolean; newTag?: string }
  ): DeployEvent | null {
    const rt = this.runtime[service];
    if (!rt.activeFailures.includes(failure)) {
      rt.activeFailures.push(failure);
    }
    if (options?.persistent) {
      rt.persistentFailure = true;
    }

    let deployEvent: DeployEvent | null = null;
    if (failure === 'bad_deploy') {
      const nextTag = options?.newTag || this.bumpPatchTag(rt.currentTag);
      rt.previousTag = rt.currentTag;
      rt.currentTag = nextTag;
      deployEvent = {
        id: makeId('dep'),
        timestamp: Date.now(),
        service,
        fromTag: rt.previousTag,
        toTag: rt.currentTag,
        author: 'release-pipeline',
        note: `Automated rollout of ${nextTag} (canary 100%)`,
      };
      this.deployEvents.unshift(deployEvent);
    }
    return deployEvent;
  }

  private bumpPatchTag(tag: string): string {
    const match = tag.match(/^v?(\d+)\.(\d+)\.(\d+)$/);
    if (!match) return `${tag}-rc1`;
    const [, major, minor, patch] = match;
    return `v${major}.${minor}.${Number(patch) + 1}`;
  }

  public applyAction(
    action: AllowedAction,
    target: ServiceName,
    parameters: Record<string, string | number>
  ): { ok: boolean; message: string } {
    const rt = this.runtime[target];
    rt.lastActionAt = Date.now();

    if (action === 'restart_container') {
      rt.lastRestartAt = Date.now();
      rt.uptimeSeconds = 1;
      if (rt.persistentFailure) {
        return {
          ok: true,
          message: `Container ${target} restarted, but underlying defect persists (external/code fault).`,
        };
      }
      // Restart clears transient CPU hog, memory leak, latency injection, crash, and db_exhaustion if on app
      rt.activeFailures = rt.activeFailures.filter((f) => f === 'bad_deploy');
      rt.isolated = false;
      return {
        ok: true,
        message: `Container ${target} restarted cleanly across ${rt.replicas} replica(s).`,
      };
    }

    if (action === 'scale_replicas') {
      const desired = Math.max(1, Math.min(6, Number(parameters.replicas || rt.replicas + 2)));
      rt.replicas = desired;
      // Scaling relieves cpu_hog, latency_injection, and persistent resource pressure (Scenario C alt strategy)
      rt.activeFailures = rt.activeFailures.filter((f) => f !== 'cpu_hog' && f !== 'latency_injection' && f !== 'memory_leak');
      rt.persistentFailure = false;
      return {
        ok: true,
        message: `Scaled ${target} to ${desired} replicas; load distributed across pool.`,
      };
    }

    if (action === 'rollback_deploy') {
      const rollbackTo = String(parameters.target_tag || rt.previousTag);
      const oldTag = rt.currentTag;
      rt.currentTag = rollbackTo;
      rt.activeFailures = rt.activeFailures.filter((f) => f !== 'bad_deploy');
      rt.persistentFailure = false;
      this.deployEvents.unshift({
        id: makeId('dep'),
        timestamp: Date.now(),
        service: target,
        fromTag: oldTag,
        toTag: rollbackTo,
        author: 'sentinel-executor',
        note: `Automated rollback from ${oldTag} to ${rollbackTo}`,
      });
      return {
        ok: true,
        message: `Rolled back ${target} from ${oldTag} to ${rollbackTo}.`,
      };
    }

    if (action === 'clear_cache') {
      if (target === 'redis') {
        rt.activeFailures = rt.activeFailures.filter((f) => f !== 'memory_leak' && f !== 'cpu_hog');
      }
      return {
        ok: true,
        message: `Flushed hot key partitions on ${target}.`,
      };
    }

    if (action === 'reset_db_pool') {
      rt.activeFailures = rt.activeFailures.filter((f) => f !== 'db_exhaustion');
      // Also clear cascading db_exhaustion symptoms
      if (target === 'postgres') {
        rt.persistentFailure = false;
      }
      return {
        ok: true,
        message: `Terminated idle/blocked connections and reset connection pool on ${target}.`,
      };
    }

    if (action === 'isolate_service') {
      rt.isolated = true;
      rt.status = 'isolated';
      return {
        ok: true,
        message: `Isolated ${target} from ingress mesh to contain blast radius.`,
      };
    }

    return { ok: false, message: `Unsupported action ${action}` };
  }

  public sampleTick(): {
    metrics: Record<ServiceName, MetricPoint>;
    logs: LogEntry[];
  } {
    this.tickCount += 1;
    const now = Date.now();
    const metrics = {} as Record<ServiceName, MetricPoint>;
    const logs: LogEntry[] = [];

    // Sample leaf dependencies first so downstream propagation is deterministic within the tick
    const order: ServiceName[] = ['postgres', 'redis', 'payment-service', 'order-service', 'api-gateway'];

    for (const name of order) {
      const cfg = SERVICE_CONFIGS[name];
      const rt = this.runtime[name];
      rt.uptimeSeconds += 2;

      // Baseline healthy telemetry (with redis & postgres slightly under-utilized for Cost panel insights)
      let latencyP50 = name === 'postgres' ? rand(4, 8) : name === 'redis' ? rand(1, 2.5) : rand(14, 24);
      let latencyP95 = name === 'postgres' ? rand(9, 16) : name === 'redis' ? rand(2.5, 5) : rand(28, 48);
      let errorRate = rand(0.001, 0.005);
      let cpuPct =
        name === 'redis'
          ? rand(5, 9) // Over-provisioned candidate
          : name === 'postgres'
          ? rand(22, 32)
          : rand(18, 28) / Math.max(1, rt.replicas / 2);
      let memoryPct =
        name === 'redis'
          ? rand(11, 16)
          : name === 'order-service'
          ? rand(32, 42)
          : rand(26, 38);
      let reqRate = name === 'api-gateway' ? rand(210, 260) : name === 'redis' ? rand(400, 520) : rand(140, 195);
      let dbConnections = name === 'postgres' ? Math.round(rand(22, 36)) : Math.round(rand(4, 10));
      let availability = 1;

      // Check dependency health propagation
      const failedDeps = cfg.dependencies.filter((dep) => {
        const depMetric = metrics[dep];
        const depRt = this.runtime[dep];
        return depRt.isolated || (depMetric && (depMetric.availability === 0 || depMetric.errorRate > 0.15 || depMetric.latencyP95 > 450));
      });

      if (failedDeps.length > 0 && !rt.isolated) {
        const severeDep = failedDeps.some(
          (d) => metrics[d]?.availability === 0 || metrics[d]?.dbConnections >= 95 || metrics[d]?.errorRate > 0.25
        );
        latencyP50 += severeDep ? rand(180, 320) : rand(70, 140);
        latencyP95 += severeDep ? rand(650, 1150) : rand(250, 480);
        errorRate = Math.min(0.85, errorRate + (severeDep ? rand(0.28, 0.55) : rand(0.08, 0.18)));
        cpuPct = Math.min(92, cpuPct + rand(8, 18));

        logs.push({
          id: makeId('log'),
          timestamp: now,
          service: name,
          level: severeDep ? 'ERROR' : 'WARN',
          message: `Upstream dependency timeout calling ${failedDeps.join(', ')}: context deadline exceeded after ${Math.round(latencyP95)}ms`,
          traceId: `tr-${this.tickCount}-${name.slice(0, 3)}`,
          metadata: { dependency: failedDeps[0], status_code: 503 },
        });
      }

      // Apply local active failures
      for (const failure of rt.activeFailures) {
        if (failure === 'cpu_hog') {
          const replicaRelief = rt.replicas > 2 ? 0.65 : 1;
          cpuPct = Math.min(99.2, rand(88, 98.5) * replicaRelief);
          latencyP50 += rand(95, 160) * replicaRelief;
          latencyP95 += rand(380, 620) * replicaRelief;
          errorRate = Math.min(0.45, errorRate + rand(0.04, 0.11));
          logs.push({
            id: makeId('log'),
            timestamp: now,
            service: name,
            level: 'WARN',
            message: `Worker event-loop saturation detected: cpu=${cpuPct.toFixed(1)}% queue_depth=418 api_key=sk_live_99482a1f_REDACTED_TEST`,
            traceId: `tr-${this.tickCount}-cpu`,
            metadata: { cpu_pct: Number(cpuPct.toFixed(1)), goroutines: 1840 },
          });
        } else if (failure === 'memory_leak') {
          memoryPct = Math.min(97.8, rand(84, 96.5));
          cpuPct = Math.min(95, cpuPct + rand(25, 40));
          latencyP95 += rand(280, 540);
          errorRate = Math.min(0.35, errorRate + rand(0.05, 0.12));
          logs.push({
            id: makeId('log'),
            timestamp: now,
            service: name,
            level: 'ERROR',
            message: `GC pause exceeded 850ms: heap utilization at ${memoryPct.toFixed(1)}% (${Math.round((cfg.allocatedMemMb * memoryPct) / 100)}MB/${cfg.allocatedMemMb}MB) user_email=ops.lead@trivora.io`,
            traceId: `tr-${this.tickCount}-mem`,
            metadata: { heap_pct: Number(memoryPct.toFixed(1)) },
          });
        } else if (failure === 'latency_injection') {
          latencyP50 += rand(240, 360);
          latencyP95 += rand(720, 1280);
          errorRate = Math.min(0.25, errorRate + rand(0.03, 0.08));
          logs.push({
            id: makeId('log'),
            timestamp: now,
            service: name,
            level: 'WARN',
            message: `Slow handler execution on POST /v1/process: p95=${Math.round(latencyP95)}ms`,
            traceId: `tr-${this.tickCount}-lat`,
            metadata: { p95_ms: Math.round(latencyP95) },
          });
        } else if (failure === 'crash') {
          availability = 0;
          errorRate = 1.0;
          reqRate = 0;
          cpuPct = 0;
          memoryPct = 0;
          latencyP50 = 0;
          latencyP95 = 0;
          logs.push({
            id: makeId('log'),
            timestamp: now,
            service: name,
            level: 'ERROR',
            message: `SIGSEGV: fatal runtime panic in worker pool; healthcheck /health unreachable (exit code 137)`,
            traceId: `tr-${this.tickCount}-crash`,
            metadata: { exit_code: 137 },
          });
        } else if (failure === 'bad_deploy') {
          errorRate = Math.min(0.75, rand(0.34, 0.56));
          latencyP95 += rand(180, 340);
          cpuPct = Math.min(90, cpuPct + rand(12, 24));
          logs.push({
            id: makeId('log'),
            timestamp: now,
            service: name,
            level: 'ERROR',
            message: `Unhandled KeyError 'idempotency_v2_token' in release ${rt.currentTag}; HTTP 500 spike (err=${(errorRate * 100).toFixed(1)}%) Authorization: Bearer tok_secret_4412`,
            traceId: `tr-${this.tickCount}-dep`,
            metadata: { version: rt.currentTag, status: 500 },
          });
        } else if (failure === 'db_exhaustion') {
          dbConnections = 100;
          cpuPct = Math.min(96, rand(74, 91));
          latencyP50 += rand(320, 520);
          latencyP95 += rand(1100, 1850);
          errorRate = Math.min(0.8, rand(0.35, 0.62));
          logs.push({
            id: makeId('log'),
            timestamp: now,
            service: name,
            level: 'ERROR',
            message: `FATAL: remaining connection slots are reserved for superuser (max_connections=100, active=100, waiting=64)`,
            traceId: `tr-${this.tickCount}-db`,
            metadata: { max_connections: 100, active_connections: 100 },
          });
        }
      }

      if (rt.isolated) {
        availability = 0;
        reqRate = 0;
        rt.status = 'isolated';
      } else {
        let computedStatus: ServiceHealthStatus = 'healthy';
        if (availability === 0 || errorRate >= 0.25 || cpuPct >= 90 || memoryPct >= 90 || dbConnections >= 95 || latencyP95 >= 600) {
          computedStatus = 'critical';
        } else if (errorRate >= 0.05 || cpuPct >= 75 || memoryPct >= 78 || latencyP95 >= 200) {
          computedStatus = 'degraded';
        }
        rt.status = computedStatus;
      }

      // Occasional healthy INFO logs
      if (rt.activeFailures.length === 0 && failedDeps.length === 0 && this.tickCount % 3 === 0) {
        logs.push({
          id: makeId('log'),
          timestamp: now,
          service: name,
          level: 'INFO',
          message: `GET /health 200 OK · p95=${latencyP95.toFixed(1)}ms · err=${(errorRate * 100).toFixed(2)}%`,
          traceId: `tr-${this.tickCount}-ok`,
        });
      }

      metrics[name] = {
        timestamp: now,
        service: name,
        latencyP50: Number(latencyP50.toFixed(1)),
        latencyP95: Number(latencyP95.toFixed(1)),
        errorRate: Number(errorRate.toFixed(4)),
        cpuPct: Number(cpuPct.toFixed(1)),
        memoryPct: Number(memoryPct.toFixed(1)),
        memoryMb: Math.round((cfg.allocatedMemMb * memoryPct) / 100),
        reqRate: Number(reqRate.toFixed(1)),
        dbConnections,
        availability,
        anomalyScore: 0,
        isAnomaly: false,
      };
    }

    return { metrics, logs };
  }
}
