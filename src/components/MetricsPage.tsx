import React from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ServiceName, SystemSnapshot } from '../shared/types';
import { SERVICE_NAMES } from '../server/sandbox';

interface MetricsPageProps {
  snapshot: SystemSnapshot;
  selectedService: ServiceName;
  onSelectService: (svc: ServiceName) => void;
}

export const MetricsPage: React.FC<MetricsPageProps> = ({
  snapshot,
  selectedService,
  onSelectService,
}) => {
  const series = (snapshot.metrics[selectedService] || []).slice(-45).map((pt) => ({
    ...pt,
    timeLabel: new Date(pt.timestamp).toLocaleTimeString([], {
      hour12: false,
      minute: '2-digit',
      second: '2-digit',
    }),
    errorRatePct: Number((pt.errorRate * 100).toFixed(2)),
  }));

  const anomalies = series.filter((s) => s.isAnomaly);
  const serviceLogs = snapshot.logs.filter((l) => l.service === selectedService).slice(0, 25);

  return (
    <div className="space-y-6">
      {/* Service Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-[#111827] border border-slate-800 rounded-lg px-5 py-3.5">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Live Telemetry & Anomaly Markers</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            2-second collector polling with rolling Z-score, EWMA, MAD, and Isolation scoring
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-md">
          {SERVICE_NAMES.map((svc) => (
            <button
              key={svc}
              type="button"
              onClick={() => onSelectService(svc)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                selectedService === svc
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {svc}
            </button>
          ))}
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Latency p50 / p95 */}
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Latency (p50 & p95 ms)</h3>
              <p className="text-xs text-slate-400">Red markers indicate detector anomaly frames</p>
            </div>
            <span className="font-mono text-xs text-slate-300 tabular-nums">
              Latest p95: {series[series.length - 1]?.latencyP95 ?? 0} ms
            </span>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="timeLabel" stroke="#64748B" tick={{ fontSize: 11 }} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11 }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F172A',
                    borderColor: '#334155',
                    fontSize: '12px',
                    color: '#E2E8F0',
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="latencyP95"
                  name="p95 (ms)"
                  stroke="#38BDF8"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="latencyP50"
                  name="p50 (ms)"
                  stroke="#818CF8"
                  strokeWidth={1.5}
                  dot={false}
                  isAnimationActive={false}
                />
                {anomalies.map((pt) => (
                  <ReferenceDot
                    key={`lat-${pt.timestamp}`}
                    x={pt.timeLabel}
                    y={pt.latencyP95}
                    r={4}
                    fill="#F43F5E"
                    stroke="#0B0F17"
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Error Rate */}
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">HTTP / RPC Error Rate (%)</h3>
              <p className="text-xs text-slate-400">5xx failure ratio over request volume</p>
            </div>
            <span className="font-mono text-xs text-slate-300 tabular-nums">
              Latest: {series[series.length - 1]?.errorRatePct ?? 0}%
            </span>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="timeLabel" stroke="#64748B" tick={{ fontSize: 11 }} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11 }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F172A',
                    borderColor: '#334155',
                    fontSize: '12px',
                    color: '#E2E8F0',
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="errorRatePct"
                  name="Error Rate %"
                  stroke="#F43F5E"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* CPU & Memory */}
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">CPU & Memory Utilization (%)</h3>
              <p className="text-xs text-slate-400">Resource saturation & leak trend window</p>
            </div>
            <span className="font-mono text-xs text-slate-300 tabular-nums">
              CPU {series[series.length - 1]?.cpuPct ?? 0}% · Mem {series[series.length - 1]?.memoryPct ?? 0}%
            </span>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="timeLabel" stroke="#64748B" tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 100]} stroke="#64748B" tick={{ fontSize: 11 }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F172A',
                    borderColor: '#334155',
                    fontSize: '12px',
                    color: '#E2E8F0',
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="cpuPct"
                  name="CPU %"
                  stroke="#F59E0B"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="memoryPct"
                  name="Memory %"
                  stroke="#10B981"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Request Rate & DB Connections */}
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Throughput & DB Connections</h3>
              <p className="text-xs text-slate-400">Requests/sec and active connection pool slots</p>
            </div>
            <span className="font-mono text-xs text-slate-300 tabular-nums">
              DB Conns: {series[series.length - 1]?.dbConnections ?? 0}
            </span>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="timeLabel" stroke="#64748B" tick={{ fontSize: 11 }} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11 }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F172A',
                    borderColor: '#334155',
                    fontSize: '12px',
                    color: '#E2E8F0',
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="reqRate"
                  name="Req/s"
                  stroke="#38BDF8"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="dbConnections"
                  name="DB Conns"
                  stroke="#A78BFA"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Live Structured Logs */}
      <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-slate-100">
            Structured Log Stream ({selectedService})
          </h3>
          <span className="text-xs text-slate-400">
            Secrets & PII are automatically redacted before LLM ingestion
          </span>
        </div>
        <div className="bg-[#0B0F17] border border-slate-800 rounded-md p-3 max-h-64 overflow-y-auto font-mono text-xs space-y-1.5">
          {serviceLogs.length === 0 ? (
            <div className="text-slate-500 py-4 text-center">No recent log events captured.</div>
          ) : (
            serviceLogs.map((log) => (
              <div key={log.id} className="flex items-start gap-3 leading-relaxed">
                <span className="text-slate-500 shrink-0 tabular-nums">
                  {new Date(log.timestamp).toLocaleTimeString([], { hour12: false })}
                </span>
                <span
                  className={`shrink-0 font-semibold ${
                    log.level === 'ERROR'
                      ? 'text-rose-400'
                      : log.level === 'WARN'
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                  }`}
                >
                  {log.level.padEnd(5)}
                </span>
                <span className="text-slate-300 break-all">{log.message}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
