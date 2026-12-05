import { Alert, Incident, ServiceName } from '../shared/types.js';
import { SERVICE_CONFIGS } from './sandbox.js';

const ACTIVE_STATUSES = new Set([
  'DETECTED',
  'INVESTIGATING',
  'DIAGNOSED',
  'AWAITING_APPROVAL',
  'EXECUTING',
  'VERIFYING',
  'FAILED',
]);

/**
 * Dependency graph reachability: returns true if `upstream` can affect `downstream`
 * directly or transitively (e.g. postgres -> payment-service -> order-service -> api-gateway).
 */
export function isUpstreamDependency(upstream: ServiceName, downstream: ServiceName): boolean {
  if (upstream === downstream) return false;
  const visited = new Set<ServiceName>();
  const queue: ServiceName[] = [...SERVICE_CONFIGS[downstream].dependencies];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === upstream) return true;
    if (!visited.has(cur)) {
      visited.add(cur);
      queue.push(...SERVICE_CONFIGS[cur].dependencies);
    }
  }
  return false;
}

/**
 * Topological depth (0 = leaf infrastructure like postgres/redis, 3 = edge api-gateway).
 * Lower depth means deeper upstream root-cause candidate.
 */
export function getDependencyDepth(service: ServiceName): number {
  const deps = SERVICE_CONFIGS[service].dependencies;
  if (deps.length === 0) return 0;
  return 1 + Math.max(...deps.map((d) => getDependencyDepth(d)));
}

export function computePriorityScore(
  severity: 'medium' | 'high' | 'critical',
  affectedServices: ServiceName[],
  rootService: ServiceName
): number {
  const sevWeight = severity === 'critical' ? 3.0 : severity === 'high' ? 2.0 : 1.2;
  const maxCrit = Math.max(
    SERVICE_CONFIGS[rootService].criticality,
    ...affectedServices.map((s) => SERVICE_CONFIGS[s].criticality)
  );
  const blastMultiplier = 1 + Math.min(affectedServices.length, 5) * 0.25;
  return Number((sevWeight * maxCrit * blastMultiplier * 5).toFixed(1));
}

export class CorrelationEngine {
  private correlationWindowMs = 60_000;

  /**
   * Correlates incoming alerts into an existing active incident (if within time window
   * and connected in the dependency graph) or creates a new incident.
   */
  public correlate(
    alerts: Alert[],
    existingIncidents: Incident[]
  ): { created: Incident[]; updated: Incident[] } {
    const created: Incident[] = [];
    const updated: Incident[] = [];

    // Sort alerts so deeper infrastructure alerts (postgres/redis) are evaluated first
    const sorted = [...alerts].sort((a, b) => getDependencyDepth(a.service) - getDependencyDepth(b.service));

    for (const alert of sorted) {
      const candidate = [...existingIncidents, ...created].find((inc) => {
        if (!ACTIVE_STATUSES.has(inc.status)) return false;
        const withinWindow = Math.abs(alert.timestamp - inc.updatedAt) <= this.correlationWindowMs;
        if (!withinWindow) return false;
        return (
          inc.rootCauseService === alert.service ||
          inc.affectedServices.includes(alert.service) ||
          isUpstreamDependency(alert.service, inc.rootCauseService) ||
          isUpstreamDependency(inc.rootCauseService, alert.service) ||
          inc.affectedServices.some(
            (s) => isUpstreamDependency(alert.service, s) || isUpstreamDependency(s, alert.service)
          )
        );
      });

      if (candidate) {
        candidate.alerts.push(alert);
        if (!candidate.affectedServices.includes(alert.service)) {
          candidate.affectedServices.push(alert.service);
        }
        // If new alert is an upstream dependency of the current rootCauseService, attribute root cause upstream
        if (isUpstreamDependency(alert.service, candidate.rootCauseService)) {
          candidate.rootCauseService = alert.service;
          candidate.title = `Cascading failure rooted in ${alert.service} (${alert.metric})`;
          candidate.timeline.push({
            timestamp: alert.timestamp,
            phase: 'CORRELATION',
            detail: `Re-attributed root cause upstream to ${alert.service} after correlating ${candidate.alerts.length} alerts across dependency graph.`,
          });
        }
        if (alert.severity === 'critical') {
          candidate.severity = 'critical';
        }
        candidate.priorityScore = computePriorityScore(
          candidate.severity,
          candidate.affectedServices,
          candidate.rootCauseService
        );
        candidate.updatedAt = alert.timestamp;
        if (!created.includes(candidate) && !updated.includes(candidate)) {
          updated.push(candidate);
        }
      } else {
        const severity: 'medium' | 'high' | 'critical' =
          alert.severity === 'critical' ? 'critical' : 'high';
        const inc: Incident = {
          id: `INC-${Date.now().toString(36).toUpperCase().slice(-5)}`,
          title: `${alert.metric} anomaly on ${alert.service}`,
          status: 'DETECTED',
          severity,
          priorityScore: computePriorityScore(severity, [alert.service], alert.service),
          rootCauseService: alert.service,
          affectedServices: [alert.service],
          alerts: [alert],
          createdAt: alert.timestamp,
          updatedAt: alert.timestamp,
          detectedAt: alert.timestamp,
          diagnosedAt: null,
          resolvedAt: null,
          timeline: [
            {
              timestamp: alert.timestamp,
              phase: 'DETECTED',
              detail: alert.message,
            },
          ],
          investigationTrace: [],
          diagnosis: null,
          remediationPlan: null,
          executionHistory: [],
          verificationResult: null,
          retryCount: 0,
        };
        created.push(inc);
      }
    }

    return { created, updated };
  }
}
