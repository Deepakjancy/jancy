import React from 'react';
import { Incident } from '../shared/types';

interface IncidentsPageProps {
  incidents: Incident[];
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
  onNavigateChaos: () => void;
}

export const IncidentsPage: React.FC<IncidentsPageProps> = ({
  incidents,
  selectedIncidentId,
  onSelectIncident,
  onApprove,
  onReject,
  onNavigateChaos,
}) => {
  const sorted = [...incidents].sort((a, b) => {
    const activeA = ['RESOLVED', 'PARTIAL'].includes(a.status) ? 1 : 0;
    const activeB = ['RESOLVED', 'PARTIAL'].includes(b.status) ? 1 : 0;
    if (activeA !== activeB) return activeA - activeB;
    return b.priorityScore - a.priorityScore;
  });

  const selected =
    sorted.find((i) => i.id === selectedIncidentId) || sorted[0] || null;

  if (!selected) {
    return (
      <div className="bg-[#111827] border border-slate-800 rounded-lg p-12 text-center">
        <h2 className="text-base font-semibold text-slate-100">No Incidents Recorded</h2>
        <p className="text-sm text-slate-400 mt-1 max-w-md mx-auto">
          The Correlation Engine groups multi-service alerts into prioritized incidents here once an anomaly is detected.
        </p>
        <button
          type="button"
          onClick={onNavigateChaos}
          className="mt-5 px-4 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded transition-colors"
        >
          Inject Test Failure
        </button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left Queue */}
      <div className="lg:col-span-4 bg-[#111827] border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-100">Prioritized Incidents</h2>
          <span className="text-xs text-slate-400 tabular-nums">{sorted.length} total</span>
        </div>
        <div className="divide-y divide-slate-800/80 max-h-[680px] overflow-y-auto">
          {sorted.map((inc) => {
            const isSel = inc.id === selected.id;
            return (
              <button
                key={inc.id}
                type="button"
                onClick={() => onSelectIncident(inc.id)}
                className={`w-full text-left p-4 transition-colors ${
                  isSel ? 'bg-slate-800/80' : 'hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-sky-400">{inc.id}</span>
                  <span className="font-mono text-xs text-slate-300">{inc.status}</span>
                </div>
                <p className="text-sm font-medium text-slate-100 mt-1 line-clamp-2">
                  {inc.title}
                </p>
                <div className="text-xs text-slate-400 mt-2 flex items-center gap-2 tabular-nums">
                  <span>{inc.rootCauseService}</span>
                  <span aria-hidden="true">·</span>
                  <span>Priority {inc.priorityScore}</span>
                  <span aria-hidden="true">·</span>
                  <span>{inc.alerts.length} alerts</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right Detail */}
      <div className="lg:col-span-8 space-y-5">
        {/* Header & Approval Banner */}
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2.5 text-xs text-slate-400">
                <span className="font-mono text-sky-400">{selected.id}</span>
                <span aria-hidden="true">·</span>
                <span>Severity: {selected.severity.toUpperCase()}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">Priority Score: {selected.priorityScore}</span>
              </div>
              <h2 className="text-lg font-semibold text-slate-100 mt-1">{selected.title}</h2>
              <p className="text-xs text-slate-400 mt-1">
                Root Candidate: <span className="text-slate-200 font-mono">{selected.rootCauseService}</span> · Affected:{' '}
                <span className="text-slate-200 font-mono">{selected.affectedServices.join(', ')}</span>
              </p>
            </div>
            <span className="font-mono text-xs px-3 py-1.5 rounded border border-slate-700 bg-[#0B0F17] text-slate-100">
              {selected.status}
            </span>
          </div>

          {selected.status === 'AWAITING_APPROVAL' && selected.remediationPlan && (
            <div className="mt-5 p-4 rounded-md bg-amber-500/10 border border-amber-500/40 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-amber-200">
                  Human Approval Required ({selected.remediationPlan.overall_risk.toUpperCase()} Risk Action)
                </p>
                <p className="text-xs text-amber-100/80 mt-0.5">
                  {selected.remediationPlan.steps[0]?.description}
                </p>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onReject(selected.id)}
                  className="px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded transition-colors whitespace-nowrap"
                >
                  Reject & Escalate
                </button>
                <button
                  type="button"
                  onClick={() => onApprove(selected.id)}
                  className="px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded transition-colors whitespace-nowrap"
                >
                  Approve & Execute
                </button>
              </div>
            </div>
          )}
        </div>

        {/* AI Diagnosis & Evidence */}
        {selected.diagnosis && (
          <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-100">AI Root-Cause Diagnosis</h3>
              <span className="text-xs font-mono text-slate-400 tabular-nums">
                Confidence {(selected.diagnosis.confidence * 100).toFixed(0)}% · {selected.diagnosis.providerUsed}
              </span>
            </div>
            <p className="text-sm text-slate-200 leading-relaxed">{selected.diagnosis.root_cause}</p>
            <div className="text-xs text-slate-400">
              Blast Radius: <span className="text-slate-200">{selected.diagnosis.blast_radius}</span>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-400 mb-2">Verified Evidence Citations</p>
              <div className="space-y-2">
                {selected.diagnosis.evidence.map((ev, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 rounded bg-[#0B0F17] border border-slate-800 text-xs flex items-start justify-between gap-3"
                  >
                    <div>
                      <span className="font-mono text-sky-400 mr-2">[{ev.type}:{ev.source}]</span>
                      <span className="text-slate-200 font-mono break-all">{ev.detail}</span>
                    </div>
                    <span
                      className={`font-mono shrink-0 ${
                        ev.verified ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      {ev.verified ? 'VERIFIED' : 'UNVERIFIED'}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {selected.diagnosis.alternative_hypotheses.length > 0 && (
              <div className="text-xs text-slate-400">
                Alternative Hypotheses:{' '}
                <span className="text-slate-300">
                  {selected.diagnosis.alternative_hypotheses.join(' · ')}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Remediation Plan & Execution / Verification */}
        {selected.remediationPlan && (
          <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100">Remediation Plan & Verification</h3>
              <span className="font-mono text-xs text-slate-300">
                Risk: {selected.remediationPlan.overall_risk.toUpperCase()}
              </span>
            </div>

            <div className="space-y-2">
              {selected.remediationPlan.steps.map((step, i) => (
                <div
                  key={i}
                  className="p-3 rounded bg-[#0B0F17] border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <span className="font-mono text-sky-400 font-semibold">{step.action}</span>
                    <span className="text-slate-400 mx-1.5">on</span>
                    <span className="font-mono text-slate-100">{step.target}</span>
                    <p className="text-slate-300 mt-1">{step.description}</p>
                  </div>
                  <span className="font-mono text-slate-400">
                    params: {JSON.stringify(step.parameters)}
                  </span>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded bg-[#0B0F17] border border-slate-800">
                <p className="text-slate-400 mb-1">Expected Outcome</p>
                <p className="text-slate-200">{selected.remediationPlan.expected_outcome}</p>
              </div>
              <div className="p-3 rounded bg-[#0B0F17] border border-slate-800">
                <p className="text-slate-400 mb-1">Rollback Plan</p>
                <p className="text-slate-200">{selected.remediationPlan.rollback_plan}</p>
              </div>
            </div>

            {selected.executionHistory.length > 0 && (
              <div>
                <p className="text-xs font-medium text-slate-400 mb-2">Executed Actions</p>
                <div className="space-y-1.5">
                  {selected.executionHistory.map((ex) => (
                    <div
                      key={ex.id}
                      className="p-2.5 rounded bg-[#0B0F17] border border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2"
                    >
                      <span className="font-mono text-slate-200">
                        {ex.action}({ex.target}) — {ex.message}
                      </span>
                      <span
                        className={`font-mono ${
                          ex.status === 'SUCCEEDED' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {ex.status} · {ex.approvedBy}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selected.verificationResult && (
              <div
                className={`p-3.5 rounded border text-xs ${
                  selected.verificationResult.status === 'RESOLVED'
                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-200'
                    : selected.verificationResult.status === 'PARTIAL'
                    ? 'bg-amber-500/10 border-amber-500/40 text-amber-200'
                    : 'bg-rose-500/10 border-rose-500/40 text-rose-200'
                }`}
              >
                <div className="font-semibold font-mono">
                  Verification Result: {selected.verificationResult.status}
                </div>
                <p className="mt-1">{selected.verificationResult.summary}</p>
              </div>
            )}
          </div>
        )}

        {/* Investigator Tool Trace & Incident Timeline */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-100 mb-3">Investigator Tool Trace</h3>
            <div className="space-y-2.5 text-xs">
              {selected.investigationTrace.map((step, i) => (
                <div key={i} className="p-2.5 rounded bg-[#0B0F17] border border-slate-800">
                  <div className="font-mono text-sky-400">{step.tool}()</div>
                  <div className="text-slate-300 mt-1 break-all">{step.resultSummary}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-100 mb-3">Closed-Loop Timeline</h3>
            <div className="space-y-2.5 text-xs">
              {selected.timeline.map((ev, i) => (
                <div key={i} className="p-2.5 rounded bg-[#0B0F17] border border-slate-800">
                  <div className="flex items-center justify-between text-slate-400 font-mono">
                    <span className="text-slate-200">{ev.phase}</span>
                    <span className="tabular-nums">
                      {new Date(ev.timestamp).toLocaleTimeString([], { hour12: false })}
                    </span>
                  </div>
                  <div className="text-slate-300 mt-1">{ev.detail}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
