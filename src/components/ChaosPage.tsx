import React, { useState } from 'react';
import { FailureType, ServiceName } from '../shared/types';
import { SERVICE_NAMES } from '../server/sandbox';

interface ChaosPageProps {
  onTriggerScenario: (sc: 'A' | 'B' | 'C' | 'D') => Promise<void>;
  onInjectFailure: (service: ServiceName, failure: FailureType, persistent: boolean) => Promise<void>;
  onResetSandbox: () => Promise<void>;
  lastFeedback: string | null;
}

const FAILURES: Array<{ id: FailureType; label: string; desc: string }> = [
  { id: 'cpu_hog', label: 'CPU Hog', desc: 'Saturates worker CPU (>92%) and raises tail latency.' },
  { id: 'memory_leak', label: 'Memory Leak', desc: 'Drives heap usage >90% with severe GC pauses.' },
  { id: 'latency_injection', label: 'Latency Injection', desc: 'Adds 700-1200ms artificial handler delay.' },
  { id: 'crash', label: 'Container Crash', desc: 'Terminates process so /health returns 503.' },
  { id: 'bad_deploy', label: 'Bad Deploy (500 Spike)', desc: 'Rolls out broken image tag spiking HTTP 500s.' },
  { id: 'db_exhaustion', label: 'DB Connection Exhaustion', desc: 'Reserves 100/100 pool slots causing cascade.' },
];

const SCENARIOS: Array<{
  id: 'A' | 'B' | 'C' | 'D';
  title: string;
  target: string;
  flow: string;
}> = [
  {
    id: 'A',
    title: 'Scenario A · Autonomous Self-Healing',
    target: 'order-service (cpu_hog)',
    flow: 'Detects CPU spike -> Diagnoses resource exhaustion -> Auto-restarts stateless container -> Verifies p95 returns to baseline -> Closes & stores in KB.',
  },
  {
    id: 'B',
    title: 'Scenario B · Approval-Gated Rollback',
    target: 'payment-service (bad_deploy)',
    flow: 'Detects HTTP 500 regression after deploy -> Correlates release tag -> Proposes medium-risk rollback -> Pauses for human Approve / Reject -> Verifies.',
  },
  {
    id: 'C',
    title: 'Scenario C · Failed Verification & Escalation',
    target: 'order-service (persistent cpu_hog)',
    flow: 'Auto-restarts container -> Verifier sees fault persists and flags FAILED -> Remediation Agent proposes horizontal scale-out -> Escalates for human approval.',
  },
  {
    id: 'D',
    title: 'Scenario D · Cascading Dependency Correlation',
    target: 'postgres (db_exhaustion)',
    flow: 'Exhausts PostgreSQL connections -> Payment, Order, and Gateway emit 503s -> Correlation Engine groups alerts into ONE incident rooted at postgres.',
  },
];

export const ChaosPage: React.FC<ChaosPageProps> = ({
  onTriggerScenario,
  onInjectFailure,
  onResetSandbox,
  lastFeedback,
}) => {
  const [selectedService, setSelectedService] = useState<ServiceName>('order-service');
  const [persistent, setPersistent] = useState(false);

  return (
    <div className="space-y-6">
      <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Chaos Fault Injection Console</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Safely inject controlled failures into the demo microservice sandbox to observe closed-loop recovery
          </p>
        </div>
        <button
          type="button"
          onClick={onResetSandbox}
          className="px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded transition-colors whitespace-nowrap"
        >
          Reset All Services to Healthy
        </button>
      </div>

      {lastFeedback && (
        <div className="p-3.5 rounded-md bg-sky-500/10 border border-sky-500/40 text-xs text-sky-200">
          {lastFeedback}
        </div>
      )}

      {/* End-to-End Demo Scenarios */}
      <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
        <h3 className="text-sm font-semibold text-slate-100 mb-3">End-to-End Hackathon Demo Scenarios</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {SCENARIOS.map((sc) => (
            <div
              key={sc.id}
              className="p-4 rounded-md bg-[#0B0F17] border border-slate-800 flex flex-col justify-between gap-3"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold text-slate-100">{sc.title}</h4>
                  <span className="font-mono text-xs text-sky-400">{sc.target}</span>
                </div>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed">{sc.flow}</p>
              </div>
              <button
                type="button"
                onClick={() => onTriggerScenario(sc.id)}
                className="self-start px-3.5 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded transition-colors whitespace-nowrap"
              >
                Run Scenario {sc.id}
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Granular Failure Matrix */}
      <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Granular Fault Injector</h3>
            <p className="text-xs text-slate-400 mt-0.5">Select a target container and failure mode</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={persistent}
                onChange={(e) => setPersistent(e.target.checked)}
                className="rounded border-slate-700 bg-slate-900"
              />
              Persistent fault (restart won&apos;t clear)
            </label>
            <select
              value={selectedService}
              onChange={(e) => setSelectedService(e.target.value as ServiceName)}
              className="bg-[#0B0F17] border border-slate-700 text-slate-100 text-xs rounded px-3 py-2"
            >
              {SERVICE_NAMES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {FAILURES.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => onInjectFailure(selectedService, f.id, persistent)}
              className="text-left p-4 rounded-md bg-[#0B0F17] border border-slate-800 hover:border-rose-500/50 transition-colors"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-slate-100">{f.label}</span>
                <span className="font-mono text-xs text-rose-400">Inject</span>
              </div>
              <p className="text-xs text-slate-400 mt-1.5">{f.desc}</p>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
