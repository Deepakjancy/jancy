import {
  ExecutionRecord,
  RemediationStep,
  SafetyConfig,
} from '../shared/types.js';
import { SafetyValidator } from './safety.js';
import { MicroserviceSandbox } from './sandbox.js';

export class DeterministicExecutor {
  public executeStep(
    step: RemediationStep,
    sandbox: MicroserviceSandbox,
    validator: SafetyValidator,
    safetyConfig: SafetyConfig,
    approvedBy: string,
    humanApproved: boolean
  ): ExecutionRecord {
    const start = Date.now();
    const check = validator.validateStep(step, sandbox.runtime, safetyConfig, {
      humanApproved,
    });

    if (!check.allowed || check.requiresApproval) {
      return {
        id: `exe-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: start,
        action: step.action,
        target: step.target,
        parameters: step.parameters,
        riskLevel: check.effectiveRisk,
        dryRun: safetyConfig.dryRun,
        approvedBy,
        status: 'BLOCKED',
        message: check.reason,
        durationMs: Date.now() - start,
      };
    }

    if (safetyConfig.dryRun) {
      validator.recordActionTimestamp(start);
      return {
        id: `exe-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: start,
        action: step.action,
        target: step.target,
        parameters: step.parameters,
        riskLevel: check.effectiveRisk,
        dryRun: true,
        approvedBy,
        status: 'SUCCEEDED',
        message: `[DRY-RUN] Would execute ${step.action} on ${step.target} with ${JSON.stringify(step.parameters)}.`,
        durationMs: Date.now() - start,
      };
    }

    const res = sandbox.applyAction(step.action, step.target, step.parameters);
    validator.recordActionTimestamp(start);

    return {
      id: `exe-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: start,
      action: step.action,
      target: step.target,
      parameters: step.parameters,
      riskLevel: check.effectiveRisk,
      dryRun: false,
      approvedBy,
      status: res.ok ? 'SUCCEEDED' : 'FAILED',
      message: res.message,
      durationMs: Math.max(12, Date.now() - start),
    };
  }
}
