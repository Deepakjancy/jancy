import { Alert, MetricPoint, ServiceName } from '../shared/types.js';

interface EwmaState {
  mean: number;
  variance: number;
  initialized: boolean;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function linearSlope(values: number[]): number {
  const n = values.length;
  if (n < 5) return 0;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += values[i];
    sumXY += i * values[i];
    sumXX += i * i;
  }
  const denom = n * sumXX - sumX * sumX;
  return denom === 0 ? 0 : (n * sumXY - sumX * sumY) / denom;
}

export class AnomalyDetector {
  private ewma: Map<string, EwmaState> = new Map();
  private lastAlertTime: Map<string, number> = new Map();
  private cooldownMs = 12000; // Debounce/cooldown to prevent alert storms

  public reset(): void {
    this.ewma.clear();
    this.lastAlertTime.clear();
  }

  public evaluate(
    service: ServiceName,
    point: MetricPoint,
    history: MetricPoint[]
  ): { enrichedPoint: MetricPoint; alerts: Alert[] } {
    const window = history.slice(-24);
    const alerts: Alert[] = [];

    // Availability drop is an immediate critical anomaly
    if (point.availability === 0) {
      const alert = this.emitIfNotCooledDown(service, 'availability', {
        timestamp: point.timestamp,
        service,
        metric: 'availability',
        value: 0,
        baseline: 1,
        zScore: 10,
        ewmaDeviation: 10,
        madScore: 10,
        isolationScore: 0.98,
        severity: 'critical',
        message: `Service ${service} failed /health readiness probe (availability=0).`,
      });
      if (alert) alerts.push(alert);
      return {
        enrichedPoint: {
          ...point,
          anomalyScore: 0.98,
          isAnomaly: true,
          anomalyMetric: 'availability',
        },
        alerts,
      };
    }

    const checks: Array<{
      key: keyof Pick<MetricPoint, 'latencyP95' | 'errorRate' | 'cpuPct' | 'memoryPct' | 'dbConnections'>;
      label: string;
      absCritical: number;
      absWarning: number;
      minFloorStd: number;
      unit: string;
    }> = [
      { key: 'latencyP95', label: 'p95 Latency', absCritical: 450, absWarning: 160, minFloorStd: 12, unit: 'ms' },
      { key: 'errorRate', label: 'Error Rate', absCritical: 0.2, absWarning: 0.05, minFloorStd: 0.008, unit: '%' },
      { key: 'cpuPct', label: 'CPU Utilization', absCritical: 85, absWarning: 72, minFloorStd: 4.5, unit: '%' },
      { key: 'memoryPct', label: 'Memory Utilization', absCritical: 85, absWarning: 76, minFloorStd: 4.0, unit: '%' },
      { key: 'dbConnections', label: 'DB Connections', absCritical: 90, absWarning: 75, minFloorStd: 5.0, unit: 'conns' },
    ];

    let maxAnomalyScore = 0;
    let worstMetric: string | undefined;

    for (const chk of checks) {
      const value = Number(point[chk.key]);
      const series = window.map((h) => Number(h[chk.key]));

      const mean = series.length > 0 ? series.reduce((a, b) => a + b, 0) / series.length : value;
      const variance =
        series.length > 1
          ? series.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (series.length - 1)
          : 0;
      const std = Math.max(Math.sqrt(variance), chk.minFloorStd);
      const zScore = (value - mean) / std;

      // Robust MAD score
      const med = series.length > 0 ? median(series) : value;
      const absDevs = series.map((v) => Math.abs(v - med));
      const mad = Math.max(median(absDevs), chk.minFloorStd * 0.67);
      const madScore = (0.6745 * (value - med)) / mad;

      // EWMA tracking
      const ewmaKey = `${service}:${chk.key}`;
      const prev = this.ewma.get(ewmaKey) || { mean: value, variance: chk.minFloorStd ** 2, initialized: false };
      const alpha = 0.18;
      const ewmaStd = Math.max(Math.sqrt(prev.variance), chk.minFloorStd);
      const ewmaDeviation = (value - prev.mean) / ewmaStd;

      // Only update EWMA baseline when value is not wildly anomalous so baseline isn't poisoned
      if (zScore < 3.2 && value < chk.absWarning) {
        const nextMean = alpha * value + (1 - alpha) * prev.mean;
        const nextVar = alpha * (value - nextMean) ** 2 + (1 - alpha) * prev.variance;
        this.ewma.set(ewmaKey, { mean: nextMean, variance: nextVar, initialized: true });
      } else if (!prev.initialized) {
        this.ewma.set(ewmaKey, { mean: value, variance: chk.minFloorStd ** 2, initialized: true });
      }

      // Multi-dimensional isolation-style anomaly score (0..1)
      const normZ = Math.min(1, Math.max(0, (Math.max(zScore, madScore, ewmaDeviation) - 1.5) / 6));
      const absBoost = value >= chk.absCritical ? 0.92 : value >= chk.absWarning ? 0.68 : 0;
      const isolationScore = Number(Math.max(normZ, absBoost).toFixed(3));

      // Predictive trend check (linear slope over last 8 points)
      const recent = series.slice(-8);
      const slope = linearSlope(recent);
      let predictiveWarning: string | undefined;
      if (chk.key === 'memoryPct' && slope > 1.8 && value > 60 && value < chk.absCritical) {
        const ticksToCrit = Math.ceil((chk.absCritical - value) / slope);
        predictiveWarning = `Projected to reach ${chk.absCritical}% in ~${ticksToCrit * 2}s (+${slope.toFixed(1)}%/tick)`;
      }

      const isCritical =
        value >= chk.absCritical || (zScore >= 4.2 && madScore >= 3.8 && value > chk.absWarning * 0.8);
      const isWarning =
        !isCritical && (value >= chk.absWarning || (zScore >= 3.0 && ewmaDeviation >= 2.8));

      if (isolationScore > maxAnomalyScore) {
        maxAnomalyScore = isolationScore;
        worstMetric = chk.label;
      }

      if (isCritical || isWarning) {
        const displayVal =
          chk.key === 'errorRate' ? `${(value * 100).toFixed(1)}%` : `${value.toFixed(1)}${chk.unit}`;
        const displayBase =
          chk.key === 'errorRate' ? `${(mean * 100).toFixed(2)}%` : `${mean.toFixed(1)}${chk.unit}`;

        const alert = this.emitIfNotCooledDown(service, chk.key, {
          timestamp: point.timestamp,
          service,
          metric: chk.key,
          value,
          baseline: Number(mean.toFixed(3)),
          zScore: Number(zScore.toFixed(2)),
          ewmaDeviation: Number(ewmaDeviation.toFixed(2)),
          madScore: Number(madScore.toFixed(2)),
          isolationScore,
          severity: isCritical ? 'critical' : 'warning',
          message: `${chk.label} spike on ${service}: ${displayVal} vs baseline ${displayBase} (z=${zScore.toFixed(1)}, iso=${isolationScore.toFixed(2)})`,
          predictiveWarning,
        });
        if (alert) alerts.push(alert);
      }
    }

    return {
      enrichedPoint: {
        ...point,
        anomalyScore: maxAnomalyScore,
        isAnomaly: maxAnomalyScore >= 0.65 || alerts.length > 0,
        anomalyMetric: maxAnomalyScore >= 0.65 ? worstMetric : undefined,
      },
      alerts,
    };
  }

  private emitIfNotCooledDown(
    service: ServiceName,
    metric: string,
    payload: Omit<Alert, 'id'>
  ): Alert | null {
    const key = `${service}:${metric}`;
    const last = this.lastAlertTime.get(key) || 0;
    if (payload.timestamp - last < this.cooldownMs) {
      return null;
    }
    this.lastAlertTime.set(key, payload.timestamp);
    return {
      id: `alt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ...payload,
    };
  }
}
