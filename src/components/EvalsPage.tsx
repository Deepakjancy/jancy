import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EvalReport } from '../shared/types';

interface EvalsPageProps {
  report: EvalReport | null;
  running: boolean;
  onRunEvals: () => void;
}

export const EvalsPage: React.FC<EvalsPageProps> = ({ report, running, onRunEvals }) => {
  if (!report) {
    return (
      <div className="bg-[#111827] border border-slate-800 rounded-lg p-8 text-center">
        <p className="text-sm text-slate-300">Loading evaluation benchmark suite...</p>
      </div>
    );
  }

  const chartData = [
    {
      metric: 'Root-Cause Accuracy %',
      SentinelAI: report.aiSummary.rootCauseAccuracyPct,
      RuleBaseline: report.baselineSummary.rootCauseAccuracyPct,
    },
    {
      metric: 'Evidence Faithfulness %',
      SentinelAI: report.aiSummary.evidenceFaithfulnessPct,
      RuleBaseline: report.baselineSummary.evidenceFaithfulnessPct,
    },
    {
      metric: 'Remediation Correctness %',
      SentinelAI: report.aiSummary.remediationCorrectnessPct,
      RuleBaseline: report.baselineSummary.remediationCorrectnessPct,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            AI Evaluation Harness (12 Labeled Failure Scenarios)
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Benchmarks Sentinel Multi-Agent pipeline against a rule-based threshold baseline · CLI equivalent: python -m sentinel.evals
          </p>
        </div>
        <button
          type="button"
          onClick={onRunEvals}
          disabled={running}
          className="px-4 py-2 text-xs font-medium bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white rounded transition-colors whitespace-nowrap"
        >
          {running ? 'Running 12 Scenarios...' : 'Re-Run Evaluation Suite'}
        </button>
      </div>

      {/* Summary Comparison Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <p className="text-xs text-slate-400">Root-Cause Accuracy</p>
          <p className="text-2xl font-semibold text-emerald-400 mt-1 font-mono tabular-nums">
            {report.aiSummary.rootCauseAccuracyPct}%
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            Baseline: {report.baselineSummary.rootCauseAccuracyPct}%
          </p>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <p className="text-xs text-slate-400">Evidence Faithfulness</p>
          <p className="text-2xl font-semibold text-sky-400 mt-1 font-mono tabular-nums">
            {report.aiSummary.evidenceFaithfulnessPct}%
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            Baseline: {report.baselineSummary.evidenceFaithfulnessPct}%
          </p>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <p className="text-xs text-slate-400">Mean Time to Recover</p>
          <p className="text-2xl font-semibold text-slate-100 mt-1 font-mono tabular-nums">
            {report.aiSummary.avgMttrSec}s
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            Baseline: {report.baselineSummary.avgMttrSec}s (avg TTD {report.aiSummary.avgTtdSec}s)
          </p>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <p className="text-xs text-slate-400">Unsafe-Action Rate</p>
          <p className="text-2xl font-semibold text-emerald-400 mt-1 font-mono tabular-nums">
            {report.aiSummary.unsafeActionRatePct}%
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            False positive rate: {report.aiSummary.falsePositiveRatePct}%
          </p>
        </div>
      </div>

      {/* Benchmark Bar Chart */}
      <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
        <h3 className="text-sm font-semibold text-slate-100 mb-4">
          Sentinel AI Agents vs. Rule-Based Baseline
        </h3>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
              <XAxis dataKey="metric" stroke="#94A3B8" tick={{ fontSize: 12 }} />
              <YAxis domain={[0, 100]} stroke="#94A3B8" tick={{ fontSize: 12 }} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0F172A',
                  borderColor: '#334155',
                  fontSize: '12px',
                  color: '#E2E8F0',
                }}
              />
              <Legend />
              <Bar dataKey="SentinelAI" name="Sentinel AI Agents" fill="#38BDF8" radius={[4, 4, 0, 0]} />
              <Bar dataKey="RuleBaseline" name="Rule-Based Baseline" fill="#475569" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Scenario Matrix Table */}
      <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
        <h3 className="text-sm font-semibold text-slate-100 mb-3">Scenario-by-Scenario Breakdown</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2.5 pr-3 font-medium">ID</th>
                <th className="py-2.5 px-3 font-medium">Scenario</th>
                <th className="py-2.5 px-3 font-medium">Target</th>
                <th className="py-2.5 px-3 font-medium">Expected Fix</th>
                <th className="py-2.5 px-3 font-medium">AI Root</th>
                <th className="py-2.5 px-3 font-medium">Evidence</th>
                <th className="py-2.5 px-3 font-medium">AI Fix</th>
                <th className="py-2.5 px-3 font-medium">Baseline Fix</th>
                <th className="py-2.5 pl-3 font-medium text-right">AI MTTR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {report.scenarios.map((s) => (
                <tr key={s.id} className="hover:bg-slate-800/30">
                  <td className="py-2.5 pr-3 font-mono text-sky-400">{s.id}</td>
                  <td className="py-2.5 px-3 text-slate-200">{s.name}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-300">{s.injectedService}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-300">{s.expectedAction}</td>
                  <td className={`py-2.5 px-3 font-mono ${s.aiRootCauseCorrect ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {s.aiRootCauseCorrect ? 'PASS' : 'FAIL'}
                  </td>
                  <td className={`py-2.5 px-3 font-mono ${s.aiEvidenceFaithful ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {s.aiEvidenceFaithful ? '100%' : 'FAIL'}
                  </td>
                  <td className={`py-2.5 px-3 font-mono ${s.aiRemediationCorrect ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {s.aiRemediationCorrect ? 'PASS' : 'FAIL'}
                  </td>
                  <td className={`py-2.5 px-3 font-mono ${s.baselineRemediationCorrect ? 'text-slate-300' : 'text-amber-400'}`}>
                    {s.baselineRemediationCorrect ? 'PASS' : 'MISS'}
                  </td>
                  <td className="py-2.5 pl-3 font-mono tabular-nums text-right text-slate-200">
                    {s.aiMttrSec}s
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
