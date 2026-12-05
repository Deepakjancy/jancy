import React from 'react';
import { CostRecommendation } from '../shared/types';

interface CostPageProps {
  recommendations: CostRecommendation[];
}

export const CostPage: React.FC<CostPageProps> = ({ recommendations }) => {
  const totalCurrent = recommendations.reduce((acc, r) => acc + r.currentMonthlyCostUsd, 0);
  const totalSavings = recommendations.reduce((acc, r) => acc + r.monthlySavingsUsd, 0);
  const totalProjected = totalCurrent - totalSavings;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <p className="text-xs text-slate-400">Current Monthly Run-Rate</p>
          <p className="text-2xl font-semibold text-slate-100 mt-1.5 font-mono tabular-nums">
            ${totalCurrent}/mo
          </p>
          <p className="text-xs text-slate-500 mt-1">Across managed service fleet</p>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <p className="text-xs text-slate-400">Projected After Rightsizing</p>
          <p className="text-2xl font-semibold text-sky-400 mt-1.5 font-mono tabular-nums">
            ${totalProjected}/mo
          </p>
          <p className="text-xs text-slate-500 mt-1">Based on rolling 20-tick p95 telemetry</p>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <p className="text-xs text-slate-400">Estimated Monthly Savings</p>
          <p className="text-2xl font-semibold text-emerald-400 mt-1.5 font-mono tabular-nums">
            ${totalSavings}/mo
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {totalCurrent > 0 ? Math.round((totalSavings / totalCurrent) * 100) : 0}% fleet cost reduction
          </p>
        </div>
      </div>

      <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
        <h2 className="text-base font-semibold text-slate-100 mb-1">
          FinOps Utilization & Rightsizing Advisor
        </h2>
        <p className="text-xs text-slate-400 mb-4">
          Flags idle and over-provisioned containers by comparing allocated vCPU/memory limits against observed telemetry
        </p>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2.5 pr-3 font-medium">Service</th>
                <th className="py-2.5 px-3 font-medium">State</th>
                <th className="py-2.5 px-3 font-medium text-right">Avg CPU / Limit</th>
                <th className="py-2.5 px-3 font-medium text-right">Avg Mem / Limit</th>
                <th className="py-2.5 px-3 font-medium text-right">Monthly Savings</th>
                <th className="py-2.5 pl-3 font-medium">Recommendation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {recommendations.map((rec) => (
                <tr key={rec.service} className="hover:bg-slate-800/30">
                  <td className="py-3 pr-3 font-medium text-slate-100">{rec.service}</td>
                  <td className="py-3 px-3 font-mono">
                    <span
                      className={
                        rec.status === 'idle'
                          ? 'text-amber-300'
                          : rec.status === 'over_provisioned'
                          ? 'text-sky-400'
                          : 'text-emerald-400'
                      }
                    >
                      {rec.status.replace('_', ' ').toUpperCase()}
                    </span>
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-right text-slate-200">
                    {rec.avgCpuPct}% / {rec.allocatedCpuCores} vCPU
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-right text-slate-200">
                    {rec.avgMemMb}MB / {rec.allocatedMemMb}MB
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-right text-emerald-400">
                    ${rec.monthlySavingsUsd}/mo
                  </td>
                  <td className="py-3 pl-3 text-slate-300">{rec.recommendation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
