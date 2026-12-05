import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Cpu,
  DollarSign,
  FileText,
  Flame,
  ShieldCheck,
} from 'lucide-react';
import {
  EvalReport,
  FailureType,
  SafetyConfig,
  ServiceName,
  SystemSnapshot,
} from './shared/types';
import { OverviewPage } from './components/OverviewPage';
import { MetricsPage } from './components/MetricsPage';
import { IncidentsPage } from './components/IncidentsPage';
import { ChaosPage } from './components/ChaosPage';
import { AuditPage } from './components/AuditPage';
import { EvalsPage } from './components/EvalsPage';
import { CostPage } from './components/CostPage';

type NavTab =
  | 'overview'
  | 'metrics'
  | 'incidents'
  | 'chaos'
  | 'audit'
  | 'evals'
  | 'cost';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof Activity }> = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'metrics', label: 'Live Metrics', icon: Cpu },
  { id: 'incidents', label: 'Incidents', icon: AlertTriangle },
  { id: 'chaos', label: 'Chaos Panel', icon: Flame },
  { id: 'audit', label: 'Audit & KB', icon: FileText },
  { id: 'evals', label: 'Evaluations', icon: BarChart3 },
  { id: 'cost', label: 'Cost & FinOps', icon: DollarSign },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [selectedService, setSelectedService] = useState<ServiceName>('order-service');
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [evalReport, setEvalReport] = useState<EvalReport | null>(null);
  const [evalRunning, setEvalRunning] = useState(false);
  const [chaosFeedback, setChaosFeedback] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const fetchSnapshot = () => {
      void fetch('/api/snapshot')
        .then((r) => (r.ok ? r.json() : null))
        .then((data: SystemSnapshot | null) => {
          if (active && data) setSnapshot(data);
        })
        .catch(() => {});
    };

    fetchSnapshot();

    void fetch('/api/evals')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: EvalReport | null) => {
        if (active && data) setEvalReport(data);
      })
      .catch(() => {});

    const es = new EventSource('/api/stream');
    es.onopen = () => {
      if (active) setWsConnected(true);
    };
    es.onerror = () => {
      if (active) setWsConnected(false);
    };
    es.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data) as { type: string; payload: SystemSnapshot };
        if (active && msg.type === 'snapshot') {
          setSnapshot(msg.payload);
          setWsConnected(true);
        }
      } catch {
        // Ignore malformed frame
      }
    };

    const pollTimer = setInterval(() => {
      if (es.readyState !== EventSource.OPEN) {
        fetchSnapshot();
      }
    }, 3000);

    return () => {
      active = false;
      clearInterval(pollTimer);
      es.close();
    };
  }, []);

  const handleUpdateSafety = async (patch: Partial<SafetyConfig>) => {
    const res = await fetch('/api/safety', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      const snapRes = await fetch('/api/snapshot');
      if (snapRes.ok) setSnapshot(await snapRes.json());
    }
  };

  const handleTriggerScenario = async (scenario: 'A' | 'B' | 'C' | 'D') => {
    const res = await fetch('/api/chaos/scenario', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario }),
    });
    const data = (await res.json()) as { message?: string };
    setChaosFeedback(data.message || `Scenario ${scenario} started.`);
  };

  const handleInjectFailure = async (
    service: ServiceName,
    failure: FailureType,
    persistent: boolean
  ) => {
    const res = await fetch('/api/chaos/inject', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ service, failure, persistent }),
    });
    const data = (await res.json()) as { message?: string };
    setChaosFeedback(data.message || `Injected ${failure} on ${service}.`);
  };

  const handleResetSandbox = async () => {
    await fetch('/api/chaos/reset', { method: 'POST' });
    setChaosFeedback('Sandbox reset to clean baseline.');
    const snapRes = await fetch('/api/snapshot');
    if (snapRes.ok) setSnapshot(await snapRes.json());
  };

  const handleApproveIncident = async (id: string) => {
    await fetch(`/api/incidents/${id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operator: 'oncall-sre' }),
    });
  };

  const handleRejectIncident = async (id: string) => {
    await fetch(`/api/incidents/${id}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operator: 'oncall-sre', reason: 'Operator chose manual escalation' }),
    });
  };

  const handleRunEvals = async () => {
    setEvalRunning(true);
    try {
      const res = await fetch('/api/evals/run', { method: 'POST' });
      if (res.ok) setEvalReport(await res.json());
    } finally {
      setEvalRunning(false);
    }
  };

  const activeNavTitle = NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'Overview';
  const pendingApprovalCount =
    snapshot?.incidents.filter((i) => i.status === 'AWAITING_APPROVAL').length || 0;

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex">
      {/* Sidebar */}
      <aside className="w-60 shrink-0 border-r border-slate-800 bg-[#0D121C] flex flex-col justify-between no-print">
        <div>
          <div className="h-14 px-5 flex items-center gap-2.5 border-b border-slate-800">
            <ShieldCheck className="w-5 h-5 text-sky-400 shrink-0" />
            <span className="font-semibold text-sm tracking-tight text-slate-100 whitespace-nowrap">
              Project Sentinel
            </span>
          </div>

          <nav className="p-3 space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {item.id === 'incidents' && pendingApprovalCount > 0 && (
                    <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                      {pendingApprovalCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-800 text-xs space-y-1.5">
          <div className="flex items-center justify-between text-slate-400">
            <span>Telemetry Stream</span>
            <span className={wsConnected ? 'text-emerald-400' : 'text-amber-400'}>
              {wsConnected ? 'Connected' : 'Reconnecting'}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-500">
            <span>Target Sandbox</span>
            <span className="font-mono text-slate-300">5 services</span>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-6 border-b border-slate-800 bg-[#0D121C] flex items-center justify-between gap-8 no-print">
          <div className="text-sm text-slate-400 whitespace-nowrap truncate">
            <span className="text-slate-500">Operations</span>
            <span className="mx-2 text-slate-600">/</span>
            <span className="text-slate-100 font-medium">{activeNavTitle}</span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleResetSandbox}
              className="px-4 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded transition-colors whitespace-nowrap shrink-0"
            >
              Reset Sandbox
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1360px] w-full mx-auto">
          {!snapshot ? (
            <div className="space-y-4">
              <div className="h-24 rounded-lg bg-slate-900 border border-slate-800" />
              <div className="h-64 rounded-lg bg-slate-900 border border-slate-800" />
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewPage
                  snapshot={snapshot}
                  onSelectService={(svc) => {
                    setSelectedService(svc);
                    setActiveTab('metrics');
                  }}
                  onSelectIncident={(id) => {
                    setSelectedIncidentId(id);
                    setActiveTab('incidents');
                  }}
                  onUpdateSafety={handleUpdateSafety}
                  onNavigateChaos={() => setActiveTab('chaos')}
                />
              )}

              {activeTab === 'metrics' && (
                <MetricsPage
                  snapshot={snapshot}
                  selectedService={selectedService}
                  onSelectService={setSelectedService}
                />
              )}

              {activeTab === 'incidents' && (
                <IncidentsPage
                  incidents={snapshot.incidents}
                  selectedIncidentId={selectedIncidentId}
                  onSelectIncident={setSelectedIncidentId}
                  onApprove={handleApproveIncident}
                  onReject={handleRejectIncident}
                  onNavigateChaos={() => setActiveTab('chaos')}
                />
              )}

              {activeTab === 'chaos' && (
                <ChaosPage
                  onTriggerScenario={handleTriggerScenario}
                  onInjectFailure={handleInjectFailure}
                  onResetSandbox={handleResetSandbox}
                  lastFeedback={chaosFeedback}
                />
              )}

              {activeTab === 'audit' && <AuditPage snapshot={snapshot} />}

              {activeTab === 'evals' && (
                <EvalsPage
                  report={evalReport}
                  running={evalRunning}
                  onRunEvals={handleRunEvals}
                />
              )}

              {activeTab === 'cost' && (
                <CostPage recommendations={snapshot.costRecommendations} />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
