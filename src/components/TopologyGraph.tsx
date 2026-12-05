import React from 'react';
import { Incident, ServiceName, SystemSnapshot } from '../shared/types';

interface TopologyGraphProps {
  services: SystemSnapshot['services'];
  activeIncidents: Incident[];
  onSelectService: (svc: ServiceName) => void;
}

const NODE_POSITIONS: Record<ServiceName, { x: number; y: number }> = {
  'api-gateway': { x: 110, y: 120 },
  'order-service': { x: 320, y: 80 },
  'payment-service': { x: 530, y: 80 },
  postgres: { x: 740, y: 80 },
  redis: { x: 425, y: 215 },
};

const EDGES: Array<{ from: ServiceName; to: ServiceName }> = [
  { from: 'api-gateway', to: 'order-service' },
  { from: 'api-gateway', to: 'redis' },
  { from: 'order-service', to: 'payment-service' },
  { from: 'order-service', to: 'redis' },
  { from: 'payment-service', to: 'postgres' },
];

export const TopologyGraph: React.FC<TopologyGraphProps> = ({
  services,
  activeIncidents,
  onSelectService,
}) => {
  const serviceMap = new Map(services.map((s) => [s.name, s]));
  const rootCauseSet = new Set(activeIncidents.map((i) => i.rootCauseService));
  const affectedSet = new Set(activeIncidents.flatMap((i) => i.affectedServices));

  return (
    <div className="bg-[#111827] border border-slate-800 rounded-lg p-5">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Service Dependency Topology</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Live dependency graph used by the Correlation Engine for upstream root-cause attribution
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs text-slate-400">
          <span>Nominal</span>
          <span className="text-amber-400">Degraded / Cascading</span>
          <span className="text-rose-400">Root Cause / Critical</span>
        </div>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox="0 0 860 280"
          className="w-full h-64 min-w-[680px]"
          role="img"
          aria-label="Microservices dependency topology diagram"
        >
          <defs>
            <marker
              id="arrow-nominal"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569" />
            </marker>
            <marker
              id="arrow-alert"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#F43F5E" />
            </marker>
          </defs>

          {EDGES.map((edge) => {
            const p1 = NODE_POSITIONS[edge.from];
            const p2 = NODE_POSITIONS[edge.to];
            const isHot =
              affectedSet.has(edge.from) &&
              (affectedSet.has(edge.to) || rootCauseSet.has(edge.to));
            // Offset endpoints slightly to edge of node box (164x66)
            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const len = Math.hypot(dx, dy) || 1;
            const sx = p1.x + (dx / len) * 82;
            const sy = p1.y + (dy / len) * 28;
            const ex = p2.x - (dx / len) * 88;
            const ey = p2.y - (dy / len) * 30;

            return (
              <line
                key={`${edge.from}->${edge.to}`}
                x1={sx}
                y1={sy}
                x2={ex}
                y2={ey}
                stroke={isHot ? '#F43F5E' : '#334155'}
                strokeWidth={isHot ? 2.2 : 1.5}
                strokeDasharray={isHot ? '5 4' : undefined}
                markerEnd={isHot ? 'url(#arrow-alert)' : 'url(#arrow-nominal)'}
              />
            );
          })}

          {services.map((svc) => {
            const pos = NODE_POSITIONS[svc.name];
            const isRoot = rootCauseSet.has(svc.name);
            const isCrit = svc.status === 'critical' || svc.status === 'isolated';
            const isDeg = svc.status === 'degraded';

            const strokeColor = isRoot || isCrit ? '#F43F5E' : isDeg ? '#F59E0B' : '#1E293B';
            const bgColor = isRoot || isCrit ? '#1F1219' : isDeg ? '#1D1810' : '#0F172A';
            const statusTextColor = isRoot || isCrit ? '#FDA4AF' : isDeg ? '#FCD34D' : '#34D399';

            const m = serviceMap.get(svc.name)?.latestMetric;

            return (
              <g
                key={svc.name}
                transform={`translate(${pos.x - 82}, ${pos.y - 34})`}
                onClick={() => onSelectService(svc.name)}
                className="cursor-pointer"
              >
                <rect
                  width="164"
                  height="68"
                  rx="6"
                  fill={bgColor}
                  stroke={strokeColor}
                  strokeWidth={isRoot || isCrit ? 2 : 1}
                />
                <text
                  x="12"
                  y="21"
                  fill="#F1F5F9"
                  fontSize="12"
                  fontWeight="600"
                  fontFamily="Plus Jakarta Sans, sans-serif"
                >
                  {svc.name}
                </text>
                <text
                  x="12"
                  y="39"
                  fill={statusTextColor}
                  fontSize="10"
                  fontWeight="600"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {isRoot ? 'ROOT CAUSE' : svc.status.toUpperCase()} · {svc.replicas}x
                </text>
                <text
                  x="12"
                  y="56"
                  fill="#94A3B8"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {m
                    ? `p95 ${m.latencyP95.toFixed(0)}ms · err ${(m.errorRate * 100).toFixed(1)}%`
                    : 'collecting...'}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
