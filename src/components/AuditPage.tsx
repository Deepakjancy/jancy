import React, { useState } from 'react';
import { SystemSnapshot } from '../shared/types';

interface AuditPageProps {
  snapshot: SystemSnapshot;
}

export const AuditPage: React.FC<AuditPageProps> = ({ snapshot }) => {
  const [tab, setTab] = useState<'audit' | 'kb' | 'reports'>('audit');
  const [kbQuery, setKbQuery] = useState('');

  const filteredKb = snapshot.knowledgeBase.filter((k) => {
    const q = kbQuery.trim().toLowerCase();
    if (!q) return true;
    return `${k.title} ${k.rootCauseService} ${k.symptoms} ${k.diagnosis} ${k.actionTaken}`
      .toLowerCase()
      .includes(q);
  });

  const exportMarkdownReport = () => {
    const lines: string[] = [
      '# Project Sentinel — Post-Incident & Operations Audit Report',
      `Generated: ${new Date().toISOString()}`,
      '',
      '## Summary KPIs',
      `- Active Incidents: ${snapshot.kpis.activeIncidents}`,
      `- Mean Time to Recover (MTTR): ${snapshot.kpis.mttrSeconds}s`,
      `- Auto-Resolved Rate: ${snapshot.kpis.autoResolvedPct}%`,
      `- Sandbox Availability: ${snapshot.kpis.uptimePct}%`,
      '',
      '## Incidents',
    ];

    for (const inc of snapshot.incidents) {
      lines.push(`### ${inc.id}: ${inc.title} (${inc.status})`);
      lines.push(`- Root Cause Service: ${inc.rootCauseService}`);
      lines.push(`- Affected Services: ${inc.affectedServices.join(', ')}`);
      if (inc.diagnosis) {
        lines.push(`- Diagnosis: ${inc.diagnosis.root_cause} (confidence ${(inc.diagnosis.confidence * 100).toFixed(0)}%)`);
      }
      if (inc.verificationResult) {
        lines.push(`- Verification: ${inc.verificationResult.status} — ${inc.verificationResult.summary}`);
      }
      lines.push('');
    }

    lines.push('## Immutable Audit Log (Latest 25)');
    for (const a of snapshot.auditLog.slice(0, 25)) {
      lines.push(
        `- [${new Date(a.timestamp).toISOString()}] **${a.eventType}** (${a.actor}) -> ${a.result}`
      );
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sentinel-recovery-report-${Date.now()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#111827] border border-slate-800 rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-md">
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              tab === 'audit' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Immutable Audit Log ({snapshot.auditLog.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('kb')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              tab === 'kb' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Knowledge Base ({snapshot.knowledgeBase.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('reports')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              tab === 'reports' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Recovery Reports
          </button>
        </div>

        <div className="flex items-center gap-2.5 no-print">
          <button
            type="button"
            onClick={exportMarkdownReport}
            className="px-3.5 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded transition-colors whitespace-nowrap"
          >
            Export Markdown
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-1.5 text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white rounded transition-colors whitespace-nowrap"
          >
            Print / Save PDF
          </button>
        </div>
      </div>

      {tab === 'audit' && (
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-100 mb-3">
            Immutable Operations & AI Decision Ledger
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2.5 pr-3 font-medium">Timestamp</th>
                  <th className="py-2.5 px-3 font-medium">Event</th>
                  <th className="py-2.5 px-3 font-medium">Actor</th>
                  <th className="py-2.5 px-3 font-medium">Target / Action</th>
                  <th className="py-2.5 px-3 font-medium">Approval</th>
                  <th className="py-2.5 pl-3 font-medium">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {snapshot.auditLog.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                      {new Date(entry.timestamp).toLocaleTimeString([], { hour12: false })}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-sky-400 whitespace-nowrap">
                      {entry.eventType}
                    </td>
                    <td className="py-2.5 px-3 text-slate-200 whitespace-nowrap">{entry.actor}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-300">
                      {entry.target || '—'} {entry.action ? `· ${entry.action}` : ''}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-300 whitespace-nowrap">
                      {entry.approvalStatus || 'N/A'}
                    </td>
                    <td className="py-2.5 pl-3 text-slate-300">{entry.result}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'kb' && (
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Incident Knowledge Base (RAG Memory)</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Resolved incidents are indexed and retrieved by the Investigator Agent on future anomalies
              </p>
            </div>
            <input
              type="text"
              value={kbQuery}
              onChange={(e) => setKbQuery(e.target.value)}
              placeholder="Filter symptoms, service, or fix..."
              className="bg-[#0B0F17] border border-slate-700 rounded px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 w-64"
            />
          </div>

          <div className="space-y-3">
            {filteredKb.map((item) => (
              <div key={item.id} className="p-4 rounded-md bg-[#0B0F17] border border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-xs text-sky-400">{item.incidentId}</span>
                    <span className="text-sm font-medium text-slate-100">{item.title}</span>
                  </div>
                  <span className="font-mono text-xs text-emerald-400 tabular-nums">
                    {item.outcome} · {item.resolutionTimeSec}s
                  </span>
                </div>
                <div className="text-xs text-slate-400">
                  Symptoms: <span className="text-slate-300 font-mono">{item.symptoms}</span>
                </div>
                <div className="text-xs text-slate-400">
                  Diagnosis: <span className="text-slate-200">{item.diagnosis}</span>
                </div>
                <div className="text-xs text-slate-400">
                  Action Taken: <span className="text-sky-300 font-mono">{item.actionTaken}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'reports' && (
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-6 space-y-4">
          <h3 className="text-base font-semibold text-slate-100">Post-Incident Recovery Reports</h3>
          {snapshot.incidents.length === 0 ? (
            <p className="text-xs text-slate-400">
              No session incidents yet. Run any Chaos scenario or inject a fault to generate an exportable post-mortem report.
            </p>
          ) : (
            <div className="space-y-4">
              {snapshot.incidents.map((inc) => (
                <div key={inc.id} className="p-4 rounded bg-[#0B0F17] border border-slate-800 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-slate-100">
                      {inc.id} — {inc.title}
                    </span>
                    <span className="font-mono text-slate-300">{inc.status}</span>
                  </div>
                  <p className="text-slate-300">
                    Root Cause: {inc.diagnosis?.root_cause || 'Pending diagnosis'}
                  </p>
                  <p className="text-slate-400">
                    Verification: {inc.verificationResult?.summary || 'Pending verification'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
