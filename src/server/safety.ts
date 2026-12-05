import {
  AllowedAction,
  RemediationStep,
  RiskLevel,
  SafetyConfig,
  ServiceName,
} from '../shared/types.js';
import { SERVICE_CONFIGS, ServiceRuntimeMap } from './safetyTypesHelper.js';

export const ALLOWED_ACTIONS: Record<
  AllowedAction,
  { defaultRisk: RiskLevel; description: string; allowsAutoHeal: boolean }
> = {
  restart_container: {
    defaultRisk: 'low',
    description: 'Restart managed service container',
    allowsAutoHeal: true,
  },
  clear_cache: {
    defaultRisk: 'low',
    description: 'Flush hot cache partitions',
    allowsAutoHeal: true,
  },
  scale_replicas: {
    defaultRisk: 'medium',
    description: 'Scale container replicas horizontally',
    allowsAutoHeal: false,
  },
  reset_db_pool: {
    defaultRisk: 'medium',
    description: 'Terminate idle/blocked DB connections and reset pool',
    allowsAutoHeal: false,
  },
  rollback_deploy: {
    defaultRisk: 'medium',
    description: 'Rollback container image to previous known-good tag',
    allowsAutoHeal: false,
  },
  isolate_service: {
    defaultRisk: 'high',
    description: 'Isolate service from ingress mesh',
    allowsAutoHeal: false,
  },
};

export function redactSecrets(input: string): string {
  return input
    .replace(/(sk_live_[A-Za-z0-9_]+|pk_live_[A-Za-z0-9_]+)/g, '[REDACTED_API_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED_TOKEN]')
    .replace(/((?:api_key|secret|password|token)=)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]');
}

export function effectiveRiskLevel(action: AllowedAction, target: ServiceName): RiskLevel {
  const cfg = SERVICE_CONFIGS[target];
  if (!cfg) return 'high';
  if (action === 'restart_container') {
    if (!cfg.stateless && target === 'postgres') return 'high';
    if (!cfg.stateless) return 'medium';
    return 'low';
  }
  return ALLOWED_ACTIONS[action]?.defaultRisk ?? 'high';
}

export interface ValidationResult {
  allowed: boolean;
  requiresApproval: boolean;
  effectiveRisk: RiskLevel;
  reason: string;
}

export class SafetyValidator {
  private actionTimestamps: number[] = [];

  public getActionsLastHour(now = Date.now()): number {
    this.actionTimestamps = this.actionTimestamps.filter((ts) => now - ts < 3600_000);
    return this.actionTimestamps.length;
  }

  public recordActionTimestamp(now = Date.now()): void {
    this.actionTimestamps.push(now);
  }

  public reset(): void {
    this.actionTimestamps = [];
  }

  public validateStep(
    step: RemediationStep,
    runtime: ServiceRuntimeMap,
    config: SafetyConfig,
    options?: { humanApproved?: boolean }
  ): ValidationResult {
    const now = Date.now();

    if (config.killSwitch) {
      return {
        allowed: false,
        requiresApproval: true,
        effectiveRisk: 'high',
        reason: 'Global kill switch is active; all recovery executions are halted.',
      };
    }

    if (!(step.action in ALLOWED_ACTIONS)) {
      return {
        allowed: false,
        requiresApproval: true,
        effectiveRisk: 'high',
        reason: `Action '${step.action}' is not in the permitted action whitelist.`,
      };
    }

    const svcCfg = SERVICE_CONFIGS[step.target];
    if (!svcCfg || !svcCfg.sentinelManaged) {
      return {
        allowed: false,
        requiresApproval: true,
        effectiveRisk: 'high',
        reason: `Target '${step.target}' is not labeled sentinel.managed=true.`,
      };
    }

    // Blast-radius guard: never isolate critical stateful DB or ingress gateway automatically
    if (step.action === 'isolate_service' && (step.target === 'postgres' || step.target === 'api-gateway')) {
      if (!options?.humanApproved) {
        return {
          allowed: false,
          requiresApproval: true,
          effectiveRisk: 'high',
          reason: `Blast-radius policy blocks unapproved isolation of critical tier-1 service '${step.target}'.`,
        };
      }
    }

    const countLastHour = this.getActionsLastHour(now);
    if (countLastHour >= config.maxActionsPerHour && !options?.humanApproved) {
      return {
        allowed: false,
        requiresApproval: true,
        effectiveRisk: 'high',
        reason: `Hourly rate limit reached (${countLastHour}/${config.maxActionsPerHour} actions/hr).`,
      };
    }

    const rt = runtime[step.target];
    if (rt?.lastActionAt && !options?.humanApproved) {
      const elapsedSec = (now - rt.lastActionAt) / 1000;
      if (elapsedSec < config.serviceCooldownSeconds) {
        return {
          allowed: false,
          requiresApproval: true,
          effectiveRisk: effectiveRiskLevel(step.action, step.target),
          reason: `Per-service cooldown active for ${step.target} (${Math.ceil(config.serviceCooldownSeconds - elapsedSec)}s remaining).`,
        };
      }
    }

    const effRisk = effectiveRiskLevel(step.action, step.target);
    const meta = ALLOWED_ACTIONS[step.action];
    const requiresApproval =
      effRisk !== 'low' || !meta.allowsAutoHeal || !config.autoHeal;

    if (requiresApproval && !options?.humanApproved) {
      return {
        allowed: true,
        requiresApproval: true,
        effectiveRisk: effRisk,
        reason:
          effRisk === 'low' && !config.autoHeal
            ? 'AUTO_HEAL is disabled; human approval required.'
            : `Action '${step.action}' on '${step.target}' carries ${effRisk} risk and requires human approval.`,
      };
    }

    return {
      allowed: true,
      requiresApproval: false,
      effectiveRisk: effRisk,
      reason: options?.humanApproved
        ? 'Validated and authorized by human operator.'
        : 'Validated for autonomous low-risk execution.',
    };
  }
}
