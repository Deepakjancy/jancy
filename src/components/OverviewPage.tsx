import React from 'react';
import { Incident, SafetyConfig, ServiceName, SystemSnapshot } from '../shared/types';
import { TopologyGraph } from './TopologyGraph';

interface OverviewPageProps {
  snapshot: SystemSnapshot;
  onSelectService: (svc: ServiceName) => void;
  onSelectIncident: (id: string) => void;
  onUpdateSafety: (patch: Partial<SafetyConfig>) => void;
  onNavigateChaos: () => void;
}

function statusBadgeStyle(status: string): string {
  if (status === 'critical' || status === 'isolated') return 'text-rose-400 border-rose-500/40 bg-rose-500/10';
  if (status === 'degraded') return 'text-amber-300 border-amber-500/40 bg-amber-500/10';
  return 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10';
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  snapshot,
  onSelectService,
  onSelectIncident,
  onUpdateSafety,
  onNavigateChaos,
}) => {
  const activeIncidents = snapshot.incidents.filter(
    (i) => !['RESOLVED', 'PARTIAL'].includes(i.status)
  );

  return (
    <div className="space-y-6">
      {/* Safety Governance Bar */}
      <div className="bg-[#111827] border border-slate-800 rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-6 text-xs">
          <div className="flex items-center gap-2.5">
            <span className="text-slate-400">Auto-Heal (Low Risk)</span>
            <button
              type="button"
              onClick={() => onUpdateSafety({ autoHeal: !snapshot.safety.autoHeal })}
              className={`px-3 py-1.5 rounded text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                snapshot.safety.autoHeal
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : 'bg-slate-800 text-slate-300 border-slate-700'
              }`}
            >
              {snapshot.safety.autoHeal ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="text-slate-400">Dry-Run Mode</span>
            <button
              type="button"
              onClick={() => onUpdateSafety({ dryRun: !snapshot.safety.dryRun })}
              className={`px-3 py-1.5 rounded text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                snapshot.safety.dryRun
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  : 'bg-slate-800 text-slate-300 border-slate-700'
              }`}
            >
              {snapshot.safety.dryRun ? 'Dry-Run On' : 'Live Execution'}
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="text-slate-400">Action Budget</span>
            <span className="font-mono tabular-nums text-slate-200">
              {snapshot.safety.actionsThisHour} / {snapshot.safety.maxActionsPerHour} per hr
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="text-slate-400">Model Router</span>
            <span className="font-mono text-slate-200">{snapshot.llmStatus.activeProvider}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onUpdateSafety({ killSwitch: !snapshot.safety.killSwitch })}
          className={`px-4 py-1.5 rounded text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
            snapshot.safety.killSwitch
              ? 'bg-rose-600 text-white border-rose-500'
              : 'bg-rose-500/10 text-rose-300 border-rose-500/40 hover:bg-rose-500/20'
          }`}
        >
          {snapshot.safety.killSwitch ? 'Kill Switch Active (Resume)' : 'Engage Kill Switch'}
        </button>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <p className="text-xs text-slate-400">Active Incidents</p>
          <p className="text-2xl font-semibold text-slate-100 mt-1.5 font-mono tabular-nums">
            {snapshot.kpis.activeIncidents}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {snapshot.kpis.totalResolved} total resolved in ledger
          </p>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <p className="text-xs text-slate-400">Mean Time to Recover (MTTR)</p>
          <p className="text-2xl font-semibold text-slate-100 mt-1.5 font-mono tabular-nums">
            {snapshot.kpis.mttrSeconds}s
          </p>
          <p className="text-xs text-slate-500 mt-1">Detect through verified baseline</p>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <p className="text-xs text-slate-400">Auto-Resolved Share</p>
          <p className="text-2xl font-semibold text-slate-100 mt-1.5 font-mono tabular-nums">
            {snapshot.kpis.autoResolvedPct}%
          </p>
          <p className="text-xs text-slate-500 mt-1">Low-risk whitelisted actions</p>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <p className="text-xs text-slate-400">Sandbox Availability</p>
          <p className="text-2xl font-semibold text-emerald-400 mt-1.5 font-mono tabular-nums">
            {snapshot.kpis.uptimePct}%
          </p>
          <p className="text-xs text-slate-500 mt-1">Across 5 managed containers</p>
        </div>
      </div>

      {/* Dependency Graph */}
      <TopologyGraph
        services={snapshot.services}
        activeIncidents={activeIncidents}
        onSelectService={onSelectService}
      />

      {/* Service Health Grid */}
      <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Managed Service Health Grid</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Containers labeled sentinel.managed=true · Click any service to inspect live telemetry
            </p>
          </div>
          <button
            type="button"
            onClick={onNavigateChaos}
            className="px-3.5 py-1.5 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded transition-colors whitespace-nowrap shrink-0"
          >
            Open Chaos Injector
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400">
                <th className="py-2.5 pr-4 font-medium">Service</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium">Release</th>
                <th className="py-2.5 px-3 font-medium text-right">Replicas</th>
                <th className="py-2.5 px-3 font-medium text-right">p95 Latency</th>
                <th className="py-2.5 px-3 font-medium text-right">Error Rate</th>
                <th className="py-2.5 px-3 font-medium text-right">CPU</th>
                <th className="py-2.5 pl-3 font-medium text-right">Memory</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-sm">
              {snapshot.services.map((svc) => {
                const m = svc.latestMetric;
                return (
                  <tr
                    key={svc.name}
                    onClick={() => onSelectService(svc.name)}
                    className="hover:bg-slate-800/40 cursor-pointer transition-colors"
                  >
                    <td className="py-3 pr-4">
                      <div className="font-medium text-slate-100">{svc.name}</div>
                      <div className="text-xs text-slate-500">{svc.role}</div>
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`inline-block px-2 py-0.5 text-xs font-mono font-medium rounded border ${statusBadgeStyle(
                          svc.status
                        )}`}
                      >
                        {svc.status.toUpperCase()}
                      </span>
                    </td>
                    <td className="py-3 px-3 font-mono text-xs text-slate-300">{svc.currentTag}</td>
                    <td className="py-3 px-3 font-mono tabular-nums text-right text-slate-200">
                      {svc.replicas}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-right text-slate-200">
                      {m ? `${m.latencyP95.toFixed(1)} ms` : '—'}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-right text-slate-200">
                      {m ? `${(m.errorRate * 100).toFixed(2)}%` : '—'}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-right text-slate-200">
                      {m ? `${m.cpuPct.toFixed(1)}%` : '—'}
                    </td>
                    <td className="py-3 pl-3 font-mono tabular-nums text-right text-slate-200">
                      {m ? `${m.memoryPct.toFixed(1)}%` : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recent Incidents Summary */}
      <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-semibold text-slate-100">Prioritized Incident Feed</h2>
          <span className="text-xs text-slate-400 tabular-nums">
            {snapshot.incidents.length} recorded incident(s)
          </span>
        </div>

        {snapshot.incidents.length === 0 ? (
          <div className="py-8 text-center border border-dashed border-slate-800 rounded-md">
            <p className="text-sm text-slate-300">All managed services are operating within baseline thresholds.</p>
            <p className="text-xs text-slate-500 mt-1">
              Trigger a failure scenario in the Chaos Panel to watch the autonomous detect-diagnose-heal-verify loop.
            </p>
            <button
              type="button"
              onClick={onNavigateChaos}
              className="mt-4 px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded transition-colors"
            >
              Launch Demo Scenario
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {snapshot.incidents.slice(0, 6).map((inc: Incident) => (
              <button
                key={inc.id}
                type="button"
                onClick={() => onSelectIncident(inc.id)}
                className="w-full text-left py-3 px-2 hover:bg-slate-800/40 rounded transition-colors flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-xs text-slate-400">{inc.id}</span>
                    <span className="text-sm font-medium text-slate-100">{inc.title}</span>
                  </div>
                  <div className="text-xs text-slate-400 mt-1 flex items-center gap-2">
                    <span>Root: {inc.rootCauseService}</span>
                    <span aria-hidden="true">·</span>
                    <span>Blast: {inc.affectedServices.join(', ')}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">Priority {inc.priorityScore}</span>
                  </div>
                </div>
                <span className="font-mono text-xs px-2.5 py-1 rounded border border-slate-700 bg-slate-800/80 text-slate-200">
                  {inc.status}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
